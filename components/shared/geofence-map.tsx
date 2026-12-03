"use client"

import { useEffect, useMemo, useRef } from "react"
import "leaflet/dist/leaflet.css"

interface GeofenceMapProps {
  workLat: number
  workLng: number
  radiusM?: number
  liveLat?: number | null
  liveLng?: number | null
  heightClass?: string
  showStatusLight?: boolean
}

function calcDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

export function GeofenceMap({
  workLat,
  workLng,
  radiusM = 500,
  liveLat = null,
  liveLng = null,
  heightClass = "h-56",
  showStatusLight = true,
}: GeofenceMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)

  const hasLive = liveLat !== null && liveLng !== null && Number.isFinite(liveLat) && Number.isFinite(liveLng)
  const distanceM = useMemo(() => {
    if (!hasLive) return null
    return calcDistanceMeters(workLat, workLng, liveLat!, liveLng!)
  }, [hasLive, workLat, workLng, liveLat, liveLng])

  const isInside = distanceM === null ? true : distanceM <= radiusM

  useEffect(() => {
    let cancelled = false

    ;(async () => {
      if (!containerRef.current) return
      const L = (await import("leaflet")).default
      if (cancelled || !containerRef.current) return

      // Clean up any previous map instance cleanly
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }

      const map = L.map(containerRef.current, {
        center: [workLat, workLng],
        zoom: 15,
        zoomControl: true,
        attributionControl: false,
      })
      mapRef.current = map

      // Crisp free map tiles (OpenStreetMap — ₹0 forever, no API key)
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
      }).addTo(map)

      const zoneColor = isInside ? "#10b981" : "#ef4444"

      // Draw exact circular geofence radius in meters
      const circle = L.circle([workLat, workLng], {
        radius: radiusM,
        color: zoneColor,
        weight: 2.5,
        fillColor: zoneColor,
        fillOpacity: 0.16,
      }).addTo(map)

      // Registered work address pin (center)
      L.circleMarker([workLat, workLng], {
        radius: 7,
        color: "#ffffff",
        weight: 2,
        fillColor: "#3b82f6",
        fillOpacity: 1,
      })
        .bindTooltip("Registered Work Address", { direction: "top" })
        .addTo(map)

      // Employee live GPS pin (if checking clock-in)
      if (hasLive) {
        const livePin = L.circleMarker([liveLat!, liveLng!], {
          radius: 8,
          color: "#ffffff",
          weight: 2.5,
          fillColor: isInside ? "#10b981" : "#ef4444",
          fillOpacity: 1,
        })
          .bindTooltip(
            isInside
              ? `Your Live Location (${distanceM}m — Inside Zone)`
              : `Your Live Location (${distanceM! >= 1000 ? (distanceM! / 1000).toFixed(2) + " km" : distanceM + "m"} — Outside Zone)`,
            { direction: "top" }
          )
          .addTo(map)

        // Dashed line connecting live position to work center
        L.polyline(
          [
            [workLat, workLng],
            [liveLat!, liveLng!],
          ],
          {
            color: zoneColor,
            weight: 2,
            dashArray: "6 6",
            opacity: 0.85,
          }
        ).addTo(map)

        const bounds = circle.getBounds().extend(livePin.getLatLng())
        map.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 })
      } else {
        map.fitBounds(circle.getBounds(), { padding: [20, 20], maxZoom: 16 })
      }
    })()

    return () => {
      cancelled = true
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [workLat, workLng, radiusM, hasLive, liveLat, liveLng, isInside, distanceM])

  const distLabel =
    distanceM === null
      ? null
      : distanceM >= 1000
      ? `${(distanceM / 1000).toFixed(2)} km`
      : `${distanceM} m`

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-muted/20">
      {showStatusLight && (
        <div
          className={`flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold border-b ${
            isInside
              ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
              : "bg-red-500/15 border-red-500/30 text-red-400"
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="relative flex h-3 w-3 shrink-0">
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  isInside ? "bg-emerald-400" : "bg-red-400"
                }`}
              />
              <span
                className={`relative inline-flex rounded-full h-3 w-3 ${
                  isInside ? "bg-emerald-500" : "bg-red-500"
                }`}
              />
            </span>
            {hasLive ? (
              isInside ? (
                <span>Inside Work Zone — {distLabel} away (Allowed: {radiusM}m)</span>
              ) : (
                <span>Outside Work Zone — {distLabel} away (Limit: {radiusM}m)</span>
              )
            ) : (
              <span>Allowed Clock-In Radius: {radiusM}m Circle</span>
            )}
          </div>
          <span className="text-[10px] uppercase tracking-wider opacity-80">
            {isInside ? "GREEN" : "RED"}
          </span>
        </div>
      )}
      <div ref={containerRef} className={`${heightClass} w-full z-0`} />
    </div>
  )
}
