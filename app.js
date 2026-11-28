'use strict';
/* TruckRoute — vrachtwagennavigatie als web-app.
   Routes: Valhalla (FOSSGIS, 'truck'-profiel), zoeken: Photon, POI's: Overpass, kaart: OpenFreeMap. */

const API = {
  route: 'https://valhalla1.openstreetmap.de/route',
  geocode: 'https://photon.komoot.io/api/',
  reverse: 'https://photon.komoot.io/reverse',
  overpass: 'https://overpass-api.de/api/interpreter',
  styleDay: 'https://tiles.openfreemap.org/styles/liberty',
  styleNight: 'https://tiles.openfreemap.org/styles/dark',
};
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');                      // ?demo of ?demo=4 (4x sneller) simuleert rijden
const DEMO_SPEEDUP = Math.max(1, Number(params.get('demo')) || 1);
const $ = (id) => document.getElementById(id);

/* ---------- Instellingen ---------- */
const PRESETS = {
  trekker: { h: 4.0, w: 2.55, l: 16.5, wt: 40, ax: 11.5 },
  bakwagen: { h: 3.6, w: 2.55, l: 10, wt: 18, ax: 10 },
  bestel: { h: 2.7, w: 2.1, l: 6.5, wt: 3.5, ax: 2 },
};
const DEFAULTS = { ...PRESETS.trekker, hz: false, toll: false, ferry: false, voice: true };
function loadCfg() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('truckroute.cfg') || '{}') }; }
  catch { return { ...DEFAULTS }; }
}
function saveCfg() { try { localStorage.setItem('truckroute.cfg', JSON.stringify(cfg)); } catch { /* geen opslag */ } }
let cfg = loadCfg();

const state = {
  pos: null,          // {lon, lat, heading, speed, acc}
  dest: null,         // {lon, lat, name}
  route: null,        // verwerkte route
  navigating: false,
  follow: true,
  idx: 0, along: 0, offCount: 0, lastReroute: 0, rerouting: false,
  announced: new Set(),
  poiOn: false, poiMarkers: [],
  pendingRoute: false,
  wakeLock: null,
};

/* ---------- Hulpfuncties ---------- */
const R = 6371000;
const rad = (d) => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
// Projecteer punt p op segment a-b (lokaal vlak); geeft fractie t en afstand in meters.
function project(p, a, b) {
  const k = Math.cos(rad(p[1]));
  const ax = (a[0] - p[0]) * k, ay = a[1] - p[1], bx = (b[0] - p[0]) * k, by = b[1] - p[1];
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? -(ax * dx + ay * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return { t, d: Math.sqrt(x * x + y * y) * 111320 };
}
function decodePolyline(str, precision = 6) {
  let i = 0, lat = 0, lon = 0;
  const f = 10 ** precision, out = [];
  while (i < str.length) {
    for (const which of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = (res & 1) ? ~(res >> 1) : (res >> 1);
      if (which === 0) lat += d; else lon += d;
    }
    out.push([lon / f, lat / f]);
  }
  return out;
}
const nl = (n, d = 1) => n.toLocaleString('nl-NL', { maximumFractionDigits: d });
function fmtDist(m) {
  if (m < 100) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  if (m < 1000) return `${Math.round(m / 50) * 50} m`;
  return m < 10000 ? `${nl(m / 1000, 1)} km` : `${Math.round(m / 1000)} km`;
}
function spokenDist(m) {
  if (m < 1000) return `${Math.round(m / 50) * 50} meter`;
  const km = Math.round(m / 500) / 2;
  return `${nl(km, 1)} kilometer`;
}
function fmtDur(s) {
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} u ${String(min % 60).padStart(2, '0')}`;
}
const fmtEta = (s) => new Date(Date.now() + s * 1000).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- Spraak ---------- */
let nlVoice = null;
function pickVoice() {
  const vs = window.speechSynthesis?.getVoices() || [];
  nlVoice = vs.find((v) => v.lang === 'nl-NL') || vs.find((v) => v.lang?.startsWith('nl')) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, force = false) {
  if (!text || !('speechSynthesis' in window) || (!cfg.voice && !force)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'nl-NL'; if (nlVoice) u.voice = nlVoice; u.rate = 1.0;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

/* ---------- Manoeuvre-iconen ---------- */
function arrowSvg(angle) {
  if (Math.abs(angle) === 180) {
    const m = angle > 0 ? 1 : -1; // rechts/links keren
    const x1 = 32 + 8 * m, x2 = 32 - 8 * m;
    return `<svg viewBox="0 0 64 64"><path d="M${x1} 58 V28 a8 8 0 0 0 ${-16 * m} 0 V42" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M${x2 - 9} 40 L${x2} 52 L${x2 + 9} 40 Z" fill="currentColor"/></svg>`;
  }
  const a = rad(angle), L = 16;
  const ex = 32 + L * Math.sin(a), ey = 32 - L * Math.cos(a);
  const dx = Math.sin(a), dy = -Math.cos(a);
  const tip = [ex + dx * 10, ey + dy * 10], b1 = [ex - dy * 9, ey + dx * 9], b2 = [ex + dy * 9, ey - dx * 9];
  return `<svg viewBox="0 0 64 64"><path d="M32 60 V32 L${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M${tip[0].toFixed(1)} ${tip[1].toFixed(1)} L${b1[0].toFixed(1)} ${b1[1].toFixed(1)} L${b2[0].toFixed(1)} ${b2[1].toFixed(1)} Z" fill="currentColor"/></svg>`;
}
const ROUNDABOUT_SVG = '<svg viewBox="0 0 64 64"><circle cx="32" cy="26" r="11" fill="none" stroke="currentColor" stroke-width="6"/><path d="M32 60 V37" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path d="M40 18 L52 8" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path d="M56 4 L45 6 L54 15 Z" fill="currentColor"/></svg>';
const FLAG_SVG = '<svg viewBox="0 0 64 64"><path d="M18 60 V6" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M21 8 H50 L42 19 L50 30 H21 Z" fill="currentColor"/></svg>';
const TURN_ANGLES = { 9: 45, 10: 90, 11: 135, 12: 180, 13: -180, 14: -135, 15: -90, 16: -45, 18: 45, 19: -45, 20: 45, 21: -45, 23: 30, 24: -30, 37: 30, 38: -30 };
function maneuverIcon(type) {
  if ([4, 5, 6].includes(type)) return FLAG_SVG;
  if ([26, 27].includes(type)) return ROUNDABOUT_SVG;
  return arrowSvg(TURN_ANGLES[type] ?? 0);
}

/* ---------- Kaart ---------- */
const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
const map = new maplibregl.Map({
  container: 'map',
  style: API.styleDay,
  center: [5.29, 52.13], zoom: 7,
  attributionControl: { compact: true },
  dragRotate: true, touchPitch: true,
});
if (prefersDark) {
  fetch(API.styleNight).then((r) => { if (r.ok) map.setStyle(API.styleNight); }).catch(() => {});
}
map.on('style.load', addRouteLayers);

function addRouteLayers() {
  const empty = { type: 'FeatureCollection', features: [] };
  if (!map.getSource('route')) map.addSource('route', { type: 'geojson', data: state.route ? routeGeo() : empty });
  if (!map.getLayer('route-casing')) {
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#0a3a8a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 16, 16] } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#2b7bff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 16, 11] } });
  }
}
const routeGeo = () => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: state.route.coords }, properties: {} });

// Eigen positie
const meEl = document.createElement('div');
meEl.className = 'me';
meEl.innerHTML = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#fff"/><circle cx="17" cy="17" r="12.5" fill="#2b7bff"/><path d="M17 7 L24 24 L17 20.5 L10 24 Z" fill="#fff"/></svg>';
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
let meOnMap = false;
const destMarker = new maplibregl.Marker({ color: '#f5a400' });

function updateMe() {
  const p = state.pos; if (!p) return;
  meMarker.setLngLat([p.lon, p.lat]).setRotation(headingFor());
  if (!meOnMap) { meMarker.addTo(map); meOnMap = true; }
  $('speedVal').textContent = p.speed != null && p.speed >= 0 ? Math.round(p.speed * 3.6) : '–';
}
function headingFor() {
  const p = state.pos;
  if (p.heading != null && !Number.isNaN(p.heading) && (p.speed ?? 0) > 2) return p.heading;
  if (state.navigating && state.route) {
    const c = state.route.coords, i = Math.min(state.idx, c.length - 2);
    return bearing(c[i], c[i + 1]);
  }
  return p.heading ?? 0;
}
function camera(instant = false) {
  const p = state.pos; if (!p || !state.follow) return;
  if (state.navigating) {
    const sp = p.speed ?? 0;
    const zoom = sp > 25 ? 15 : sp > 14 ? 16 : 17;
    map.easeTo({ center: [p.lon, p.lat], bearing: headingFor(), pitch: 55, zoom,
      padding: { top: Math.round(innerHeight * 0.42), bottom: 150, left: 0, right: 0 },
      duration: instant ? 0 : 900, easing: (t) => t });
  } else {
    map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 13), duration: instant ? 0 : 600 });
  }
}
map.on('dragstart', () => { setFollow(false); });
function setFollow(on) {
  state.follow = on;
  $('locateBtn').classList.toggle('follow', on);
}

/* ---------- GPS ---------- */
function onPosition(p) {
  state.pos = p;
  updateMe();
  if (state.pendingRoute && state.dest) { state.pendingRoute = false; planRoute(); }
  if (state.navigating && state.route) track();
  camera();
}
let firstFix = true;
function startGps() {
  if (DEMO) {
    onPosition({ lon: 5.1214, lat: 52.0907, heading: 0, speed: 0, acc: 5 });
    return;
  }
  if (!('geolocation' in navigator)) { toast('Dit toestel geeft geen locatie door.'); return; }
  navigator.geolocation.watchPosition((g) => {
    const c = g.coords;
    if (state.demoTimer) return;
    onPosition({ lon: c.longitude, lat: c.latitude, heading: c.heading, speed: c.speed, acc: c.accuracy });
    if (firstFix) { firstFix = false; map.jumpTo({ center: [c.longitude, c.latitude], zoom: 14 }); }
  }, (err) => {
    if (err.code === 1) toast('Locatie is geweigerd. Zet in Instellingen › Privacy › Locatievoorzieningen Safari op "Tijdens gebruik".', 7000);
    else toast('Nog geen GPS-signaal. Ga eventueel even naar buiten.');
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

/* ---------- Zoeken ---------- */
let searchTimer, searchAbort;
$('searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (q.length < 3) { $('results').hidden = true; return; }
  searchTimer = setTimeout(() => search(q), 350);
});
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('searchInput').value.trim();
  if (q) search(q);
});
async function search(q) {
  searchAbort?.abort();
  searchAbort = new AbortController();
  const c = state.pos ? [state.pos.lon, state.pos.lat] : map.getCenter().toArray();
  const url = `${API.geocode}?q=${encodeURIComponent(q)}&limit=7&lat=${c[1]}&lon=${c[0]}`;
  try {
    const r = await fetch(url, { signal: searchAbort.signal });
    const j = await r.json();
    renderResults(j.features || []);
  } catch (err) {
    if (err.name !== 'AbortError') toast('Zoeken lukt niet. Controleer je internetverbinding.');
  }
}
function placeLabel(pr) {
  const title = pr.name || [pr.street, pr.housenumber].filter(Boolean).join(' ') || pr.city || 'Onbekende plek';
  const sub = [pr.name && pr.street ? [pr.street, pr.housenumber].filter(Boolean).join(' ') : '', [pr.postcode, pr.city].filter(Boolean).join(' '), pr.country]
    .filter(Boolean).join(', ');
  return { title, sub };
}
function renderResults(features) {
  const ul = $('results');
  ul.replaceChildren();
  if (!features.length) {
    const li = document.createElement('li'); li.textContent = 'Niets gevonden. Probeer een plaatsnaam of adres.'; ul.append(li);
  }
  for (const f of features) {
    const { title, sub } = placeLabel(f.properties || {});
    const li = document.createElement('li');
    li.tabIndex = 0;
    const b = document.createElement('b'); b.textContent = title;
    const s = document.createElement('small'); s.textContent = sub;
    li.append(b, s);
    const choose = () => {
      ul.hidden = true; $('searchInput').value = title; $('searchInput').blur();
      setDest({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], name: sub ? `${title}, ${sub}` : title });
    };
    li.addEventListener('click', choose);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') choose(); });
    ul.append(li);
  }
  ul.hidden = false;
}

// Lang drukken op de kaart = bestemming kiezen
let pressTimer = null, pressStart = null;
map.getCanvasContainer().addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1 || state.navigating) return;
  const t = e.touches[0]; pressStart = [t.clientX, t.clientY];
  pressTimer = setTimeout(() => {
    const rect = map.getCanvas().getBoundingClientRect();
    const ll = map.unproject([pressStart[0] - rect.left, pressStart[1] - rect.top]);
    pickPoint(ll.lng, ll.lat);
  }, 650);
}, { passive: true });
map.getCanvasContainer().addEventListener('touchmove', (e) => {
  if (!pressTimer) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - pressStart[0], t.clientY - pressStart[1]) > 10) { clearTimeout(pressTimer); pressTimer = null; }
}, { passive: true });
['touchend', 'touchcancel'].forEach((ev) => map.getCanvasContainer().addEventListener(ev, () => { clearTimeout(pressTimer); pressTimer = null; }));
map.on('contextmenu', (e) => { if (!state.navigating) pickPoint(e.lngLat.lng, e.lngLat.lat); });

async function pickPoint(lon, lat) {
  navigator.vibrate?.(20);
  const dest = { lon, lat, name: 'Gekozen punt op de kaart' };
  setDest(dest);
  try {
    const r = await fetch(`${API.reverse}?lon=${lon}&lat=${lat}`);
    const f = (await r.json()).features?.[0];
    if (f && state.dest === dest) {
      const { title, sub } = placeLabel(f.properties || {});
      dest.name = sub ? `${title}, ${sub}` : title;
      $('destName').textContent = dest.name;
    }
  } catch { /* naam is optioneel */ }
}

/* ---------- Route ---------- */
function setDest(d) {
  state.dest = d;
  destMarker.setLngLat([d.lon, d.lat]).addTo(map);
  $('destName').textContent = d.name;
  if (!state.pos) {
    state.pendingRoute = true;
    showSheet('plan');
    $('sTime').textContent = '–'; $('sDist').textContent = '–'; $('sEta').textContent = '–';
    $('routeNote').textContent = 'Wachten op je GPS-positie…';
    return;
  }
  planRoute();
}

async function fetchRoute(from, to, heading) {
  const loc0 = { lat: from[1], lon: from[0] };
  if (heading != null) { loc0.heading = Math.round(heading); loc0.heading_tolerance = 60; }
  const body = {
    locations: [loc0, { lat: to[1], lon: to[0] }],
    costing: 'truck',
    costing_options: { truck: {
      height: cfg.h, width: cfg.w, length: cfg.l, weight: cfg.wt, axle_load: cfg.ax,
      hazmat: !!cfg.hz, use_tolls: cfg.toll ? 0 : 0.5, use_ferry: cfg.ferry ? 0 : 0.5,
    } },
    directions_options: { language: 'nl-NL', units: 'kilometers' },
  };
  // GET met ?json= voorkomt een CORS-preflight.
  const r = await fetch(`${API.route}?json=${encodeURIComponent(JSON.stringify(body))}`);
  let j; try { j = await r.json(); } catch { j = {}; }
  if (!r.ok || !j.trip) {
    const e = new Error(j.error || `HTTP ${r.status}`); e.code = j.error_code; throw e;
  }
  return processTrip(j.trip);
}
function processTrip(trip) {
  const coords = [], maneuvers = [];
  for (const leg of trip.legs) {
    const offset = coords.length ? coords.length - 1 : 0;
    const pts = decodePolyline(leg.shape);
    coords.push(...(coords.length ? pts.slice(1) : pts));
    for (const m of leg.maneuvers) {
      maneuvers.push({ ...m, begin_shape_index: m.begin_shape_index + offset, end_shape_index: m.end_shape_index + offset });
    }
  }
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + dist(coords[i - 1], coords[i]));
  const suffixTime = new Array(maneuvers.length + 1).fill(0);
  for (let i = maneuvers.length - 1; i >= 0; i--) suffixTime[i] = suffixTime[i + 1] + (maneuvers[i].time || 0);
  return { coords, cum, total: cum[cum.length - 1], maneuvers, suffixTime,
    time: trip.summary.time, km: trip.summary.length, hasToll: trip.summary.has_toll, hasFerry: trip.summary.has_ferry };
}

async function planRoute() {
  const from = [state.pos.lon, state.pos.lat];
  $('routeNote').textContent = 'Route berekenen voor jouw vrachtwagen…';
  showSheet('plan');
  try {
    const rt = await fetchRoute(from, [state.dest.lon, state.dest.lat]);
    setRoute(rt);
    const b = new maplibregl.LngLatBounds(rt.coords[0], rt.coords[0]);
    rt.coords.forEach((c) => b.extend(c));
    setFollow(false);
    map.fitBounds(b, { padding: { top: 150, bottom: 250, left: 40, right: 80 }, maxZoom: 15, bearing: 0, pitch: 0, duration: 800 });
  } catch (err) {
    state.route = null; clearRouteLine();
    $('sTime').textContent = '–'; $('sDist').textContent = '–'; $('sEta').textContent = '–';
    $('routeNote').textContent = routeError(err);
  }
}
function routeError(err) {
  if (err.code === 442 || err.code === 443) return 'Geen route gevonden die past bij de maten en het gewicht van je vrachtwagen.';
  if (err.code === 171 || err.code === 170) return 'De bestemming ligt te ver van een berijdbare weg.';
  if (err instanceof TypeError) return 'Geen verbinding met de routeservice. Controleer je internet en probeer het opnieuw.';
  return `Route berekenen lukte niet (${err.message}).`;
}
function setRoute(rt) {
  state.route = rt; state.idx = 0; state.along = 0; state.offCount = 0; state.announced = new Set();
  map.getSource('route')?.setData(routeGeo());
  renderSummary(rt.time, rt.total);
  const notes = [];
  if (rt.hasToll) notes.push('bevat tolwegen');
  if (rt.hasFerry) notes.push('bevat een veerpont');
  $('routeNote').textContent = notes.length ? `Let op: route ${notes.join(' en ')}.` : '';
  if (state.poiOn) loadPois();
}
function clearRouteLine() { map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] }); }
function renderSummary(sec, meters) {
  $('sTime').textContent = fmtDur(sec);
  $('sDist').textContent = fmtDist(meters);
  $('sEta').textContent = fmtEta(sec);
}

/* ---------- Navigatie ---------- */
function track() {
  const rt = state.route, P = [state.pos.lon, state.pos.lat];
  const n = rt.coords.length;
  let best = { d: Infinity, i: state.idx, t: 0 };
  const scan = (a, b) => {
    for (let i = a; i < b; i++) { const pr = project(P, rt.coords[i], rt.coords[i + 1]); if (pr.d < best.d) best = { d: pr.d, i, t: pr.t }; }
  };
  scan(Math.max(0, state.idx - 3), Math.min(n - 1, state.idx + 400));
  if (best.d > 150) scan(0, n - 1);

  const tol = 45 + Math.min(state.pos.acc || 0, 60);
  if (best.d > tol) {
    state.offCount++;
    if (state.offCount >= 3) reroute();
  } else state.offCount = 0;

  state.idx = best.i;
  const along = rt.cum[best.i] + (rt.cum[best.i + 1] - rt.cum[best.i]) * best.t;
  state.along = along;
  const remain = Math.max(0, rt.total - along);

  let mi = rt.maneuvers.findIndex((m) => m.begin_shape_index > best.i);
  if (mi < 0) mi = rt.maneuvers.length - 1;
  const m = rt.maneuvers[mi];
  const dm = Math.max(0, rt.cum[Math.min(m.begin_shape_index, n - 1)] - along);
  const cur = rt.maneuvers[Math.max(0, mi - 1)];
  const curLen = (cur.length || 0) * 1000;
  const remTime = (curLen ? (cur.time || 0) * Math.min(1, dm / curLen) : 0) + rt.suffixTime[mi];
  renderSummary(remTime, remain);
  showManeuver(m, dm, rt.maneuvers[mi + 1]);
  announce(mi, m, dm);

  if (mi === rt.maneuvers.length - 1 && dm < 30) arrive();
}
function showManeuver(m, dm, next) {
  $('mIcon').innerHTML = maneuverIcon(m.type);
  $('mDist').textContent = fmtDist(dm);
  $('mInstr').textContent = m.street_names?.length && ![4, 5, 6].includes(m.type)
    ? `${shortInstr(m)} ${m.street_names[0]}` : m.instruction;
  const then = $('mThen');
  if (next && (m.length || 0) * 1000 < 400 && ![4, 5, 6].includes(m.type)) {
    then.innerHTML = `<span>Daarna</span>${maneuverIcon(next.type)}`;
    then.hidden = false;
  } else then.hidden = true;
}
function shortInstr(m) {
  const t = m.type;
  if ([10, 11, 18, 20].includes(t)) return 'Rechts naar';
  if ([15, 14, 19, 21].includes(t)) return 'Links naar';
  if ([9, 23, 37].includes(t)) return 'Rechtshouden naar';
  if ([16, 24, 38].includes(t)) return 'Linkshouden naar';
  if ([26, 27].includes(t)) return 'Rotonde naar';
  if ([12, 13].includes(t)) return 'Keer om naar';
  return 'Volg';
}
function announce(mi, m, dm) {
  const sp = Math.max(8, state.pos.speed ?? 0);
  const far = Math.min(2000, Math.max(400, sp * 45));
  const near = Math.min(250, Math.max(40, sp * 8));
  const kFar = `${mi}:far`, kNear = `${mi}:near`;
  if (dm <= near && !state.announced.has(kNear)) {
    state.announced.add(kNear); state.announced.add(kFar);
    speak(m.verbal_pre_transition_instruction || m.instruction);
  } else if (dm <= far && dm > near * 2 && !state.announced.has(kFar)) {
    state.announced.add(kFar);
    speak(`Over ${spokenDist(dm)}, ${m.verbal_transition_alert_instruction || m.instruction}`);
  }
}
async function reroute() {
  if (state.rerouting || Date.now() - state.lastReroute < 15000) return;
  state.rerouting = true; state.lastReroute = Date.now();
  toast('Je bent van de route af. Nieuwe route wordt berekend…');
  speak('Route wordt herberekend');
  try {
    const p = state.pos;
    const rt = await fetchRoute([p.lon, p.lat], [state.dest.lon, state.dest.lat], (p.speed ?? 0) > 3 ? p.heading : null);
    setRoute(rt);
    if (state.demoTimer) state.demoAlong = 0;
  } catch (err) {
    toast(routeError(err));
  } finally { state.rerouting = false; state.offCount = 0; }
}
function arrive() {
  speak('Je bent op je bestemming aangekomen');
  stopNav(true);
  toast('Je bent op je bestemming aangekomen.', 5000);
}

async function startNav() {
  if (!state.route) return;
  state.navigating = true;
  document.body.classList.add('navigating');
  showSheet('nav');
  $('navBar').hidden = false; $('speedo').hidden = false;
  setFollow(true);
  const m0 = state.route.maneuvers[0];
  // iOS staat spraak pas toe na een tik; deze eerste zin "ontgrendelt" de spraak.
  speak(m0.verbal_pre_transition_instruction || m0.instruction || 'Navigatie gestart');
  state.announced.add('0:near'); state.announced.add('0:far');
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* niet ondersteund */ }
  if (DEMO) startDemo();
  if (state.pos) { track(); camera(true); }
}
function stopNav(keepDest = false) {
  state.navigating = false;
  document.body.classList.remove('navigating');
  $('navBar').hidden = true; $('speedo').hidden = true;
  stopDemo();
  state.wakeLock?.release?.().catch(() => {}); state.wakeLock = null;
  speechSynthesis?.cancel?.();
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 });
  if (keepDest) clearAll(); else showSheet(state.route ? 'plan' : 'none');
  if (state.route) renderSummary(state.route.time, state.route.total);
}
function clearAll() {
  state.dest = null; state.route = null; state.pendingRoute = false;
  destMarker.remove(); clearRouteLine(); showSheet('none');
  $('searchInput').value = '';
  if (state.poiOn) clearPois();
}
function showSheet(mode) {
  $('sheet').hidden = mode === 'none';
  $('startBtn').hidden = mode !== 'plan';
  $('cancelBtn').textContent = mode === 'nav' ? 'Stop' : 'Wissen';
  $('fabs').style.bottom = mode === 'none' ? 'calc(var(--sb) + 40px)' : '';
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && state.navigating && !state.wakeLock) {
    try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
  }
});

/* ---------- Demo: rijden simuleren ---------- */
function startDemo() {
  stopDemo();
  state.demoAlong = 0;
  state.demoTimer = setInterval(() => {
    const rt = state.route; if (!rt) return;
    const speed = 22; // m/s ≈ 80 km/u
    state.demoAlong = Math.min(rt.total, state.demoAlong + speed * DEMO_SPEEDUP);
    let i = rt.cum.findIndex((c) => c > state.demoAlong) - 1;
    if (i < 0) i = rt.coords.length - 2;
    const seg = rt.cum[i + 1] - rt.cum[i], t = seg ? (state.demoAlong - rt.cum[i]) / seg : 0;
    const a = rt.coords[i], b = rt.coords[i + 1];
    onPosition({ lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, heading: bearing(a, b), speed, acc: 5 });
  }, 1000);
}
function stopDemo() { clearInterval(state.demoTimer); state.demoTimer = null; }

/* ---------- Truckparkings & tankstations ---------- */
const POI_FILTERS = [
  '["amenity"="parking"]["hgv"~"^(yes|designated)$"]',
  '["highway"="rest_area"]',
  '["highway"="services"]',
  '["amenity"="fuel"]["hgv"~"^(yes|designated)$"]',
  '["amenity"="fuel"]["fuel:HGV_diesel"="yes"]',
];
async function loadPois() {
  clearPois();
  let area;
  if (state.route) {
    const rt = state.route, step = Math.max(2500, rt.total / 120), pts = [];
    let next = 0;
    rt.coords.forEach((c, i) => { if (rt.cum[i] >= next) { pts.push(c); next += step; } });
    pts.push(rt.coords[rt.coords.length - 1]);
    area = `(around:900,${pts.map((c) => `${c[1].toFixed(5)},${c[0].toFixed(5)}`).join(',')})`;
  } else {
    if (map.getZoom() < 8) { toast('Zoom verder in om parkings en tankstations te zien.'); return; }
    const c = map.getCenter();
    area = `(around:${Math.min(40000, Math.round(map.getBounds().getNorthEast().distanceTo(c)))},${c.lat.toFixed(5)},${c.lng.toFixed(5)})`;
  }
  const q = `[out:json][timeout:25];(${POI_FILTERS.map((f) => `nwr${f}${area};`).join('')});out center tags 500;`;
  toast('Parkings en tankstations zoeken…', 8000);
  try {
    const r = await fetch(API.overpass, { method: 'POST', body: new URLSearchParams({ data: q }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!state.poiOn) return;
    let n = 0;
    for (const el of j.elements || []) {
      const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
      if (lat == null) continue;
      addPoi(el.tags || {}, lon, lat); n++;
    }
    toast(n ? `${n} truckparkings, rustplaatsen en tankstations gevonden.` : 'Geen truckparkings of tankstations gevonden in dit gebied.');
  } catch {
    toast('Parkings ophalen lukte niet. De dienst is druk, probeer het zo opnieuw.');
  }
}
function poiKind(t) {
  if (t.amenity === 'fuel') return { cls: 'fuel', label: 'Tankstation (vrachtwagens)' };
  if (t.highway === 'rest_area' || t.highway === 'services') return { cls: 'rest', label: t.highway === 'services' ? 'Verzorgingsplaats' : 'Rustplaats' };
  return { cls: 'park', label: 'Truckparking' };
}
const PUMP_SVG = '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M4 20h11M7 7h5v4H7zM14 9h2l2 2v6a1.5 1.5 0 0 0 3 0V9l-3-3" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
function addPoi(tags, lon, lat) {
  const kind = poiKind(tags);
  const el = document.createElement('div');
  el.className = `poi ${kind.cls}`;
  if (kind.cls === 'fuel') el.innerHTML = PUMP_SVG; else el.textContent = 'P';
  el.setAttribute('aria-label', tags.name || kind.label);

  const box = document.createElement('div'); box.className = 'pop';
  const h = document.createElement('h3'); h.textContent = tags.name || tags.brand || kind.label; box.append(h);
  const lines = [kind.label];
  if (tags['capacity:hgv']) lines.push(`Plaatsen voor vrachtwagens: ${tags['capacity:hgv']}`);
  if (tags.fee) lines.push(tags.fee === 'no' ? 'Gratis' : 'Betaald');
  if (tags.opening_hours) lines.push(tags.opening_hours === '24/7' ? 'Dag en nacht open' : `Open: ${tags.opening_hours}`);
  if (tags.toilets === 'yes') lines.push('Toiletten');
  if (tags.shower === 'yes') lines.push('Douches');
  if (tags.operator && tags.operator !== tags.name) lines.push(tags.operator);
  for (const l of lines) { const p = document.createElement('p'); p.textContent = l; box.append(p); }
  const go = document.createElement('button'); go.type = 'button'; go.textContent = 'Navigeer hierheen';
  go.addEventListener('click', () => {
    popup.remove();
    const wasNav = state.navigating;
    state.dest = { lon, lat, name: tags.name || kind.label };
    destMarker.setLngLat([lon, lat]).addTo(map);
    $('destName').textContent = state.dest.name;
    if (wasNav) { state.lastReroute = 0; reroute(); } else planRoute();
  });
  box.append(go);
  const popup = new maplibregl.Popup({ offset: 18, maxWidth: '280px' }).setDOMContent(box);
  state.poiMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).setPopup(popup).addTo(map));
}
function clearPois() { state.poiMarkers.forEach((m) => m.remove()); state.poiMarkers = []; }

/* ---------- Knoppen ---------- */
$('startBtn').addEventListener('click', startNav);
$('cancelBtn').addEventListener('click', () => { if (state.navigating) stopNav(false); else clearAll(); });
$('locateBtn').addEventListener('click', () => {
  if (!state.pos) { toast('Nog geen GPS-positie.'); return; }
  setFollow(true); camera();
});
$('poiBtn').addEventListener('click', () => {
  state.poiOn = !state.poiOn;
  $('poiBtn').classList.toggle('on', state.poiOn);
  if (state.poiOn) loadPois(); else { clearPois(); toast('Parkings en tankstations verborgen.'); }
});
function renderVoice() { $('voiceBtn').classList.toggle('off', !cfg.voice); }
$('voiceBtn').addEventListener('click', () => {
  cfg.voice = !cfg.voice; saveCfg(); renderVoice();
  toast(cfg.voice ? 'Gesproken instructies aan' : 'Gesproken instructies uit');
  if (cfg.voice) speak('Spraak staat aan', true);
});

/* ---------- Instellingen-venster ---------- */
const FIELDS = ['h', 'w', 'l', 'wt', 'ax'];
function renderChip() {
  $('truckChip').textContent = `${nl(cfg.h, 2)} m hoog · ${nl(cfg.wt)} t · ${nl(cfg.l)} m lang${cfg.hz ? ' · ADR' : ''}`;
}
function fillForm(v) {
  FIELDS.forEach((k) => { $(k).value = v[k]; });
  $('hz').checked = !!v.hz; $('toll').checked = !!v.toll; $('ferry').checked = !!v.ferry;
}
$('settingsBtn').addEventListener('click', () => { fillForm(cfg); $('settings').showModal(); });
$('truckChip').addEventListener('click', () => $('settingsBtn').click());
document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => {
  fillForm({ ...cfg, ...PRESETS[b.dataset.p] });
}));
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'ok') return;
  FIELDS.forEach((k) => { const v = parseFloat(String($(k).value).replace(',', '.')); if (!Number.isNaN(v) && v > 0) cfg[k] = v; });
  cfg.hz = $('hz').checked; cfg.toll = $('toll').checked; cfg.ferry = $('ferry').checked;
  saveCfg(); renderChip();
  toast('Vrachtwagengegevens opgeslagen');
  if (state.dest && state.pos && !state.navigating) planRoute();
});

/* ---------- Start ---------- */
renderChip(); renderVoice(); showSheet('none');
startGps();
if (DEMO) toast(`Demomodus: GPS wordt gesimuleerd vanaf Utrecht${DEMO_SPEEDUP > 1 ? ` (${DEMO_SPEEDUP}x sneller)` : ''}.`, 5000);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
