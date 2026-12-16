export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
export const to360 = (d) => ((d % 360) + 360) % 360;
export const rad = (d) => (d * Math.PI) / 180;
export const deg = (px, focal) => (Math.atan(px / focal) * 180) / Math.PI;
export const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export function distanceM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function bearingDeg(a, b) {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x =
    Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return to360((Math.atan2(y, x) * 180) / Math.PI);
}
