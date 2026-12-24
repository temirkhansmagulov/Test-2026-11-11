/* Geometry helpers, measurement, routing and geocoding. No dependencies besides fetch. */
(function () {
  'use strict';

  const R = 6378137; // WGS84 equatorial radius, metres
  const rad = (d) => (d * Math.PI) / 180;

  function distance(a, b) {
    const dLat = rad(b[0] - a[0]);
    const dLng = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function pathLength(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += distance(pts[i - 1], pts[i]);
    return d;
  }

  // Geodesic polygon area (same approach as Leaflet.draw), square metres.
  function polygonArea(pts) {
    const n = pts.length;
    if (n < 3) return 0;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      area += rad(p2[1] - p1[1]) * (2 + Math.sin(rad(p1[0])) + Math.sin(rad(p2[0])));
    }
    return Math.abs((area * R * R) / 2);
  }

  function centroid(pts) {
    if (!pts.length) return null;
    let lat = 0, lng = 0;
    pts.forEach((p) => { lat += p[0]; lng += p[1]; });
    return [lat / pts.length, lng / pts.length];
  }

  function fmtDistance(m) {
    if (m == null || isNaN(m)) return '—';
    if (m < 1000) return `${Math.round(m)} m`;
    return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
  }

  function fmtArea(m2) {
    if (m2 < 10000) return `${Math.round(m2).toLocaleString()} m²`;
    if (m2 < 1e6) return `${(m2 / 10000).toFixed(2)} ha`;
    return `${(m2 / 1e6).toFixed(2)} km²`;
  }

  function fmtDuration(s) {
    if (s == null) return '—';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  /* Routing via the public OSRM instances run by FOSSGIS (routing.openstreetmap.de).
     Profiles: foot, bike, car. Returns {path:[[lat,lng]], distance, duration}. */
  async function route(waypoints, mode) {
    if (mode === 'straight' || waypoints.length < 2) {
      return { path: waypoints.slice(), distance: pathLength(waypoints), duration: null, straight: true };
    }
    const profile = { foot: 'routed-foot', bike: 'routed-bike', car: 'routed-car' }[mode] || 'routed-foot';
    const coords = waypoints.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(';');
    const url = `https://routing.openstreetmap.de/${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`Routing service answered ${res.status}`);
      const data = await res.json();
      if (data.code !== 'Ok' || !data.routes || !data.routes.length) throw new Error(data.message || 'No route found');
      const r = data.routes[0];
      return {
        path: r.geometry.coordinates.map((c) => [c[1], c[0]]),
        distance: r.distance,
        duration: r.duration,
        straight: false,
      };
    } finally {
      clearTimeout(t);
    }
  }

  /* Geocoding via Nominatim (OpenStreetMap). Also understands "lat, lng". */
  async function geocode(q) {
    const m = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return [{ name: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, detail: 'Coordinates', lat, lng }];
      }
    }
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Search answered ${res.status}`);
    const data = await res.json();
    return data.map((d) => {
      const parts = (d.display_name || '').split(',');
      return {
        name: d.name || parts[0],
        detail: parts.slice(1).join(',').trim(),
        lat: parseFloat(d.lat),
        lng: parseFloat(d.lon),
        bbox: d.boundingbox ? d.boundingbox.map(parseFloat) : null, // [south, north, west, east]
      };
    });
  }

  window.Geo = { distance, pathLength, polygonArea, centroid, fmtDistance, fmtArea, fmtDuration, route, geocode };
})();
