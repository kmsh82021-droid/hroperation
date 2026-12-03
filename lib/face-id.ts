"use client"

// Client-side Face ID helper using @vladmandic/face-api (100% free, zero external API cost)
// Loads lightweight TinyFaceDetector + FaceLandmark68TinyNet + FaceRecognitionNet from jsDelivr CDN.

const MODEL_CDN_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model"

let modelsPromise: Promise<typeof import("@vladmandic/face-api")> | null = null

export async function loadFaceApiModels() {
  if (!modelsPromise) {
    modelsPromise = (async () => {
      const faceapi = await import("@vladmandic/face-api")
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
