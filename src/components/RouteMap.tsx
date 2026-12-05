import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RouteMap as RouteMapData } from '../lib/realtime';

// OpenStreetMap view with the start and the destination marked, a bold route line and arrowheads.
// Only public stop coordinates are shown.
export function RouteMap({ map }: { map: RouteMapData }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current) return undefined;
    const view = L.map(element.current, { attributionControl: true, scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(view);
    const start = L.latLng(map.from.lat, map.from.lon), end = L.latLng(map.to.lat, map.to.lon);
    L.polyline([start, end], { color: '#2f5a43', weight: 7, opacity: 0.9, lineCap: 'round' }).addTo(view);
    L.circleMarker(start, { radius: 9, color: '#2f5a43', fillColor: '#2f5a43', fillOpacity: 1 }).bindTooltip(`Start: ${map.from.name}`, { permanent: true, direction: 'top' }).addTo(view);
    L.marker(end).bindTooltip(`Destination: ${map.to.name}`, { permanent: true, direction: 'top' }).addTo(view);
    view.fitBounds(L.latLngBounds([start, end]), { padding: [40, 40] });
    // Arrowheads along the route, pointing from the start toward the destination.
    const a = view.latLngToContainerPoint(start), b = view.latLngToContainerPoint(end);
    const angle = Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI;
    const arrowHtml = `<svg viewBox="0 0 24 24" width="28" height="28" style="transform:rotate(${angle}deg)"><path d="M12 1 L23 22 L12 16 L1 22 Z" fill="#2f5a43" stroke="#ffffff" stroke-width="1.5"/></svg>`;
    for (const t of [0.4, 0.75]) {
      const at = view.containerPointToLatLng(a.add(b.subtract(a).multiplyBy(t)));
      L.marker(at, { interactive: false, icon: L.divIcon({ className: 'route-arrow', iconSize: [28, 28], iconAnchor: [14, 14], html: arrowHtml }) }).addTo(view);
    }
    return () => { view.remove(); };
  }, [map]);
  return <figure className="route-map"><div ref={element} className="route-map-canvas" role="img" aria-label={map.title}/><figcaption>{map.from.name} to {map.to.name}</figcaption></figure>;
}
