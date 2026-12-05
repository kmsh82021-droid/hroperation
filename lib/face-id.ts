"use client"

// Client-side Face ID helper using @vladmandic/face-api (100% free, zero external API cost)
// Loads lightweight TinyFaceDetector + FaceLandmark68TinyNet + FaceRecognitionNet from jsDelivr CDN.

const MODEL_CDN_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model"

let modelsPromise: Promise<typeof import("@vladmandic/face-api")> | null = null

async function importFaceApiWithFallback(): Promise<typeof import("@vladmandic/face-api")> {
  try {
    return await import("@vladmandic/face-api")
  } catch (chunkErr) {
    // Fallback if a stale deployment or proxy cache caused a Next.js ChunkLoadError
    if (typeof window !== "undefined") {
      const w = window as unknown as { faceapi?: typeof import("@vladmandic/face-api") }
      if (w.faceapi) return w.faceapi
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement("script")
        script.src = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/dist/face-api.js"
        script.async = true
        script.onload = () => resolve()
        script.onerror = () => reject(chunkErr)
        document.head.appendChild(script)
      })
      if (w.faceapi) return w.faceapi
    }
    throw chunkErr
  }
}

export async function loadFaceApiModels() {
  if (!modelsPromise) {
    modelsPromise = (async () => {
      const faceapi = await importFaceApiWithFallback()
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_CDN_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_CDN_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_CDN_URL),
      ])
      return faceapi
    })().catch((err) => {
      modelsPromise = null
      throw err
    })
  }
  return modelsPromise
}

export interface FaceCaptureResult {
  ok: true
  descriptor: number[]
  photoDataUrl: string
}

export interface FaceCaptureError {
  ok: false
  error: string
}

export interface FaceDescriptorResult {
  ok: true
  descriptor: number[]
}

export function captureStillFrameCanvas(
  videoEl: HTMLVideoElement
): { canvas: HTMLCanvasElement; previewUrl: string } | null {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null
  }
  const canvas = document.createElement("canvas")
  canvas.width = videoEl.videoWidth
  canvas.height = videoEl.videoHeight
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height)
  // In-memory preview only — never persisted or uploaded to any server
  const previewUrl = canvas.toDataURL("image/jpeg", 0.85)
  return { canvas, previewUrl }
}

export async function captureFaceFromCanvas(
  canvas: HTMLCanvasElement
): Promise<FaceDescriptorResult | FaceCaptureError> {
  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    return { ok: false, error: "Could not capture still photo from camera. Please try again." }
  }

  const faceapi = await loadFaceApiModels()
  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.45,
  })

  const detections = await faceapi
    .detectAllFaces(canvas, options)
    .withFaceLandmarks(true)
    .withFaceDescriptors()

  if (!detections || detections.length === 0) {
    return {
      ok: false,
      error: "No face detected in the captured photo. Look directly at the camera in good lighting and try again.",
    }
  }

  if (detections.length > 1) {
    return {
      ok: false,
      error: "Multiple faces detected. Please make sure only your face is in the frame.",
    }
  }

  const descriptor = Array.from(detections[0].descriptor)
  if (descriptor.length !== 128) {
    return { ok: false, error: "Could not compute Face ID signature. Please try again." }
  }

  return { ok: true, descriptor }
}

export async function captureFaceFromVideo(
  videoEl: HTMLVideoElement
): Promise<FaceCaptureResult | FaceCaptureError> {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
    return { ok: false, error: "Camera is still initializing. Please wait a second and try again." }
  }

  const faceapi = await loadFaceApiModels()
  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.45,
  })

  const detections = await faceapi
    .detectAllFaces(videoEl, options)
    .withFaceLandmarks(true)
    .withFaceDescriptors()

  if (!detections || detections.length === 0) {
    return {
      ok: false,
      error: "No face detected. Look directly at the camera in good lighting and try again.",
    }
  }

  if (detections.length > 1) {
    return {
      ok: false,
      error: "Multiple faces detected. Please make sure only your face is in the frame.",
    }
  }

  const descriptor = Array.from(detections[0].descriptor)
  if (descriptor.length !== 128) {
    return { ok: false, error: "Could not compute Face ID signature. Please try again." }
  }

  // Capture a lightweight 240px JPEG snapshot for Admin visual verification
  const canvas = document.createElement("canvas")
  const targetW = 240
  const aspect = videoEl.videoHeight / Math.max(1, videoEl.videoWidth)
  canvas.width = targetW
  canvas.height = Math.round(targetW * aspect)
  const ctx = canvas.getContext("2d")
  if (ctx) {
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height)
  }
  const photoDataUrl = canvas.toDataURL("image/jpeg", 0.72)

  return { ok: true, descriptor, photoDataUrl }
}
