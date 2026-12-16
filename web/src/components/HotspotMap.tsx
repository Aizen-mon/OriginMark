import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, TileLayer, Tooltip } from "react-leaflet";
import type { LatLngBoundsExpression } from "leaflet";
import type { Dashboard } from "@/lib/types";

/**
 * Scan hotspots on a map. Circle size follows scan volume; red marks places
 * where scans looked suspicious (copied or forged codes).
 */
export function HotspotMap({ points }: { points: Dashboard["hotspots"] }) {
  if (points.length === 0) {
    return (
      <div className="grid h-80 place-items-center rounded-xl bg-slate-50 px-6 text-center text-sm text-slate-500">
        No scans with a location yet. Locations appear once your API runs behind Cloudflare or Vercel.
      </div>
    );
  }
  const max = Math.max(...points.map((p) => p.scans));
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const bounds: LatLngBoundsExpression = [
    [Math.min(...lats) - 0.5, Math.min(...lngs) - 0.5],
    [Math.max(...lats) + 0.5, Math.max(...lngs) + 0.5],
  ];
  return (
    <MapContainer bounds={bounds} scrollWheelZoom={false} className="h-80 w-full rounded-xl" attributionControl>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {points.map((p) => {
        const warnShare = p.warnings / p.scans;
        const color = warnShare > 0.25 ? "#dc2626" : warnShare > 0 ? "#f59e0b" : "#047857";
        return (
          <CircleMarker
            key={`${p.lat},${p.lng}`}
            center={[p.lat, p.lng]}
            radius={6 + 18 * Math.sqrt(p.scans / max)}
            pathOptions={{ color, fillColor: color, fillOpacity: 0.45, weight: 1 }}
          >
            <Tooltip>
              <strong>{p.city ?? "Unknown"}</strong>
              <br />
              {p.scans} scans · {p.warnings} warnings
            </Tooltip>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}
