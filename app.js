'use strict';
/* TruckRoute — vrachtwagennavigatie als web-app.
   Met TomTom-sleutel: vrachtwagenroutes met live verkeer, files, rijstroken en maximumsnelheden.
   Zonder sleutel: Valhalla (FOSSGIS, 'truck'-profiel). Zoeken: Photon. POI's: Overpass. Kaart: OpenFreeMap. */

const API = {
  valhalla: 'https://valhalla1.openstreetmap.de/route',
  tomtom: 'https://api.tomtom.com',
  geocode: 'https://photon.komoot.io/api/',
  reverse: 'https://photon.komoot.io/reverse',
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ],
  pdok: 'https://api.pdok.nl/bzk/locatieserver/search/v3_1',
  vlaanderen: 'https://geo.api.vlaanderen.be/geolocation/v4/Location',
  nominatim: 'https://nominatim.openstreetmap.org/search',
  styleDay: 'https://tiles.openfreemap.org/styles/liberty',
  styleNight: 'https://tiles.openfreemap.org/styles/dark',
};
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');                      // ?demo of ?demo=4 (4x sneller) simuleert rijden
const DEMO_SPEEDUP = Math.max(1, Number(params.get('demo')) || 1);
// Testhulp: ?to=lat,lon zet een bestemming, &autostart=1 start meteen de navigatie.
const AUTO_TO = (params.get('to') || '').split(',').map(Number);
const AUTO_START = params.has('autostart');
let autoDone = false;
const LIVE_CHECK_MS = 120000;                         // elke 2 minuten verkeer opnieuw bekijken
const $ = (id) => document.getElementById(id);
// Overpass (parkings, flitsers): bij drukte of storing de volgende server proberen.
let overpassIdx = 0;
async function overpass(q) {
  let lastErr = new Error('geen server');
  for (let k = 0; k < API.overpass.length; k++) {
    const i = (overpassIdx + k) % API.overpass.length;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const r = await fetch(API.overpass[i], { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      overpassIdx = i; // deze werkte: volgende keer hier beginnen
      return j;
    } catch (e) { lastErr = e; } finally { clearTimeout(timer); }
  }
  throw lastErr;
}
// In de iPhone-app (TruckRoute.ipa) praten we met de app zelf voor GPS en spraak.
const NATIVE = !!window.webkit?.messageHandlers?.truckroute;
const native = (msg) => { try { window.webkit.messageHandlers.truckroute.postMessage(msg); } catch { /* geen app */ } };

/* ---------- Instellingen ---------- */
const PRESETS = {
  trekker: { h: 4.0, w: 2.55, l: 16.5, wt: 40, ax: 11.5, axles: 5, maxSpeed: 80 },
  bakwagen: { h: 3.6, w: 2.55, l: 10, wt: 18, ax: 10, axles: 2, maxSpeed: 80 },
  bestel: { h: 2.7, w: 2.1, l: 6.5, wt: 3.5, ax: 2, axles: 2, maxSpeed: 100 },
};
// Tol voor vrachtwagens in euro per km (schatting voor een zware trekker-oplegger, Euro VI). Zelf aan te passen.
const TOLL_COUNTRIES = { NL: 'Nederland', BE: 'België', DE: 'Duitsland', FR: 'Frankrijk', LU: 'Luxemburg', AT: 'Oostenrijk',
  CH: 'Zwitserland', DK: 'Denemarken', PL: 'Polen', CZ: 'Tsjechië', IT: 'Italië', ES: 'Spanje', PT: 'Portugal',
  HU: 'Hongarije', SK: 'Slowakije', SI: 'Slovenië', GB: 'Verenigd Koninkrijk', SE: 'Zweden', NO: 'Noorwegen' };
const TOLL_DEFAULTS = { NL: 0.19, BE: 0.20, DE: 0.35, FR: 0.25, LU: 0, AT: 0.45, CH: 1.20, DK: 0.15, PL: 0.10, CZ: 0.20,
  IT: 0.20, ES: 0.15, PT: 0.20, HU: 0.30, SK: 0.25, SI: 0.30, GB: 0, SE: 0, NO: 0 };
const TOLL_ALL_ROADS = { CH: true }; // Zwitserland rekent op alle wegen, de rest op snelwegen
const DEFAULTS = { ...PRESETS.trekker, hz: false, toll: false, ferry: false, voice: true, ttKey: '', trafficLayer: true,
  fuelUse: 30, fuelPrice: 1.70, tollRates: { ...TOLL_DEFAULTS },
  theme: 'auto', accent: 'geel', textSize: 'normaal', font: 'standaard', autoOffline: false,
  axles: 5, maxSpeed: 80, emission: 'euro6', adrTunnel: '', satellite: false, cams: true, camsAbroad: false,
  loaded: true, emptyWt: 15, emptyAx: 8, driveTimer: true,
  showFuel: true, showToll: true, showDrive: true, navZoom: 0, saver: false };
const ACCENTS = { geel: ['#f5a400', '#1b1300'], oranje: ['#ff6a13', '#ffffff'], rood: ['#e0352b', '#ffffff'],
  groen: ['#1f9d55', '#ffffff'], blauw: ['#1f6feb', '#ffffff'], paars: ['#7b4dff', '#ffffff'] };
const SIZES = { klein: 0.9, normaal: 1, groot: 1.15, xl: 1.3 };
const FONTS = {
  standaard: ['"Barlow", -apple-system, system-ui, sans-serif', '"Barlow Condensed", "Arial Narrow", -apple-system, system-ui, sans-serif'],
  iphone: ['-apple-system, system-ui, sans-serif', '-apple-system, system-ui, sans-serif'],
  leesbaar: ['"Atkinson Hyperlegible", -apple-system, system-ui, sans-serif', '"Atkinson Hyperlegible", -apple-system, system-ui, sans-serif'],
};
function loadCfg() {
  try {
    const saved = JSON.parse(localStorage.getItem('truckroute.cfg') || '{}');
    return { ...DEFAULTS, ...saved, tollRates: { ...TOLL_DEFAULTS, ...(saved.tollRates || {}) } };
  }
  catch { return { ...DEFAULTS }; }
}
function saveCfg() { try { localStorage.setItem('truckroute.cfg', JSON.stringify(cfg)); } catch { /* geen opslag */ } }
let cfg = loadCfg();
const hasLive = () => !!cfg.ttKey;
// Gewicht waarmee gerekend wordt: geladen of leeg.
const effWt = () => (cfg.loaded ? cfg.wt : Math.min(cfg.wt, cfg.emptyWt || cfg.wt));
const effAx = () => (cfg.loaded ? cfg.ax : Math.min(cfg.ax, cfg.emptyAx || cfg.ax));

const state = {
  pos: null,            // {lon, lat, heading, speed, acc}
  from: null,           // null = mijn locatie, anders {lon, lat, name}
  dest: null,           // {lon, lat, name}
  viaPending: false,    // eerst naar A rijden?
  route: null,
  routes: [], sel: 0,
  stops: [], navStops: [], addingStop: false,
  navigating: false,
  follow: true,
  idx: 0, along: 0, offCount: 0, lastReroute: 0, rerouting: false,
  announced: new Set(),
  poiOn: false, poiMarkers: [],
  pendingRoute: false,
  activeField: 'to',
  wakeLock: null, liveTimer: null, demoTimer: null,
  gps: 'zoeken',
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
  return `${nl(Math.round(m / 500) / 2, 1)} kilometer`;
}
function fmtDur(s) {
  const min = Math.max(0, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} u`;
}
const fmtMin = (s) => `${Math.max(1, Math.round(s / 60))} min`;
const fmtEta = (s) => new Date(Date.now() + s * 1000).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const pt = (o) => [o.lon, o.lat];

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
// prio 'turn' = afslag/aankomst: onderbreekt een melding, maar nooit een andere afslag.
// prio 'info' = file, flitser, herberekenen: sluit achteraan aan, en vervalt als er al veel wacht.
const voiceQ = [];
function enqueueSpeech(text, prio) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'nl-NL'; if (nlVoice) u.voice = nlVoice;
  const item = { prio, text };
  const done = () => { const i = voiceQ.indexOf(item); if (i >= 0) voiceQ.splice(i, 1); };
  u.onend = done; u.onerror = done;
  voiceQ.push(item);
  speechSynthesis.speak(u);
}
function speak(text, force = false, prio = 'turn') {
  if (!text || (!cfg.voice && !force)) return;
  if (NATIVE) { native({ type: 'speak', text, prio }); return; }
  if (!('speechSynthesis' in window)) return;
  if (prio === 'info' && voiceQ.length >= 2) return; // geen achterstand aan meldingen opbouwen
  if (prio === 'turn' && voiceQ.some((q) => q.prio === 'info')) {
    // Meldingen eruit; afslagen die nog wachtten blijven, en de nieuwe afslag sluit aan.
    const turns = voiceQ.filter((q) => q.prio === 'turn').map((q) => q.text);
    voiceQ.length = 0; speechSynthesis.cancel();
    turns.forEach((t) => enqueueSpeech(t, 'turn'));
  }
  enqueueSpeech(text, prio);
}

/* ---------- Iconen ---------- */
const KIND_ANGLE = { straight: 0, depart: 0, merge: 0, 'slight-right': 45, right: 90, 'sharp-right': 135, 'slight-left': -45, left: -90, 'sharp-left': -135, 'exit-right': 45, 'exit-left': -45 };
function arrowSvg(angle, stroke = 7) {
  const a = rad(angle), L = 16;
  const ex = 32 + L * Math.sin(a), ey = 30 - L * Math.cos(a);
  const dx = Math.sin(a), dy = -Math.cos(a);
  const tip = [ex + dx * 11, ey + dy * 11], b1 = [ex - dy * 10, ey + dx * 10], b2 = [ex + dy * 10, ey - dx * 10];
  const f = (n) => n.toFixed(1);
  return `<svg viewBox="0 0 64 64"><path d="M32 61 V30 L${f(ex)} ${f(ey)}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/><path d="M${f(tip[0])} ${f(tip[1])} L${f(b1[0])} ${f(b1[1])} L${f(b2[0])} ${f(b2[1])} Z" fill="currentColor"/></svg>`;
}
const UTURN_SVG = '<svg viewBox="0 0 64 64"><path d="M40 60 V28 a8 8 0 0 0 -16 0 V42" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 40 L24 53 L34 40 Z" fill="currentColor"/></svg>';
const ROUNDABOUT_SVG = '<svg viewBox="0 0 64 64"><circle cx="32" cy="27" r="11" fill="none" stroke="currentColor" stroke-width="6"/><path d="M32 61 V38" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path d="M40 19 L51 9" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path d="M57 3 L45 6 L54 15 Z" fill="currentColor"/></svg>';
const FLAG_SVG = '<svg viewBox="0 0 64 64"><path d="M18 61 V6" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M21 8 H51 L43 19 L51 30 H21 Z" fill="#f5a400"/></svg>';
const FERRY_SVG = '<svg viewBox="0 0 64 64"><path d="M10 38 H54 L46 52 H18 Z" fill="currentColor"/><path d="M20 38 V26 H44 V38 M30 26 V18 H38 V26" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/><path d="M6 58 q6 -4 12 0 t12 0 t12 0 t12 0" fill="none" stroke="currentColor" stroke-width="3"/></svg>';
function kindIcon(kind) {
  if (kind === 'arrive' || kind === 'waypoint') return FLAG_SVG;
  if (kind === 'roundabout') return ROUNDABOUT_SVG;
  if (kind === 'uturn') return UTURN_SVG;
  if (kind === 'ferry') return FERRY_SVG;
  return arrowSvg(KIND_ANGLE[kind] ?? 0);
}
const LANE_ANGLE = { STRAIGHT: 0, SLIGHT_RIGHT: 40, RIGHT: 80, SHARP_RIGHT: 120, SLIGHT_LEFT: -40, LEFT: -80, SHARP_LEFT: -120 };
function laneSvg(dir) {
  if (dir === 'U_TURN' || dir === 'UTURN') return UTURN_SVG;
  return arrowSvg(LANE_ANGLE[dir] ?? 0, 6);
}

/* ---------- Kaart ---------- */
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (cfg.theme === 'dark' ? true : cfg.theme === 'light' ? false : darkQuery.matches);
/* ---------- Offline kaarten: kaartstukjes bewaren op het toestel ---------- */
const TILE_MAX_AGE = 30 * 864e5; // na 30 dagen een opgeslagen stukje op de achtergrond vernieuwen
// Elk item: { ts: opslagmoment, b: gegevens, keep: zelf opgeslagen (route/gebied) }
const tileDB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('truckroute-tiles', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (db.objectStoreNames.contains('t')) db.deleteObjectStore('t'); // oude opslag zonder datum
      db.createObjectStore('t').createIndex('ts', 'ts');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('t', mode);
      const req = fn(t.objectStore('t'));
      t.oncomplete = () => res(req && 'result' in req ? req.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  };
  return {
    entry: (k) => run('readonly', (st) => st.get(k)),
    get: async (k) => (await run('readonly', (st) => st.get(k)))?.b,
    put: (k, b, keep = false) => run('readwrite', (st) => st.put({ ts: Date.now(), b, keep }, k)),
    count: () => run('readonly', (st) => st.count()),
    clear: () => run('readwrite', (st) => st.clear()),
    // De oudste automatisch bewaarde stukjes weggooien; zelf opgeslagen kaarten blijven staan.
    async evict(n) {
      const db = await open();
      return new Promise((res) => {
        const t = db.transaction('t', 'readwrite');
        let removed = 0;
        t.objectStore('t').index('ts').openCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (!c || removed >= n) return;
          if (!c.value.keep) { c.delete(); removed++; }
          c.continue();
        };
        t.oncomplete = () => res(removed);
        t.onerror = () => res(removed);
      });
    },
  };
})();
const AUTO_CACHE_MAX = 40000; // bekeken kaartstukjes die we hooguit automatisch bewaren
let tileCount = 0, evicting = false;
tileDB.count().then((n) => { tileCount = n; }).catch(() => {});
async function autoStore(url, buf) {
  if (tileCount >= AUTO_CACHE_MAX && !evicting) {
    evicting = true;
    try { const n = await tileDB.evict(4000); tileCount = Math.max(0, tileCount - n); } catch { /* */ }
    evicting = false;
  }
  if (tileCount < AUTO_CACHE_MAX) { tileCount++; tileDB.put(url, buf).catch(() => {}); }
}
const refreshing = new Set();
function refreshTile(url, keep) {
  if (refreshing.has(url) || refreshing.size >= 4 || navigator.onLine === false) return;
  refreshing.add(url);
  fetch(url).then(async (r) => { if (r.ok) await tileDB.put(url, await r.arrayBuffer(), keep); })
    .catch(() => {}).finally(() => refreshing.delete(url));
}
// Alle kaartverzoeken lopen via 'offl://': eerst kijken of het stukje al op het toestel staat.
maplibregl.addProtocol('offl', async (params, abort) => {
  const url = params.url.slice('offl://'.length);
  let entry;
  try { entry = await tileDB.entry(url); } catch { entry = undefined; }
  let buf = entry?.b;
  // Oud stukje: nu tonen wat we hebben, en op de achtergrond een nieuwe versie ophalen.
  if (buf && Date.now() - (entry.ts || 0) > TILE_MAX_AGE) refreshTile(url, !!entry.keep);
  if (!buf) {
    const r = await fetch(url, { signal: abort.signal });
    if (r.status === 204 || r.status === 404) return { data: params.type === 'json' ? {} : new ArrayBuffer(0) };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    buf = await r.arrayBuffer();
    autoStore(url, buf);
  }
  if (params.type === 'json') return { data: JSON.parse(new TextDecoder().decode(buf)) };
  return { data: buf };
});
async function cachedJSON(url) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    tileDB.put(`json:${url}`, j).catch(() => {});
    return j;
  } catch (err) {
    const j = await tileDB.get(`json:${url}`).catch(() => null);
    if (j) return j;
    throw err;
  }
}
// Kaartstijl ophalen (of uit opslag) en alle bronnen via 'offl://' laten lopen.
async function offlineStyle(url) {
  const st = JSON.parse(JSON.stringify(await cachedJSON(url)));
  for (const src of Object.values(st.sources || {})) {
    if (src.type === 'vector' && src.url && !src.tiles) {
      const tj = await cachedJSON(src.url);
      src.tiles = tj.tiles; src.minzoom = tj.minzoom ?? 0; src.maxzoom = tj.maxzoom ?? 14;
      if (!src.attribution && tj.attribution) src.attribution = tj.attribution;
      if (tj.bounds) src.bounds = tj.bounds;
      delete src.url;
    }
    if (src.type === 'vector' && src.tiles?.length && !state.tileTemplate) { state.tileTemplate = src.tiles[0]; state.tileMaxZoom = src.maxzoom ?? 14; }
    if (src.tiles) src.tiles = src.tiles.map((t) => (t.startsWith('offl://') ? t : `offl://${t}`));
  }
  if (st.glyphs) st.glyphs = `offl://${st.glyphs}`;
  if (typeof st.sprite === 'string') st.sprite = `offl://${st.sprite}`;
  else if (Array.isArray(st.sprite)) st.sprite = st.sprite.map((x) => ({ ...x, url: `offl://${x.url}` }));
  return st;
}

// Kaartscherpte: een iPhone tekent met 3x zoveel pixels per punt. 2x is voor een kaart haast niet
// van echt te onderscheiden en scheelt meer dan de helft rekenwerk (= warmte en stroom).
function mapPixelRatio() { return Math.min(devicePixelRatio || 1, cfg.saver ? 1.5 : 2); }
const map = new maplibregl.Map({
  container: 'map', center: [5.29, 52.13], zoom: 7,
  style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9ece7' } }] },
  attributionControl: false, maxPitch: 70,
  pixelRatio: mapPixelRatio(),
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
// Bronvermelding ingeklapt tot een i-knopje; alleen open als je er zelf op tikt.
document.addEventListener('click', (e) => {
  if (e.target.closest?.('.maplibregl-ctrl-attrib-button')) document.body.classList.toggle('attrib-open');
  else if (!e.target.closest?.('.maplibregl-ctrl-attrib')) document.body.classList.remove('attrib-open');
});
let mapStyle = null;
async function applyMapStyle() {
  const want = isDark() ? API.styleNight : API.styleDay;
  if (want === mapStyle) return;
  for (const url of want === API.styleDay ? [want] : [want, API.styleDay]) {
    try { const st = await offlineStyle(url); mapStyle = want; map.setStyle(st, { diff: false }); return; }
    catch { /* volgende proberen */ }
  }
  toast('De kaart kan niet worden geladen. Controleer je internet, of sla eerst kaarten op voor offline gebruik.', 6000);
}
map.on('style.load', () => { add3dBuildings(); addHouseNumbers(); addRouteLayers(); applyTrafficLayer(); applySatellite(); });

/* ---------- Huisnummers (uit de kaartgegevens, vanaf straatniveau) ---------- */
function addHouseNumbers() {
  const style = map.getStyle();
  if (!style || map.getLayer('tr-housenr')) return;
  const layers = style.layers || [];
  const src = layers.find((l) => l['source-layer'] === 'building')?.source
    || Object.keys(style.sources || {}).find((k) => style.sources[k].type === 'vector');
  if (!src) return;
  // Zelfde lettertype als de straatnamen, zodat het zeker beschikbaar is.
  const font = layers.map((l) => l.layout?.['text-font']).find((f) => Array.isArray(f) && f.every((x) => typeof x === 'string')) || ['Noto Sans Regular'];
  try {
    map.addLayer({
      id: 'tr-housenr', type: 'symbol', source: src, 'source-layer': 'housenumber', minzoom: 16.5,
      layout: { 'text-field': ['get', 'housenumber'], 'text-font': font,
        'text-size': ['interpolate', ['linear'], ['zoom'], 16.5, 10, 19, 13], 'text-padding': 2, 'text-allow-overlap': false },
      paint: houseNumberPaint(),
    });
  } catch { /* kaartstijl zonder huisnummers */ }
}
function houseNumberPaint() {
  if (cfg.satellite) return { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.75)', 'text-halo-width': 1.4 };
  return isDark() ? { 'text-color': '#c7ced6', 'text-halo-color': '#151a20', 'text-halo-width': 1.2 }
    : { 'text-color': '#6b6258', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 };
}

/* ---------- Satellietbeeld ---------- */
// Nederland: luchtfoto's van de overheid (PDOK, zeer scherp). Elders: Esri World Imagery.
const SAT = {
  pdok: 'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg',
  esri: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
};
function applySatellite() {
  if (!map.getStyle()) return;
  ['sat-pdok', 'sat-esri'].forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); });
  $('satBtn').classList.toggle('on', !!cfg.satellite);
  const layers = map.getStyle().layers || [];
  // 3D-gebouwen verbergen boven een luchtfoto
  layers.filter((l) => l.type === 'fill-extrusion').forEach((l) => map.setLayoutProperty(l.id, 'visibility', cfg.satellite ? 'none' : 'visible'));
  if (map.getLayer('tr-housenr')) Object.entries(houseNumberPaint()).forEach(([k, v]) => map.setPaintProperty('tr-housenr', k, v));
  if (!cfg.satellite) return;
  const before = layers.find((l) => l.type === 'symbol')?.id || (map.getLayer('tt-flow') ? 'tt-flow' : map.getLayer('route-alts-casing') ? 'route-alts-casing' : undefined);
  map.addSource('sat-esri', { type: 'raster', tiles: [SAT.esri], tileSize: 256, maxzoom: 19, attribution: 'Satellietbeeld © Esri, Maxar, Earthstar Geographics' });
  map.addSource('sat-pdok', { type: 'raster', tiles: [SAT.pdok], tileSize: 256, maxzoom: 21, bounds: [3.1, 50.6, 7.3, 53.7], attribution: 'Luchtfoto © Beeldmateriaal Nederland (PDOK)' });
  map.addLayer({ id: 'sat-esri', type: 'raster', source: 'sat-esri' }, before);
  map.addLayer({ id: 'sat-pdok', type: 'raster', source: 'sat-pdok' }, before);
  updatePdok();
}
// PDOK geeft buiten Nederland lege beelden: dan alleen Esri tonen.
function updatePdok() {
  if (!map.getLayer('sat-pdok')) return;
  const c = map.getCenter();
  map.setLayoutProperty('sat-pdok', 'visibility', countryAt(c.lng, c.lat, null) === 'NL' ? 'visible' : 'none');
}
map.on('moveend', updatePdok);
function setSatellite(on) {
  cfg.satellite = on; saveCfg(); applySatellite();
}

function add3dBuildings() {
  const style = map.getStyle();
  if (style.layers.some((l) => l.type === 'fill-extrusion')) return;
  const src = Object.keys(style.sources).find((k) => style.sources[k].type === 'vector');
  if (!src) return;
  try {
    map.addLayer({ id: 'tr-3d', type: 'fill-extrusion', source: src, 'source-layer': 'building', minzoom: 15,
      paint: { 'fill-extrusion-color': isDark() ? '#2a313a' : '#d9d6cf',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.75 } });
  } catch { /* kaartstijl zonder gebouwen */ }
}
const EMPTY = { type: 'FeatureCollection', features: [] };
function addRouteLayers() {
  if (!map.getSource('route')) map.addSource('route', { type: 'geojson', data: EMPTY });
  if (!map.getSource('jams')) map.addSource('jams', { type: 'geojson', data: EMPTY });
  if (!map.getSource('alts')) map.addSource('alts', { type: 'geojson', data: EMPTY });
  const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 6, a, 17, b];
  if (!map.getLayer('route-alts')) {
    // Alternatieve routes: grijs, aantikken om te kiezen.
    map.addLayer({ id: 'route-alts-casing', type: 'line', source: 'alts', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#5b6573', 'line-width': w(6, 18) } });
    map.addLayer({ id: 'route-alts', type: 'line', source: 'alts', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#a9b4c2', 'line-width': w(4, 12) } });
    map.addLayer({ id: 'route-alts-hit', type: 'line', source: 'alts', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 28 } });
  }
  if (!map.getLayer('route-casing')) {
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#0a3a8a', 'line-width': w(6, 20) } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#2b7bff', 'line-width': w(4, 14) } });
    map.addLayer({ id: 'route-jams', type: 'line', source: 'jams', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['case', ['>=', ['get', 'mag'], 3], '#e5412f', '#f08a00'], 'line-width': w(4, 14) } });
  }
  if (state.route) drawRoute();
  drawAlts();
}
map.on('click', 'route-alts-hit', (e) => {
  const i = e.features?.[0]?.properties?.i;
  if (i == null) return;
  if (state.navigating) { if (state.overview) pickNavAlt(Number(i)); } else selectRoute(Number(i));
});
map.on('mouseenter', 'route-alts-hit', () => { map.getCanvas().style.cursor = 'pointer'; });
map.on('mouseleave', 'route-alts-hit', () => { map.getCanvas().style.cursor = ''; });
function applyTrafficLayer() {
  if (!map.isStyleLoaded() && !map.getLayer('route-casing')) return;
  ['inc-line', 'inc-casing', 'tt-flow', 'tt-inc'].forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
  ['incidents', 'tt-flow', 'tt-inc'].forEach((id) => { if (map.getSource(id)) map.removeSource(id); });
  $('trafficBtn').classList.toggle('on', hasLive() && cfg.trafficLayer);
  if (!hasLive() || !cfg.trafficLayer) { clearIncidents(); return; }
  const k = encodeURIComponent(cfg.ttKey);
  // Alleen vertraging tonen (geen groene lijnen voor vrije doorgang): rustiger beeld.
  map.addSource('tt-flow', { type: 'raster', tileSize: 256, attribution: '© TomTom verkeer',
    tiles: [`${API.tomtom}/traffic/map/4/tile/flow/relative-delay/{z}/{x}/{y}.png?key=${k}&tileSize=256`] });
  map.addSource('incidents', { type: 'geojson', data: INC.data || EMPTY });
  const before = map.getLayer('route-alts-casing') ? 'route-alts-casing' : map.getLayer('route-casing') ? 'route-casing' : undefined;
  map.addLayer({ id: 'tt-flow', type: 'raster', source: 'tt-flow', paint: { 'raster-opacity': 0.75 } }, before);
  const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 7, a, 16, b];
  map.addLayer({ id: 'inc-casing', type: 'line', source: 'incidents', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': w(4, 14), 'line-opacity': 0.9 } }, before);
  map.addLayer({ id: 'inc-line', type: 'line', source: 'incidents', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': w(2.5, 10), 'line-color': ['case', ['==', ['get', 'cat'], 8], '#7a1010', ['>=', ['get', 'mag'], 3], '#e5412f',
      ['==', ['get', 'mag'], 2], '#f08a00', '#e0a100'] } }, before);
  loadIncidents(true);
}

/* ---------- Files en meldingen (TomTom), als lijnen met vertraging ---------- */
const INC = { data: null, bbox: null, last: 0, markers: [], timer: null, busy: false };
const INC_TEXT = { 1: 'Ongeval', 2: 'Mist', 3: 'Gevaarlijke situatie', 4: 'Regen', 5: 'Gladheid', 6: 'File', 7: 'Rijstrook dicht',
  8: 'Weg afgesloten', 9: 'Wegwerkzaamheden', 10: 'Harde wind', 11: 'Wateroverlast', 14: 'Pechgeval' };
function clearIncidents() {
  INC.markers.forEach((m) => m.remove()); INC.markers = []; INC.data = null; INC.bbox = null; INC.items = [];
  map.getSource('incidents')?.setData(EMPTY);
}
async function loadIncidents(force = false) {
  if (!hasLive() || !cfg.trafficLayer || INC.busy) return;
  if (map.getZoom() < 7.5) { INC.markers.forEach((m) => m.remove()); INC.markers = []; map.getSource('incidents')?.setData(EMPTY); INC.bbox = null; return; }
  const b = map.getBounds();
  const inside = INC.bbox && b.getWest() >= INC.bbox[0] && b.getSouth() >= INC.bbox[1] && b.getEast() <= INC.bbox[2] && b.getNorth() <= INC.bbox[3];
  if (!force && inside && Date.now() - INC.last < 180000) return;
  if (!force && Date.now() - INC.last < 15000) { clearTimeout(INC.timer); INC.timer = setTimeout(() => loadIncidents(), 15000); return; }
  // Iets ruimer ophalen dan het beeld, maar binnen de limiet van TomTom (10.000 km²).
  const c = b.getCenter();
  let hw = (b.getEast() - b.getWest()) * 0.65, hh = (b.getNorth() - b.getSouth()) * 0.65;
  const km2 = (2 * hw * 111 * Math.cos(rad(c.lat))) * (2 * hh * 111);
  if (km2 > 9500) { const f = Math.sqrt(9500 / km2); hw *= f; hh *= f; }
  const bbox = [c.lng - hw, c.lat - hh, c.lng + hw, c.lat + hh];
  const fields = '{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,events{description,code},from,to,length,delay,roadNumbers}}}';
  INC.busy = true;
  try {
    const r = await fetch(`${API.tomtom}/traffic/services/5/incidentDetails?key=${encodeURIComponent(cfg.ttKey)}&bbox=${bbox.map((v) => v.toFixed(4)).join(',')}&fields=${encodeURIComponent(fields)}&language=nl-NL&timeValidityFilter=present`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    INC.bbox = bbox; INC.last = Date.now();
    renderIncidents(j.incidents || []);
  } catch { /* volgende keer opnieuw */ }
  finally { INC.busy = false; }
}
function renderIncidents(list) {
  const feats = [];
  INC.items = [];
  for (const inc of list) {
    const p = inc.properties || {}, g = inc.geometry || {};
    const mag = p.magnitudeOfDelay ?? 0, cat = p.iconCategory ?? 0, delay = p.delay || 0;
    const coords = g.type === 'LineString' ? g.coordinates : g.coordinates ? [g.coordinates] : [];
    if (g.type === 'LineString' && coords.length > 1) feats.push({ type: 'Feature', geometry: g, properties: { mag, cat, delay } });
    if (delay < 60 && cat !== 8) continue;
    const mid = coords[Math.floor(coords.length / 2)];
    if (!mid) continue;
    INC.items.push({ p, mag, cat, delay, coords, mid, len: p.length || 0 });
  }
  INC.data = { type: 'FeatureCollection', features: feats };
  map.getSource('incidents')?.setData(INC.data);
  markIncidentsOnRoute();
  placeIncidentLabels();
}
// Ligt de melding op de huidige route? (binnen 40 m van de routelijn)
function markIncidentsOnRoute() {
  const rt = state.route;
  for (const it of INC.items || []) {
    it.onRoute = false;
    if (!rt) continue;
    const sample = it.coords.filter((_, k) => k % Math.max(1, Math.floor(it.coords.length / 6)) === 0).slice(0, 8);
    outer: for (const c of sample) {
      for (let i = 0; i < rt.coords.length - 1; i++) {
        const a = rt.coords[i];
        if (Math.abs(a[1] - c[1]) > 0.02 || Math.abs(a[0] - c[0]) > 0.03) continue;
        if (project(c, a, rt.coords[i + 1]).d < 40) { it.onRoute = true; break outer; }
      }
    }
  }
}
// Labels kiezen: belangrijkste eerst, niets dat elkaar overlapt, minder bij uitzoomen.
function placeIncidentLabels() {
  INC.markers.forEach((m) => m.remove()); INC.markers = [];
  const z = map.getZoom();
  const prio = (it) => (it.onRoute ? 1e6 : 0) + (it.cat === 8 ? it.len : it.delay * 10);
  const cands = (INC.items || []).filter((it) => {
    if (it.onRoute) return true;
    if (z < 11) return false; // uitgezoomd: alleen wat op je route ligt
    if (it.cat === 8) return it.len >= 1000 || z >= 16; // kleine afsluiting naast de route: alleen de streep
    return it.delay >= 300 || z >= 13; // file naast de route: pas bij flinke vertraging of ingezoomd
  }).sort((a, b) => prio(b) - prio(a));
  const kept = [];
  for (const it of cands) {
    const px = map.project(it.mid);
    if (kept.some((q) => Math.hypot(q.x - px.x, q.y - px.y) < (it.cat === 8 ? 40 : 70))) continue;
    kept.push(px);
    const el = document.createElement('div');
    if (it.cat === 8) {
      el.className = `jam-closed${it.onRoute ? ' on-route' : ''}`;
      el.setAttribute('aria-label', 'Weg afgesloten');
    } else {
      el.className = `jam-pill m${Math.min(3, Math.max(1, it.mag))}${it.onRoute ? ' on-route' : ''}`;
      el.textContent = `+${Math.round(it.delay / 60)} min`;
    }
    const box = document.createElement('div'); box.className = 'pop';
    const h = document.createElement('h3'); h.textContent = it.p.events?.[0]?.description || INC_TEXT[it.cat] || 'Verkeersmelding'; box.append(h);
    const lines = [];
    if (it.onRoute) lines.push('Ligt op je route');
    if (it.p.roadNumbers?.length) lines.push(it.p.roadNumbers.join(', '));
    if (it.p.from || it.p.to) lines.push([it.p.from, it.p.to].filter(Boolean).join(' → '));
    if (it.len) lines.push(`Lengte: ${fmtDist(it.len)}`);
    if (it.delay) lines.push(`Vertraging: ${fmtMin(it.delay)}`);
    for (const l of lines) { const e = document.createElement('p'); e.textContent = l; box.append(e); }
    INC.markers.push(new maplibregl.Marker({ element: el }).setLngLat(it.mid)
      .setPopup(new maplibregl.Popup({ offset: 14, maxWidth: '280px' }).setDOMContent(box)).addTo(map));
    if (INC.markers.length >= 25) break;
  }
}
map.on('zoomend', () => { if (INC.items?.length && !state.navigating) placeIncidentLabels(); });
map.on('moveend', () => loadIncidents());
setInterval(() => { if (document.visibilityState === 'visible') loadIncidents(true); }, 180000);

// Eigen positie
const meEl = document.createElement('div');
meEl.className = 'me';
meEl.innerHTML = '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" fill="#fff"/><circle cx="22" cy="22" r="16" fill="#2b7bff"/><path d="M22 9 L31 31 L22 26.5 L13 31 Z" fill="#fff"/></svg>';
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
let meOnMap = false;
const destMarker = new maplibregl.Marker({ color: '#f5a400' });
const fromMarker = new maplibregl.Marker({ color: '#2b7bff' });

function updateMe() {
  const p = state.pos; if (!p) return;
  if (!(state.navigating && anim.running)) meMarker.setLngLat(pt(p)).setRotation(headingFor());
  if (!meOnMap) { meMarker.addTo(map); meOnMap = true; }
  const kmh = p.speed != null && p.speed >= 0 ? Math.round(p.speed * 3.6) : null;
  $('speedVal').textContent = kmh ?? '–';
  const lim = state.navigating ? currentLimit() : null;
  $('limit').hidden = !lim;
  if (lim) $('limitVal').textContent = lim;
  $('speedo').classList.toggle('over', !!(lim && kmh && kmh > lim + 3));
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
    startAnim(); // kaart en pijl bewegen elk beeldje mee (zie Vloeiende beweging)
  } else {
    map.easeTo({ center: pt(p), zoom: Math.max(map.getZoom(), 15), duration: instant ? 0 : 600 });
  }
}
map.on('dragstart', () => setFollow(false));
['zoomstart', 'rotatestart', 'pitchstart'].forEach((ev) => map.on(ev, (e) => { if (e.originalEvent && state.navigating) setFollow(false); }));
// Aanraken tijdens navigeren: meteen stoppen met volgen, anders breekt het meebewegen je vinger af.
// Alleen getikt (niet bewogen)? Dan gewoon verder volgen.
const touchLook = { active: false, moved: false, x: 0, y: 0 };
function lookStart(x, y) {
  if (!state.navigating || !state.follow) return;
  Object.assign(touchLook, { active: true, moved: false, x, y });
  state.follow = false; // stil pauzeren; knop pas tonen als je echt beweegt
}
function lookMove(x, y, multi) {
  if (!touchLook.active || touchLook.moved) return;
  if (multi || Math.hypot(x - touchLook.x, y - touchLook.y) > 8) { touchLook.moved = true; state.follow = true; setFollow(false); }
}
function lookEnd() {
  if (!touchLook.active) return;
  touchLook.active = false;
  if (!touchLook.moved && state.navigating) state.follow = true;
}
const cont = map.getCanvasContainer();
cont.addEventListener('touchstart', (e) => lookStart(e.touches[0].clientX, e.touches[0].clientY), { passive: true, capture: true });
cont.addEventListener('touchmove', (e) => lookMove(e.touches[0].clientX, e.touches[0].clientY, e.touches.length > 1), { passive: true, capture: true });
cont.addEventListener('touchend', lookEnd, { capture: true });
cont.addEventListener('touchcancel', lookEnd, { capture: true });
cont.addEventListener('mousedown', (e) => lookStart(e.clientX, e.clientY), { capture: true });
addEventListener('mousemove', (e) => { if (e.buttons) lookMove(e.clientX, e.clientY, false); });
addEventListener('mouseup', lookEnd);
cont.addEventListener('wheel', () => { if (state.navigating && state.follow) setFollow(false); }, { passive: true, capture: true });
let lookTimer = null, lookAt = 0;
map.on('move', (e) => { if (e.originalEvent) lookAt = Date.now(); });
function lookAround() {
  // Tijdens navigeren: knop tonen en na 25 s zonder aanraken vanzelf terug (niet in het overzicht).
  clearInterval(lookTimer);
  lookAt = Date.now();
  lookTimer = setInterval(() => {
    if (!state.navigating || state.follow) { clearInterval(lookTimer); return; }
    if (!state.overview && Date.now() - lookAt > 25000) resumeNav();
  }, 1000);
}
function resumeNav() {
  closeOverview(false);
  setFollow(true);
  anim.zoomFast = true;
}

/* ---------- Vloeiende beweging tijdens navigeren ----------
   GPS geeft ongeveer 1 positie per seconde. Tussen twee posities schuift de pijl elk beeldje
   verder (60 per seconde), langs de route en met de snelheid vooruitgerekend, zodat hij niet
   achterloopt. Kaart en pijl bewegen in hetzelfde ritme; draaien en zoomen gaan geleidelijk. */
const anim = { running: false, v: 0, dispA: null, dispV: 0, refA: 0, refT: 0, vGps: 0, baseZoom: 16.5, zoomFast: false, mode: 'll', route: null, fromA: 0, toA: 0, curA: 0, from: null, to: null, cur: null,
  t0: 0, dur: 1000, lastFix: 0, bearing: null, zoom: null, targetZoom: 16.5, lastFrame: 0, lastDraw: 0 };
const navPadding = () => ({ top: Math.round(innerHeight * 0.45), bottom: 110, left: 0, right: 0 });
function pointAtAlong(rt, a) {
  const cum = rt.cum, n = cum.length;
  a = Math.max(0, Math.min(rt.total, a));
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= a) lo = mid; else hi = mid; }
  const seg = cum[hi] - cum[lo], t = seg ? (a - cum[lo]) / seg : 0;
  const p0 = rt.coords[lo], p1 = rt.coords[hi];
  return { ll: [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t], i: lo };
}
// Vooruitkijken in de bocht: richting naar een punt 30 m verder geeft een rustiger beeld.
const bearingAlong = (rt, a) => bearing(pointAtAlong(rt, a - 5).ll, pointAtAlong(rt, a + 30).ll);
function curDisplay(now) {
  const el = now - anim.t0, k = Math.min(1, el / anim.dur);
  if (anim.mode === 'route' && anim.route) return { a: anim.dispA, ll: pointAtAlong(anim.route, anim.dispA).ll };
  if (!anim.from) return null;
  return { ll: [anim.from[0] + (anim.to[0] - anim.from[0]) * k, anim.from[1] + (anim.to[1] - anim.from[1]) * k] };
}
// Nieuwe GPS-positie: het volgende stuk van de animatie bepalen.
function animFix(onRoute, along) {
  const now = performance.now();
  const p = state.pos, v = Math.max(0, p.speed ?? 0);
  anim.v = v;
  const gap = anim.lastFix ? now - anim.lastFix : 1000;
  anim.lastFix = now;
  anim.dur = Math.max(400, Math.min(1800, gap));
  const cur = curDisplay(now);
  const rt = state.route;
  if (onRoute && rt) {
    // Meetpunt doorgeven; de pijl stuurt er elk beeldje geleidelijk naartoe (zie frame).
    const fresh = anim.mode !== 'route' || anim.route !== rt || anim.dispA == null || Math.abs(anim.dispA - along) > 120;
    anim.mode = 'route'; anim.route = rt;
    anim.refA = along; anim.refT = now; anim.vGps = v;
    if (fresh) { anim.dispA = along; anim.dispV = v; }
  } else {
    const h = Number.isFinite(p.heading) ? rad(p.heading) : 0;
    const ahead = v * anim.dur / 1000;
    const to = [p.lon + Math.sin(h) * ahead / (111320 * Math.cos(rad(p.lat))), p.lat + Math.cos(h) * ahead / 111320];
    anim.mode = 'll'; anim.route = null;
    anim.from = cur?.ll || [p.lon, p.lat]; anim.to = v > 1 ? to : [p.lon, p.lat];
  }
  anim.t0 = now;
  anim.baseZoom = v > 25 ? 15.3 : v > 14 ? 16.2 : 17;
  anim.targetZoom = anim.baseZoom + (cfg.navZoom || 0);
  startAnim();
}
// Elke beeldje: rijden met een snelheid die zacht bijstuurt naar de voorspelde plek.
function stepAlong(dtMs) {
  if (anim.mode !== 'route' || !anim.route || anim.dispA == null) return;
  const dt = dtMs / 1000, now = performance.now();
  const pred = anim.refA + anim.vGps * Math.min(2, (now - anim.refT) / 1000); // waar je nu ongeveer bent
  const err = pred - anim.dispA;
  const want = Math.max(0, anim.vGps + err / 1.2); // achter? iets sneller. voor? iets langzamer
  anim.dispV += (want - anim.dispV) * Math.min(1, dt / 0.5); // snelheid verandert nooit in één keer
  anim.dispA = Math.min(anim.route.total, anim.dispA + anim.dispV * dt);
}
function startAnim() {
  if (anim.running || !state.navigating) return;
  anim.running = true; anim.lastFrame = 0;
  requestAnimationFrame(frame);
}
function frame(ts) {
  if (!state.navigating || document.visibilityState === 'hidden') { anim.running = false; return; }
  requestAnimationFrame(frame);
  // Niet elk beeldje tekenen: 30 per seconde is vloeiend genoeg, in de zuinige modus 12.
  if (anim.lastFrame && ts - anim.lastFrame < (cfg.saver ? 80 : 31)) return;
  const dt = anim.lastFrame ? Math.min(150, ts - anim.lastFrame) : 16; anim.lastFrame = ts;
  stepAlong(dt);
  const d = curDisplay(performance.now());
  if (!d) return;
  if (d.a != null) anim.curA = d.a;
  anim.cur = d.ll;
  const p = state.pos;
  let brg;
  if (anim.mode === 'route' && anim.route) brg = bearingAlong(anim.route, d.a);
  else brg = Number.isFinite(p?.heading) && (p.speed ?? 0) > 2 ? p.heading : (anim.bearing ?? 0);
  if (anim.bearing == null) anim.bearing = brg;
  const diff = ((brg - anim.bearing + 540) % 360) - 180;
  anim.bearing = (anim.bearing + diff * Math.min(1, dt / 450) + 360) % 360;
  if (anim.zoom == null) anim.zoom = anim.targetZoom;
  anim.zoom += (anim.targetZoom - anim.zoom) * Math.min(1, dt / (anim.zoomFast ? 250 : 1500));
  if (Math.abs(anim.targetZoom - anim.zoom) < 0.02) anim.zoomFast = false;
  meMarker.setLngLat(d.ll).setRotation(anim.bearing);
  if (state.follow) map.jumpTo({ center: d.ll, bearing: anim.bearing, zoom: anim.zoom, pitch: 60, padding: navPadding() });
  if (ts - anim.lastDraw > (cfg.saver ? 1000 : 200)) { anim.lastDraw = ts; drawRoute(); } // afgelegde stuk van de lijn bijwerken
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') startAnim(); });
function setFollow(on) {
  const was = state.follow;
  state.follow = on; $('locateBtn').classList.toggle('follow', on);
  $('resumeBtn').hidden = on || !state.navigating;
  if (!on && was && state.navigating) lookAround();
}
$('resumeBtn').addEventListener('click', () => resumeNav());
function navZoomBy(d) {
  cfg.navZoom = Math.max(-3, Math.min(2, (cfg.navZoom || 0) + d)); saveCfg();
  anim.targetZoom = anim.baseZoom + cfg.navZoom; anim.zoomFast = true;
  if (!state.follow) { setFollow(true); }
  $('zoomIn').disabled = cfg.navZoom >= 2; $('zoomOut').disabled = cfg.navZoom <= -3;
}
$('zoomIn').addEventListener('click', () => navZoomBy(0.5));
$('zoomOut').addEventListener('click', () => navZoomBy(-0.5));
$('zoomIn').disabled = (cfg.navZoom || 0) >= 2; $('zoomOut').disabled = (cfg.navZoom || 0) <= -3;

/* ---------- GPS ---------- */
function setGps(status, acc) {
  state.gps = status;
  const chip = $('gpsChip');
  chip.classList.toggle('ok', status === 'ok');
  chip.classList.toggle('bad', status === 'geweigerd' || status === 'fout');
  chip.querySelector('span').textContent =
    status === 'ok' ? (DEMO ? 'GPS gesimuleerd' : `GPS actief · ±${Math.round(acc)} m`)
      : status === 'geweigerd' ? 'Locatie geweigerd · tik voor hulp'
        : status === 'fout' ? 'Geen GPS-signaal' : 'GPS zoeken…';
}
function onPosition(p) {
  const first = !state.pos;
  state.pos = p;
  driveTick(p);
  setGps('ok', p.acc ?? 0);
  updateMe();
  if (first && !state.route) { map.jumpTo({ center: pt(p), zoom: 15 }); }
  if (first && AUTO_TO.length === 2 && AUTO_TO.every(Number.isFinite)) {
    setTimeout(() => setDest({ lat: AUTO_TO[0], lon: AUTO_TO[1], name: 'Testbestemming' }), 1500);
  }
  if (state.pendingRoute && state.dest) { state.pendingRoute = false; planRoute(); }
  if (state.navigating && state.route) track();
  camera();
}
function startGps() {
  if (DEMO) { onPosition({ lon: 5.1214, lat: 52.0907, heading: 0, speed: 0, acc: 5 }); return; }
  if (NATIVE) {
    window.__nativePos = (p) => { if (!state.demoTimer) onPosition(p); };
    window.__nativeGpsError = () => { setGps('geweigerd'); gpsHelp(); };
    native({ type: 'startGps' });
    return;
  }
  if (!('geolocation' in navigator)) { setGps('fout'); return; }
  navigator.geolocation.watchPosition((g) => {
    if (state.demoTimer) return;
    const c = g.coords;
    onPosition({ lon: c.longitude, lat: c.latitude, heading: c.heading, speed: c.speed, acc: c.accuracy });
  }, (err) => {
    setGps(err.code === 1 ? 'geweigerd' : 'fout');
    if (err.code === 1) gpsHelp();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function gpsHelp() {
  if (NATIVE) { toast('Zet locatie aan: Instellingen › TruckRoute › Locatie › "Tijdens gebruik" en "Nauwkeurige locatie".', 9000); return; }
  toast('Zet locatie aan: Instellingen › Privacy en beveiliging › Locatievoorzieningen › Safari-websites › "Tijdens gebruik" en "Nauwkeurige locatie". Herlaad daarna de app.', 9000);
}
$('gpsChip').addEventListener('click', () => {
  if (state.gps === 'ok') { setFollow(true); camera(); } else gpsHelp();
});

/* ---------- Zoeken (A en B) ---------- */
let searchTimer, searchAbort;
function bindSearch(inp, field) {
  inp.addEventListener('focus', () => { state.activeField = field; if (inp.value.trim().length < 3) showQuickList(); });
  inp.addEventListener('input', () => {
    state.activeField = field;
    clearTimeout(searchTimer);
    const q = inp.value.trim();
    if (field === 'from' && !q) { setFrom(null); }
    if (q.length < 3) { showQuickList(); return; }
    searchTimer = setTimeout(() => search(q), 350);
  });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const q = inp.value.trim(); if (q) search(q); } });
}
bindSearch($('fromInput'), 'from');
bindSearch($('toInput'), 'to');
// Nederlandse adressen via PDOK (BAG, overheid); bedrijfsnamen en buitenland via Photon.
const PC_RE = /^\s*(\d{4})\s*([a-zA-Z]{2})\s*(\d+)\s*([a-zA-Z]?)\s*$/;
async function pdokSearch(q, signal) {
  const m = q.match(PC_RE);
  const fl = 'weergavenaam,type,centroide_ll';
  const url = m
    ? `${API.pdok}/free?q=${encodeURIComponent(`postcode:${m[1]}${m[2].toUpperCase()} AND huisnummer:${m[3]}`)}&fq=type:adres&rows=5&fl=${fl}`
    : `${API.pdok}/free?q=${encodeURIComponent(q)}&fq=${encodeURIComponent('type:(adres OR weg OR woonplaats OR postcode)')}&rows=10&fl=${fl}`;
  const j = await (await fetch(url, { signal })).json();
  return (j.response?.docs || []).map((d) => {
    const mm = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(d.centroide_ll || '');
    if (!mm) return null;
    const [title, ...rest] = (d.weergavenaam || '').split(', ');
    const sub = rest.join(', ') + (d.type === 'weg' ? ' · straat' : d.type === 'woonplaats' ? ' · plaats' : '');
    return { lon: +mm[1], lat: +mm[2], title, sub, type: d.type, src: 'pdok' };
  }).filter(Boolean);
}
async function photonSearch(q, signal) {
  const c = state.pos ? pt(state.pos) : map.getCenter().toArray();
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 5000); // traag? niet op wachten
  signal.addEventListener('abort', () => ctrl.abort());
  let j;
  try { j = await (await fetch(`${API.geocode}?q=${encodeURIComponent(q)}&limit=6&lat=${c[1]}&lon=${c[0]}`, { signal: ctrl.signal })).json(); }
  finally { clearTimeout(t); }
  return (j.features || []).map((f) => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], ...placeLabel(f.properties || {}), src: 'photon' }));
}
// Vlaanderen: officiële adressen (CRAB/Adressenregister), snel en exact.
async function vlaanderenSearch(q, signal) {
  const j = await (await fetch(`${API.vlaanderen}?q=${encodeURIComponent(q)}&c=6`, { signal })).json();
  return (j.LocationResult || []).map((r) => {
    const loc = r.Location || {};
    if (!Number.isFinite(loc.Lat_WGS84)) return null;
    const [title, ...rest] = (r.FormattedAddress || '').split(', ');
    return { lon: loc.Lon_WGS84, lat: loc.Lat_WGS84, title, sub: `${rest.join(', ')}, België`, src: 'vlaanderen' };
  }).filter(Boolean);
}
// Nominatim (OpenStreetMap): reserve voor Brussel, Wallonië, Duitsland enz. Hooguit 1 vraag per seconde.
let nominatimLast = 0;
async function nominatimSearch(q, signal) {
  const wait = 1100 - (Date.now() - nominatimLast);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (signal.aborted) throw new DOMException('afgebroken', 'AbortError');
  nominatimLast = Date.now();
  const url = `${API.nominatim}?q=${encodeURIComponent(q)}&format=jsonv2&limit=6&addressdetails=1&accept-language=nl&countrycodes=nl,be,de,lu,fr`;
  const j = await (await fetch(url, { signal })).json();
  return (j || []).map((r) => {
    const a = r.address || {};
    const street = [a.road, a.house_number].filter(Boolean).join(' ');
    const place = a.city || a.town || a.village || a.municipality || '';
    const title = street || r.name || place || (r.display_name || '').split(',')[0];
    const sub = [r.name && street && r.name !== a.road ? r.name : '', [a.postcode, place].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ');
    return { lon: +r.lon, lat: +r.lat, title, sub, src: 'nominatim' };
  });
}
// Lijkt de zoekvraag op een adres buiten Nederland? (Belgische postcode of plaatsnaam, land genoemd)
const BE_HINT = /\b(belgi[eë]|belgique|belgium|brussel|bruxelles|antwerpen|gent|li[eè]ge|luik|namur|namen|charleroi|mons|bergen|hasselt|genk|leuven|brugge|kortrijk|lommel|mechelen|aalst|wallonie|walloni[eë])\b/i;
const looksForeign = (q) => BE_HINT.test(q) || /\b\d{4}\b(?!\s?[a-zA-Z]{2}\b)/.test(q) || /\b(deutschland|duitsland|germany|france|frankrijk|luxemb)/i.test(q);

// "Straat 13", "Straat 13a", "Straat 13, Plaats", "Straat 13 3920 Plaats"
const ADDR_RE = /^\s*(.+?)\s+(\d+)\s*([a-zA-Z]{0,2})(?:[\s,]+(?:(\d{4})(?:\s?[A-Za-z]{2})?\s+)?([^\d].*))?$/;
const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
function rankResults(q, pd, ph) {
  const ref = state.pos ? pt(state.pos) : map.getCenter().toArray();
  const m = q.match(ADDR_RE);
  const want = m && !PC_RE.test(q) ? { street: norm(m[1]), nr: m[2], letter: (m[3] || '').toLowerCase() } : null;
  const isExact = (it) => {
    if (!want) return false;
    const t = norm(it.title), key = want.street + want.nr + want.letter;
    if (t.startsWith(key) && !/\d/.test(t.charAt(key.length))) return true;
    // Tweetalige of langere straatnamen ("Rue de la Loi - Wetstraat 16"): straat ergens in de naam + los huisnummer.
    return t.includes(want.street) && new RegExp(`(^|[^0-9])${want.nr}${want.letter}([^0-9a-z]|$)`, 'i').test(it.title.toLowerCase());
  };
  // Woorden uit de zoekvraag (bijv. de plaats "Lommel") die in het resultaat terugkomen, tellen zwaar mee.
  const words = (q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]{3,}/g) || []).filter((w) => !['straat', 'weg', 'laan', 'rue', 'de', 'la', 'van', 'het'].includes(w));
  const hits = (it) => { const t = norm(`${it.title} ${it.sub}`); return words.filter((w) => t.includes(w)).length; };
  const withD = (arr) => arr.map((it, i) => ({ ...it, i, d: dist(ref, [it.lon, it.lat]), h: hits(it) }));
  // Meeste woorden gevonden eerst, dan in de buurt (binnen 100 km), dan de volgorde van de zoekdienst.
  const near = (a, b) => (b.h - a.h) || ((a.d > 100000) - (b.d > 100000)) || (a.i - b.i);
  const P = withD(pd).sort(near), H = withD(ph).filter((x) => !pd.some((y) => dist([x.lon, x.lat], [y.lon, y.lat]) < 80)).sort(near);
  const exact = [...P, ...H].filter(isExact).sort((a, b) => (b.h - a.h) || (a.d - b.d));
  let notice = null;
  if (want && !exact.length) {
    const street = m[1].trim();
    // Bijna dezelfde straatnaam met precies dit huisnummer (tikfout of andere spelling)? Dan als suggestie bovenaan.
    const similar = [...P, ...H].filter((it) => {
      const t = norm(it.title), mm = t.match(/^(.*?)(\d+)([a-z]{0,2})$/);
      return mm && mm[2] === want.nr && editDistance(mm[1], want.street) <= 2;
    }).sort((a, b) => (b.h - a.h) || (a.d - b.d)).slice(0, 2).map((it) => ({ ...it, sub: `${it.sub} · bedoelde je dit?` }));
    if (similar.length) {
      const rest = [...P, ...H].filter((it) => !similar.some((x) => x.i === it.i && x.src === it.src));
      return { items: [...similar, ...rest].slice(0, 9), notice: `${street} ${m[2]}${m[3] || ''} niet gevonden. Bedoelde je een van deze?` };
    }
    notice = `Huisnummer ${m[2]}${m[3] || ''} niet gevonden aan de ${street}. Kies de straat hieronder en zet de pin zo nodig zelf goed (ster › Pin verplaatsen).`;
    // De straat zelf (dichtstbij eerst) bovenaan zetten.
    const streets = P.filter((it) => it.type === 'weg' && norm(it.title) === want.street).sort((a, b) => a.d - b.d);
    const rest = [...P, ...H].filter((it) => !streets.includes(it));
    return { items: [...streets, ...rest].slice(0, 9), notice };
  }
  const rest = [...P, ...H].filter((it) => !exact.includes(it)).sort(near);
  return { items: [...exact, ...rest].slice(0, 9), notice };
}
async function search(q) {
  searchAbort?.abort();
  searchAbort = new AbortController();
  const signal = searchAbort.signal;
  renderSearching();
  // Officiële adressen (Nederland via PDOK, Vlaanderen) + Photon; Nominatim als reserve.
  const src = { pdok: [], vl: [], ph: [], nom: [] };
  let pending = 3, failed = 0, nomStarted = false;
  const show = () => {
    if (signal.aborted) return;
    const { items, notice } = rankResults(q, [...src.pdok, ...src.vl], [...src.ph, ...src.nom]);
    if (!items.length && pending > 0) return; // nog wachten op de andere diensten
    renderResults(items, notice, pending > 0);
  };
  const run = (name, fn) => { pending++; return fn(q, signal).then((r) => { src[name] = r; }).catch(() => { failed++; }).finally(() => { pending--; show(); }); };
  pending = 0;
  const jobs = [run('pdok', pdokSearch), run('vl', vlaanderenSearch), run('ph', photonSearch)];
  // Buitenlands adres? Dan meteen ook Nominatim.
  if (looksForeign(q)) { nomStarted = true; jobs.push(run('nom', nominatimSearch)); }
  await Promise.allSettled(jobs);
  if (signal.aborted) return;
  // Niets bruikbaars (geen exact adres en geen treffer op de plaatsnaam)? Dan alsnog Nominatim proberen.
  const m = q.match(ADDR_RE);
  const all = [...src.pdok, ...src.vl, ...src.ph];
  const good = all.some((it) => !m || norm(it.title).startsWith(norm(m[1]) + m[2]));
  if (!nomStarted && (!good || !all.length) && q.trim().length >= 6) {
    // Pas vragen als je even niet typt (de gratis dienst wil niet bij elke letter een vraag).
    await new Promise((r) => setTimeout(r, 700));
    if (!signal.aborted) await run('nom', nominatimSearch);
  }
  if (!signal.aborted && failed >= 3 && !src.pdok.length && !src.vl.length && !src.ph.length && !src.nom.length) toast('Zoeken lukt niet. Controleer je internetverbinding.');
}
function renderSearching() {
  const ul = $('results');
  ul.replaceChildren();
  const li = document.createElement('li'); li.className = 'head'; li.textContent = 'Zoeken…';
  ul.append(li); ul.hidden = false;
}
function placeLabel(pr) {
  const street = [pr.street, pr.housenumber].filter(Boolean).join(' ');
  const title = pr.name || street || pr.city || 'Onbekende plek';
  const sub = [pr.name && street ? street : '', [pr.postcode, pr.city].filter(Boolean).join(' '), pr.country].filter(Boolean).join(', ');
  return { title, sub };
}
function renderResults(items, notice = null, more = false) {
  const ul = $('results');
  ul.replaceChildren();
  if (notice) { const li = document.createElement('li'); li.className = 'notice'; li.textContent = notice; ul.append(li); }
  if (!items.length) {
    const li = document.createElement('li'); li.textContent = 'Niets gevonden. Probeer een plaatsnaam, adres of postcode met huisnummer.'; ul.append(li);
  }
  for (const it of items) {
    const { title, sub } = it;
    const li = document.createElement('li');
    li.tabIndex = 0;
    const b = document.createElement('b'); b.textContent = title;
    const s = document.createElement('small'); s.textContent = sub;
    li.append(b, s);
    const choose = () => choosePlace({ lon: it.lon, lat: it.lat, name: sub ? `${title}, ${sub}` : title }, title);
    li.addEventListener('click', choose);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') choose(); });
    ul.append(li);
  }
  if (more) { const li = document.createElement('li'); li.className = 'head'; li.textContent = 'Meer resultaten zoeken…'; ul.append(li); }
  ul.hidden = false;
}
function choosePlace(place, title = shortName(place.name)) {
  $('results').hidden = true;
  document.activeElement?.blur?.();
  if (state.activeField === 'from') { $('fromInput').value = title; setFrom(place); }
  else if (state.activeField.startsWith('stop')) { setStop(Number(state.activeField.slice(4)), place); }
  else { $('toInput').value = title; setDest(place); }
}

/* ---------- Favorieten en recente bestemmingen ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* geen opslag */ } },
};
let favs = store.get('truckroute.favs', []);
let recents = store.get('truckroute.recent', []);
const samePlace = (a, b) => a && b && dist(pt(a), pt(b)) < 60;
const findFav = (p) => favs.find((f) => samePlace(f, p));
function addRecent(p) {
  if (!p || p.name === 'Mijn locatie') return;
  recents = [{ lon: p.lon, lat: p.lat, name: p.name }, ...recents.filter((r) => !samePlace(r, p))].slice(0, 8);
  store.set('truckroute.recent', recents);
}
const STAR_SVG = '<svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="currentColor"/></svg>';
const CLOCK_SVG = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function quickItem(place, kind, onDelete) {
  const li = document.createElement('li'); li.className = 'quick'; li.tabIndex = 0;
  const ic = document.createElement('span'); ic.className = `qi${kind === 'fav' ? ' star' : ''}`; ic.innerHTML = kind === 'fav' ? STAR_SVG : CLOCK_SVG;
  const t = document.createElement('span'); t.className = 'qt';
  const b = document.createElement('b'); b.textContent = kind === 'fav' ? place.label : shortName(place.name);
  const sm = document.createElement('small'); sm.textContent = place.name;
  t.append(b, sm);
  li.append(ic, t);
  if (onDelete) {
    const del = document.createElement('button'); del.type = 'button'; del.className = 'mini del';
    del.setAttribute('aria-label', `${b.textContent} verwijderen`);
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    del.addEventListener('click', (e) => { e.stopPropagation(); onDelete(); });
    li.append(del);
  }
  const go = () => choosePlace({ lon: place.lon, lat: place.lat, name: place.name }, kind === 'fav' ? place.label : shortName(place.name));
  li.addEventListener('click', go);
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return li;
}
function showQuickList() {
  const ul = $('results');
  ul.replaceChildren();
  const rec = recents.filter((r) => !findFav(r)).slice(0, 5);
  if (!favs.length && !rec.length) { ul.hidden = true; return; }
  const head = (txt) => { const li = document.createElement('li'); li.className = 'head'; li.textContent = txt; ul.append(li); };
  if (favs.length) {
    head('Favorieten');
    favs.forEach((f) => {
      const li = quickItem(f, 'fav', () => { favs = favs.filter((x) => x !== f); store.set('truckroute.favs', favs); renderFavBtn(); showQuickList(); });
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'mini edit';
      ed.setAttribute('aria-label', `${f.label} bewerken`);
      ed.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
      ed.addEventListener('click', (e) => { e.stopPropagation(); $('results').hidden = true; openFavDialog(f, f); });
      li.insertBefore(ed, li.lastChild);
      ul.append(li);
    });
  }
  if (rec.length) {
    head('Recent');
    rec.forEach((r) => ul.append(quickItem(r, 'recent', () => { recents = recents.filter((x) => x !== r); store.set('truckroute.recent', recents); showQuickList(); })));
  }
  ul.hidden = false;
}
map.on('click', () => { $('results').hidden = true; document.activeElement?.blur?.(); setPanel(false); });
function renderFavBtn() {
  const on = !!(state.dest && findFav(state.dest));
  $('favBtn').setAttribute('aria-pressed', String(on));
  $('favBtn').setAttribute('aria-label', on ? 'Verwijderen uit favorieten' : 'Bewaar als favoriet');
}
// favDraft: wat in het venster staat; favEditing: de bestaande favoriet die je bewerkt (of null).
let favDraft = null, favEditing = null;
function openFavDialog(place, existing = null, draft = null) {
  favEditing = existing;
  favDraft = draft || { label: existing?.label || shortName(place.name), note: existing?.note || '', name: place.name, lon: place.lon, lat: place.lat, oLon: place.lon, oLat: place.lat };
  $('favTitle').textContent = existing ? 'Favoriet bewerken' : 'Bewaar als favoriet';
  $('favName').value = favDraft.label;
  $('favNote').value = favDraft.note;
  $('favAddr').textContent = favDraft.name + (existing && dist(pt(existing), pt(favDraft)) > 5 ? ' · pin verplaatst' : '');
  $('favDelete').hidden = !existing;
  $('favDlg').showModal();
  if (!draft) setTimeout(() => $('favName').select(), 50);
}
function readFavForm() { favDraft.label = $('favName').value.trim() || shortName(favDraft.name); favDraft.note = $('favNote').value.trim(); }
$('favDlg').addEventListener('close', () => {
  const v = $('favDlg').returnValue;
  if (v === 'pin' || v !== 'ok' || !favDraft) return;
  readFavForm();
  const fav = { label: favDraft.label, note: favDraft.note, name: favDraft.name, lon: favDraft.lon, lat: favDraft.lat };
  const old = favEditing || favs.find((f) => samePlace(f, favDraft));
  favs = [fav, ...favs.filter((f) => f !== old)];
  store.set('truckroute.favs', favs);
  // Was dit de huidige bestemming en is de pin verplaatst? Dan de route opnieuw berekenen.
  const orig = old ? pt(old) : [favDraft.oLon, favDraft.oLat];
  if (state.dest && dist(pt(state.dest), orig) < 60 && dist(orig, pt(fav)) > 5) {
    state.dest = { lon: fav.lon, lat: fav.lat, name: fav.name };
    destMarker.setLngLat(pt(state.dest));
    if (!state.navigating) planRoute(); else { state.lastReroute = 0; reroute('poi'); }
  }
  renderFavBtn(); renderDestNote();
  toast(`Bewaard als favoriet: ${fav.label}`);
});
$('favDelete').addEventListener('click', () => {
  if (!favEditing) return;
  favs = favs.filter((f) => f !== favEditing);
  store.set('truckroute.favs', favs);
  toast(`Verwijderd uit favorieten: ${favEditing.label}`);
  favDraft = null; favEditing = null;
  $('favDlg').close('cancel');
  renderFavBtn(); renderDestNote();
});
$('favBtn').addEventListener('click', () => {
  if (!state.dest) return;
  const f = findFav(state.dest);
  openFavDialog(f || state.dest, f || null);
});

/* Pin verplaatsen naar de inrit of silo */
let pinMarker = null, pinSatWas = false;
$('favMovePin').addEventListener('click', () => {
  readFavForm();
  $('favDlg').close('pin');
  pinSatWas = !!cfg.satellite;
  if (!cfg.satellite) setSatellite(true);
  document.body.classList.add('pin-mode');
  $('pinBar').hidden = false;
  const el = document.createElement('div'); el.className = 'pin-drag';
  pinMarker = new maplibregl.Marker({ color: '#e5412f', draggable: true }).setLngLat(pt(favDraft)).addTo(map);
  setFollow(false);
  map.flyTo({ center: pt(favDraft), zoom: 18.5, pitch: 0, bearing: 0, duration: 900 });
});
function endPinMode(apply) {
  if (apply && pinMarker) { const ll = pinMarker.getLngLat(); favDraft.lon = ll.lng; favDraft.lat = ll.lat; }
  pinMarker?.remove(); pinMarker = null;
  document.body.classList.remove('pin-mode');
  $('pinBar').hidden = true;
  if (!pinSatWas) setSatellite(false);
  openFavDialog(favDraft, favEditing, favDraft);
}
$('pinDone').addEventListener('click', () => endPinMode(true));
$('pinCancel').addEventListener('click', () => endPinMode(false));

/* Notitie van de bestemming tonen */
function renderDestNote() {
  const f = state.dest && findFav(state.dest);
  const box = $('destNote');
  box.hidden = !f?.note;
  if (f?.note) box.textContent = `Notitie: ${f.note}`;
}

function setFrom(place) {
  state.from = place;
  $('fromMeBtn').hidden = !place;
  if (place) fromMarker.setLngLat(pt(place)).addTo(map); else { fromMarker.remove(); $('fromInput').value = ''; }
  if (state.dest) planRoute();
}
$('fromMeBtn').addEventListener('click', () => setFrom(null));

/* ---------- Tussenstops ---------- */
const MAX_STOPS = 5;
let stopMarkers = [];
const shortName = (n) => (n || '').split(',')[0];
function renderStops() {
  const box = $('stopRows');
  box.replaceChildren();
  const rows = state.addingStop ? [...state.stops, null] : state.stops;
  rows.forEach((st, i) => {
    const row = document.createElement('div'); row.className = 'ab-row';
    const pin = document.createElement('span'); pin.className = 'pin stop'; pin.textContent = i + 1;
    const inp = document.createElement('input');
    inp.type = 'search'; inp.autocomplete = 'off'; inp.enterKeyHint = 'search'; inp.id = `stopInput${i}`;
    inp.placeholder = 'Tussenstop zoeken…'; inp.setAttribute('aria-label', `Tussenstop ${i + 1}`);
    inp.value = st ? shortName(st.name) : '';
    bindSearch(inp, `stop${i}`);
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'mini del'; del.setAttribute('aria-label', `Tussenstop ${i + 1} verwijderen`);
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    del.addEventListener('click', () => removeStop(i));
    row.append(pin, inp, del);
    if (st && state.stops.length > 1) {
      const grip = document.createElement('span');
      grip.className = 'grip'; grip.setAttribute('role', 'button'); grip.tabIndex = 0;
      grip.setAttribute('aria-label', `Tussenstop ${i + 1} verslepen (pijltjestoetsen verplaatsen)`);
      grip.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 8h14M5 12h14M5 16h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
      grip.addEventListener('pointerdown', (e) => startStopDrag(e, i, row));
      grip.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); moveStop(i, i - 1); $('stopRows').querySelectorAll('.grip')[i - 1]?.focus(); }
        if (e.key === 'ArrowDown' && i < state.stops.length - 1) { e.preventDefault(); moveStop(i, i + 1); $('stopRows').querySelectorAll('.grip')[i + 1]?.focus(); }
      });
      row.append(grip);
    }
    // Lege nieuwe regel die je niet invult, verdwijnt vanzelf.
    if (!st) inp.addEventListener('blur', () => setTimeout(() => {
      if (state.addingStop && !inp.value.trim() && document.activeElement !== inp) { state.addingStop = false; renderStops(); }
    }, 400));
    box.append(row);
  });
  $('addStopBtn').hidden = !state.dest || state.addingStop || state.stops.length >= MAX_STOPS || state.navigating;
  $('optBtn').hidden = state.stops.length < 2 || state.navigating;
  stopMarkers.forEach((m) => m.remove());
  stopMarkers = state.stops.map((st, i) => {
    const el = document.createElement('div'); el.className = 'stopmark'; el.textContent = i + 1;
    return new maplibregl.Marker({ element: el }).setLngLat(pt(st)).addTo(map);
  });
  setTimeout(syncSheetHeight, 0);
}
/* Tussenstops verslepen met de greep */
function moveStop(from, to) {
  if (from === to) return;
  const [st] = state.stops.splice(from, 1);
  state.stops.splice(to, 0, st);
  renderStops();
  if (state.dest) planRoute();
}
function startStopDrag(e, from, row) {
  e.preventDefault();
  const rows = [...$('stopRows').children].slice(0, state.stops.length);
  const h = row.getBoundingClientRect().height;
  const y0 = e.clientY;
  let to = from;
  row.classList.add('dragging');
  const grip = e.currentTarget;
  try { grip.setPointerCapture(e.pointerId); } catch { /* niet ondersteund */ }
  const move = (ev) => {
    const dy = ev.clientY - y0;
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
    row.style.transform = `translateY(${dy}px)`;
    rows.forEach((r, k) => {
      if (r === row) return;
      let shift = 0;
      if (from < to && k > from && k <= to) shift = -h;
      if (from > to && k < from && k >= to) shift = h;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const up = () => {
    grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
    rows.forEach((r) => { r.style.transform = ''; });
    row.classList.remove('dragging');
    if (to !== from) { navigator.vibrate?.(15); moveStop(from, to); }
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', up);
}
function setStop(i, place) {
  if (i >= state.stops.length) state.stops.push(place); else state.stops[i] = place;
  state.addingStop = false;
  renderStops();
  if (state.dest) planRoute();
}
function removeStop(i) {
  if (i >= state.stops.length) state.addingStop = false; else state.stops.splice(i, 1);
  renderStops();
  if (state.dest) planRoute();
}
function addStopPlace(place) {
  if (state.stops.length >= MAX_STOPS) { toast(`Je kunt maximaal ${MAX_STOPS} tussenstops toevoegen.`); return false; }
  state.stops.push(place); renderStops();
  toast(`Tussenstop ${state.stops.length} toegevoegd: ${shortName(place.name)}`);
  return true;
}
/* ---------- Snelste volgorde van de tussenstops ---------- */
// Reistijden tussen alle punten via de routeservice; zonder internet een schatting in rechte lijn.
async function travelMatrix(points) {
  const locs = points.map((p) => ({ lat: p[1], lon: p[0] }));
  const body = { sources: locs, targets: locs, costing: 'truck',
    costing_options: { truck: { height: cfg.h, width: cfg.w, length: cfg.l, weight: effWt(), axle_load: effAx(),
      top_speed: Math.round(cfg.maxSpeed || 90), axle_count: Math.round(cfg.axles || 5),
      hazmat: !!cfg.hz, use_tolls: cfg.toll ? 0 : 0.5, use_ferry: cfg.ferry ? 0 : 0.5 } } };
  const r = await fetch(`${API.valhalla.replace(/\/route$/, '')}/sources_to_targets?json=${encodeURIComponent(JSON.stringify(body))}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const n = points.length, M = Array.from({ length: n }, () => new Array(n).fill(Infinity));
  const cells = (j.sources_to_targets || []).flat();
  cells.forEach((c, k) => {
    const i = c.from_index ?? Math.floor(k / n), t = c.to_index ?? k % n;
    if (c.time != null && i < n && t < n) M[i][t] = c.time;
  });
  if (!cells.length) throw new Error('leeg');
  return M;
}
function permutations(arr) {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => permutations([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}
async function optimizeStops() {
  if (state.stops.length < 2 || (!state.from && !state.pos)) return;
  $('optBtn').disabled = true;
  const pts = planPoints(); // A, stops..., B
  const last = pts.length - 1;
  let M, estimate = false;
  try { M = await travelMatrix(pts); }
  catch { M = pts.map((a) => pts.map((b) => dist(a, b) / 15)); estimate = true; } // ~54 km/u gemiddeld
  const cost = (order) => { let c = 0, prev = 0; for (const i of order) { c += M[prev][i]; prev = i; } return c + M[prev][last]; };
  const current = state.stops.map((_, i) => i + 1);
  let best = current, bestCost = cost(current);
  for (const p of permutations(current)) { const c = cost(p); if (c < bestCost - 1) { best = p; bestCost = c; } }
  $('optBtn').disabled = false;
  const saved = cost(current) - bestCost;
  if (best === current || saved < 60) { toast('De huidige volgorde is al de snelste.'); return; }
  state.stops = best.map((i) => state.stops[i - 1]);
  renderStops();
  toast(`Volgorde aangepast: ongeveer ${fmtMin(saved)} sneller${estimate ? ' (schatting zonder internet)' : ''}.`, 5000);
  planRoute();
}
$('optBtn').addEventListener('click', optimizeStops);

$('addStopBtn').addEventListener('click', () => {
  state.addingStop = true; renderStops();
  const inp = $(`stopInput${state.stops.length}`); inp?.focus();
});
$('swapBtn').addEventListener('click', () => {
  if (!state.dest) { toast('Kies eerst een bestemming.'); return; }
  const oldFrom = state.from || (state.pos ? { lon: state.pos.lon, lat: state.pos.lat, name: 'Mijn locatie' } : null);
  if (!oldFrom) { toast('Nog geen GPS-positie om om te draaien.'); return; }
  const oldDest = state.dest;
  state.dest = oldFrom;
  state.from = oldDest;
  $('fromInput').value = oldDest.name.split(',')[0];
  $('toInput').value = state.dest.name.split(',')[0];
  $('fromMeBtn').hidden = false;
  fromMarker.setLngLat(pt(state.from)).addTo(map);
  state.stops.reverse(); renderStops();
  setDest(state.dest);
});

// Lang drukken op de kaart = bestemming kiezen
let pressTimer = null, pressStart = null;
const cc = map.getCanvasContainer();
cc.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1 || state.navigating) return;
  const t = e.touches[0]; pressStart = [t.clientX, t.clientY];
  pressTimer = setTimeout(() => {
    const rect = map.getCanvas().getBoundingClientRect();
    const ll = map.unproject([pressStart[0] - rect.left, pressStart[1] - rect.top]);
    pickPoint(ll.lng, ll.lat);
  }, 650);
}, { passive: true });
cc.addEventListener('touchmove', (e) => {
  if (!pressTimer) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - pressStart[0], t.clientY - pressStart[1]) > 10) { clearTimeout(pressTimer); pressTimer = null; }
}, { passive: true });
['touchend', 'touchcancel'].forEach((ev) => cc.addEventListener(ev, () => { clearTimeout(pressTimer); pressTimer = null; }));
map.on('contextmenu', (e) => { if (!state.navigating) pickPoint(e.lngLat.lng, e.lngLat.lat); });
async function pickPoint(lon, lat) {
  navigator.vibrate?.(20);
  const dest = { lon, lat, name: 'Gekozen punt op de kaart' };
  $('toInput').value = dest.name;
  setDest(dest);
  try {
    let name = null;
    try {
      const d = (await (await fetch(`${API.pdok}/reverse?lat=${lat}&lon=${lon}&rows=1&type=adres`)).json()).response?.docs?.[0];
      if (d && (d.afstand ?? 0) < 150) name = d.weergavenaam;
    } catch { /* buiten Nederland of geen verbinding */ }
    if (!name) {
      try {
        const f = (await (await fetch(`${API.reverse}?lon=${lon}&lat=${lat}`, { signal: AbortSignal.timeout?.(4000) })).json()).features?.[0];
        if (f) { const { title, sub } = placeLabel(f.properties || {}); name = sub ? `${title}, ${sub}` : title; }
      } catch { /* Photon traag of onbereikbaar */ }
    }
    if (!name) {
      // Reserve: Nominatim (OpenStreetMap), ook voor België en Duitsland.
      const r = await (await fetch(`${API.nominatim.replace('/search', '/reverse')}?lat=${lat}&lon=${lon}&format=jsonv2&accept-language=nl&zoom=18`)).json();
      const a2 = r?.address || {};
      const street = [a2.road, a2.house_number].filter(Boolean).join(' ');
      const place = a2.city || a2.town || a2.village || '';
      if (street || place) name = [street, [a2.postcode, place].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    }
    if (name && state.dest === dest) {
      dest.name = name;
      $('destName').textContent = name; $('toInput').value = shortName(name);
    }
  } catch { /* naam is optioneel */ }
}

/* ---------- Routes ophalen ---------- */
// Eén route (tijdens navigeren) of de beste route plus alternatieven (bij plannen).
async function fetchRoute(points, heading) { return (await fetchRoutes(points, heading, false))[0]; }
async function fetchRoutes(points, heading, alternatives = true) {
  const alts = alternatives && points.length === 2 ? 2 : 0;
  if (hasLive()) {
    try { return await ttRoute(points, heading, alts); }
    catch (err) {
      if (err.auth) toast('Je TomTom-sleutel werkt niet (meer). Route zonder live verkeer.', 5000);
      else if (err.code !== 'NOROUTE') toast('Live verkeer is even niet bereikbaar. Route zonder verkeersinfo.', 4000);
      else throw err;
    }
  }
  return vhRoute(points, heading, alts);
}

// TomTom: vrachtwagenroute met live verkeer
const TT_KIND = {
  DEPART: 'depart', ARRIVE: 'arrive', ARRIVE_LEFT: 'arrive', ARRIVE_RIGHT: 'arrive',
  WAYPOINT_LEFT: 'waypoint', WAYPOINT_RIGHT: 'waypoint', WAYPOINT_REACHED: 'waypoint',
  STRAIGHT: 'straight', FOLLOW: 'straight', SWITCH_PARALLEL_ROAD: 'straight', SWITCH_MAIN_ROAD: 'straight',
  KEEP_RIGHT: 'slight-right', BEAR_RIGHT: 'slight-right', TURN_RIGHT: 'right', SHARP_RIGHT: 'sharp-right',
  KEEP_LEFT: 'slight-left', BEAR_LEFT: 'slight-left', TURN_LEFT: 'left', SHARP_LEFT: 'sharp-left',
  MAKE_UTURN: 'uturn', TRY_MAKE_UTURN: 'uturn',
  ENTER_MOTORWAY: 'merge', ENTER_FREEWAY: 'merge', ENTER_HIGHWAY: 'merge', ENTRANCE_RAMP: 'merge',
  TAKE_EXIT: 'exit-right', MOTORWAY_EXIT_RIGHT: 'exit-right', MOTORWAY_EXIT_LEFT: 'exit-left',
  ROUNDABOUT_CROSS: 'roundabout', ROUNDABOUT_RIGHT: 'roundabout', ROUNDABOUT_LEFT: 'roundabout', ROUNDABOUT_BACK: 'roundabout',
  TAKE_FERRY: 'ferry',
};
function ttParams(sections, extras = true) {
  const q = new URLSearchParams({
    key: cfg.ttKey, travelMode: 'truck', vehicleCommercial: 'true',
    vehicleHeight: cfg.h, vehicleWidth: cfg.w, vehicleLength: cfg.l,
    vehicleWeight: Math.round(effWt() * 1000), vehicleAxleWeight: Math.round(effAx() * 1000),
    traffic: 'true', instructionsType: 'text', language: 'nl-NL', routeRepresentation: 'polyline', computeTravelTimeFor: 'all',
  });
  sections.forEach((s) => q.append('sectionType', s));
  if (cfg.maxSpeed) q.set('vehicleMaxSpeed', Math.round(cfg.maxSpeed));
  if (cfg.axles) q.set('vehicleNumberOfAxles', Math.round(cfg.axles));
  if (cfg.hz) q.append('vehicleLoadType', 'otherHazmatGeneral');
  if (cfg.hz && cfg.adrTunnel) q.set('vehicleAdrTunnelRestrictionCode', cfg.adrTunnel);
  if (extras && (cfg.emission === 'euro5' || cfg.emission === 'old')) q.append('avoid', 'lowEmissionZones');
  if (cfg.toll) q.append('avoid', 'tollRoads');
  if (cfg.ferry) q.append('avoid', 'ferries');
  return q;
}
async function ttRoute(points, heading, alts = 0) {
  const locs = points.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join(':');
  let r;
  const attempts = [
    [['traffic', 'lanes', 'speedLimit', 'motorway', 'tollRoad'], true],
    [['traffic', 'lanes', 'speedLimit', 'motorway', 'tollRoad'], false],
    [['traffic', 'lanes', 'speedLimit'], false],
    [['traffic'], false],
  ];
  for (const [sections, extras] of attempts) {
    const q = ttParams(sections, extras);
    if (heading != null) q.set('vehicleHeading', Math.round(heading));
    if (alts) q.set('maxAlternatives', alts);
    r = await fetch(`${API.tomtom}/routing/1/calculateRoute/${locs}/json?${q}`);
    if (r.status !== 400) break; // 400: probeer opnieuw met minder extra's
  }
  let j; try { j = await r.json(); } catch { j = {}; }
  if (r.status === 401 || r.status === 403) { const e = new Error('sleutel'); e.auth = true; throw e; }
  if (!r.ok || !j.routes?.length) {
    const e = new Error(j.error?.description || j.detailedError?.message || `HTTP ${r.status}`);
    if (r.status === 400 || r.status === 404) e.code = 'NOROUTE';
    throw e;
  }
  return j.routes.map(ttParse);
}
function ttParse(route) {
  const coords = [];
  for (const leg of route.legs) for (const p of leg.points) coords.push([p.longitude, p.latitude]);
  const last = coords.length - 1;
  const steps = (route.guidance?.instructions || []).map((i) => {
    const roads = [...(i.roadNumbers || [])];
    if (i.exitNumber) roads.unshift(`Afrit ${i.exitNumber}`);
    return {
      idx: Math.min(last, Math.max(0, i.pointIndex ?? 0)), kind: TT_KIND[i.maneuver] || 'straight',
      text: i.message || '', alert: i.message || '', now: i.message || '',
      street: i.street || '', roads, cumTime: i.travelTimeInSeconds ?? 0,
      mw: roads.some((r) => /^[AE]\s?\d/.test(r)),
    };
  });
  const traffic = [], lanes = [], limits = [], mwRanges = [];
  for (const s of route.sections || []) {
    const from = s.startPointIndex ?? 0, to = s.endPointIndex ?? from;
    if (s.sectionType === 'TRAFFIC') traffic.push({ from, to, cat: s.simpleCategory || 'JAM', delay: s.delayInSeconds || 0, mag: s.magnitudeOfDelay ?? 2 });
    else if (s.sectionType === 'LANES' && Array.isArray(s.lanes)) lanes.push({ from, to, lanes: s.lanes });
    else if (s.sectionType === 'SPEED_LIMIT' && s.maxSpeedLimitInKmh) limits.push({ from, to, kmh: s.maxSpeedLimitInKmh });
    else if (s.sectionType === 'MOTORWAY' || s.sectionType === 'TOLL_ROAD') mwRanges.push({ from, to });
  }
  const sum = route.summary || {};
  return finishRoute({ coords, steps, time: sum.travelTimeInSeconds ?? 0, delay: sum.trafficDelayInSeconds ?? 0,
    traffic, lanes, limits, mwRanges, live: true, hasToll: mwRanges.length > 0 && (route.sections || []).some((x) => x.sectionType === 'TOLL_ROAD') });
}

// Valhalla: gratis vrachtwagenroute zonder verkeersinfo
const VH_KIND = { 1: 'depart', 2: 'depart', 3: 'depart', 4: 'arrive', 5: 'arrive', 6: 'arrive', 7: 'straight', 8: 'straight',
  9: 'slight-right', 10: 'right', 11: 'sharp-right', 12: 'uturn', 13: 'uturn', 14: 'sharp-left', 15: 'left', 16: 'slight-left',
  17: 'straight', 18: 'exit-right', 19: 'exit-left', 20: 'exit-right', 21: 'exit-left', 22: 'straight', 23: 'slight-right', 24: 'slight-left',
  25: 'merge', 26: 'roundabout', 27: 'roundabout', 28: 'ferry', 29: 'ferry', 37: 'merge', 38: 'merge' };
async function vhRoute(points, heading, alts = 0) {
  const locations = points.map((p) => ({ lat: p[1], lon: p[0] }));
  if (heading != null) { locations[0].heading = Math.round(heading); locations[0].heading_tolerance = 60; }
  const body = {
    locations, costing: 'truck',
    costing_options: { truck: { height: cfg.h, width: cfg.w, length: cfg.l, weight: effWt(), axle_load: effAx(),
      top_speed: Math.round(cfg.maxSpeed || 90), axle_count: Math.round(cfg.axles || 5),
      hazmat: !!cfg.hz, use_tolls: cfg.toll ? 0 : 0.5, use_ferry: cfg.ferry ? 0 : 0.5 } },
    directions_options: { language: 'nl-NL', units: 'kilometers' },
  };
  if (alts) body.alternates = alts;
  const r = await fetch(`${API.valhalla}?json=${encodeURIComponent(JSON.stringify(body))}`);
  let j; try { j = await r.json(); } catch { j = {}; }
  if (!r.ok || !j.trip) { const e = new Error(j.error || `HTTP ${r.status}`); e.code = j.error_code; throw e; }
  return [j.trip, ...(j.alternates || []).map((a) => a.trip).filter(Boolean)].map(vhParse);
}
function vhParse(trip) {
  const coords = [], steps = [];
  let t = 0;
  for (const leg of trip.legs) {
    const offset = coords.length ? coords.length - 1 : 0;
    const pts = decodePolyline(leg.shape);
    coords.push(...(coords.length ? pts.slice(1) : pts));
    for (const m of leg.maneuvers) {
      const names = m.street_names || m.begin_street_names || [];
      const roads = names.filter((n) => /^[ANE]\s?\d+/.test(n));
      const exit = m.sign?.exit_number_elements?.[0]?.text;
      if (exit) roads.unshift(`Afrit ${exit}`);
      steps.push({ idx: m.begin_shape_index + offset, kind: VH_KIND[m.type] || 'straight', text: m.instruction,
        alert: m.verbal_transition_alert_instruction || m.instruction, now: m.verbal_pre_transition_instruction || m.instruction,
        street: names.find((n) => !roads.includes(n)) || '', roads, cumTime: t,
        mw: !!(m.highway || m.toll) || roads.some((r) => /^[AE]\s?\d/.test(r)) });
      t += m.time || 0;
    }
  }
  return finishRoute({ coords, steps, time: trip.summary.time, delay: 0, traffic: [], lanes: [], limits: [],
    live: false, hasToll: trip.summary.has_toll, hasFerry: trip.summary.has_ferry });
}
function finishRoute(rt) {
  const cum = [0];
  for (let i = 1; i < rt.coords.length; i++) cum.push(cum[i - 1] + dist(rt.coords[i - 1], rt.coords[i]));
  rt.cum = cum; rt.total = cum[cum.length - 1];
  rt.steps.forEach((s) => { s.d = cum[s.idx]; s.key = `${rt.coords[s.idx][0].toFixed(4)},${rt.coords[s.idx][1].toFixed(4)},${s.kind}`; });
  rt.countryKm = measureCountries(rt);
  return rt;
}

/* ---------- Kosten: brandstof en tol ---------- */
function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function countryAt(x, y, hint) {
  if (typeof COUNTRY_SHAPES === 'undefined') return hint || '??';
  const hit = (s) => x >= s[1][0] && x <= s[1][2] && y >= s[1][1] && y <= s[1][3] && inRing(x, y, s[2]);
  if (hint) for (const s of COUNTRY_SHAPES) if (s[0] === hint && hit(s)) return hint;
  for (const s of COUNTRY_SHAPES) if (hit(s)) return s[0];
  return hint || '??'; // net naast een grove grens: houd het vorige land aan
}
// Kilometers per land, totaal en op snelwegen (tolwegen).
function measureCountries(rt) {
  const n = rt.coords.length, mw = new Uint8Array(Math.max(0, n - 1));
  if (rt.mwRanges?.length) rt.mwRanges.forEach((r) => mw.fill(1, r.from, r.to));
  else rt.steps.forEach((s, k) => { if (s.mw) mw.fill(1, s.idx, rt.steps[k + 1]?.idx ?? n - 1); });
  const res = {};
  let cc = null, lastCheck = -1e9;
  for (let i = 0; i < n - 1; i++) {
    if (rt.cum[i] - lastCheck > 1000 || cc === null) { cc = countryAt(rt.coords[i][0], rt.coords[i][1], cc); lastCheck = rt.cum[i]; }
    const len = rt.cum[i + 1] - rt.cum[i];
    const e = res[cc] || (res[cc] = { all: 0, mw: 0 });
    e.all += len; if (mw[i]) e.mw += len;
  }
  return res;
}
function routeCost(rt) {
  const km = rt.total / 1000;
  const liters = km * cfg.fuelUse * (cfg.loaded ? 1 : 0.75) / 100; // leeg rijden ongeveer een kwart zuiniger
  const fuel = liters * cfg.fuelPrice;
  const tolls = [];
  for (const [c, e] of Object.entries(rt.countryKm || {})) {
    const rate = cfg.tollRates[c] ?? 0;
    const tkm = (TOLL_ALL_ROADS[c] ? e.all : e.mw) / 1000;
    if (rate > 0 && tkm >= 1) tolls.push({ c, km: tkm, eur: tkm * rate });
  }
  tolls.sort((a, b) => b.eur - a.eur);
  const toll = tolls.reduce((s, t) => s + t.eur, 0);
  return { liters, fuel, toll, tolls, total: fuel + toll };
}
const eur = (n) => `€ ${Math.round(n).toLocaleString('nl-NL')}`;
// Wat je wilt zien (instellingen › Weergave): dieselkosten en/of tol.
function shownCost(c) { return (cfg.showFuel ? c.fuel : 0) + (cfg.showToll ? c.toll : 0); }
function renderCost() {
  const box = $('costLine'), rt = state.route;
  if (!rt || state.navigating || (!cfg.showFuel && !cfg.showToll)) { box.hidden = true; return; }
  const c = routeCost(rt);
  box.replaceChildren();
  const head = document.createElement('b'); head.textContent = `≈ ${eur(shownCost(c))}`;
  const parts = document.createElement('span');
  const bits = [];
  if (cfg.showFuel) bits.push(`Diesel ${eur(c.fuel)} (${Math.round(c.liters)} l)`);
  if (cfg.showToll) bits.push(`Tol ${c.toll ? eur(c.toll) : '€ 0'}`);
  parts.textContent = bits.join(' · ');
  box.append(head, parts);
  if (cfg.showToll) {
    const det = document.createElement('small');
    det.textContent = c.tolls.length ? c.tolls.map((t) => `${t.c} ${Math.round(t.km)} km ${eur(t.eur)}`).join(' · ') : 'Geen tolwegen voor vrachtwagens gevonden op deze route';
    box.append(det);
  }
  box.hidden = false;
}
function timeLeft(rt, along) {
  const st = rt.steps;
  let k = 0;
  while (k + 1 < st.length && st[k + 1].d <= along) k++;
  const a = st[k] || { d: 0, cumTime: 0 }, b = st[k + 1] || { d: rt.total, cumTime: rt.time };
  const f = b.d > a.d ? Math.min(1, (along - a.d) / (b.d - a.d)) : 1;
  return Math.max(0, rt.time - (a.cumTime + f * (b.cumTime - a.cumTime)));
}

/* ---------- Plannen ---------- */
function setDest(d) {
  state.dest = d;
  addRecent(d); renderFavBtn(); renderDestNote();
  $('addStopBtn').hidden = state.stops.length >= MAX_STOPS || state.navigating;
  destMarker.setLngLat(pt(d)).addTo(map);
  $('destName').textContent = d.name;
  if (!state.from && !state.pos) {
    state.pendingRoute = true;
    showSheet('plan'); clearStats();
    $('routeNote').textContent = 'Wachten op je GPS-positie…';
    return;
  }
  planRoute();
}
function planPoints() {
  const a = state.from ? pt(state.from) : pt(state.pos);
  return [a, ...state.stops.map(pt), pt(state.dest)];
}
async function planRoute() {
  if (!state.dest || (!state.from && !state.pos)) return;
  $('routeNote').textContent = hasLive() ? 'Route berekenen met live verkeer…' : 'Route berekenen voor jouw vrachtwagen…';
  showSheet('plan');
  try {
    const routes = await fetchRoutes(planPoints());
    state.routes = routes;
    labelRoutes(routes);
    selectRoute(0);
    setFollow(false);
    setTimeout(fitRoutes, 60);
  } catch (err) {
    state.route = null; state.routes = []; drawRoute(); drawAlts(); renderAlts(); clearStats();
    $('routeNote').textContent = routeError(err);
  }
}
/* ---------- Alternatieve routes ---------- */
// Naam per route: de wegen waar je het langst op rijdt, bij voorkeur wegen die de andere routes niet gebruiken.
function mainRoads(rt) {
  const len = new Map();
  rt.steps.forEach((s, i) => {
    const d = (rt.steps[i + 1]?.d ?? rt.total) - s.d;
    const name = s.roads.find((r) => !r.startsWith('Afrit')) || s.street;
    if (name) len.set(name, (len.get(name) || 0) + d);
  });
  return [...len.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n.replace(/^([ANE])\s+/, '$1')).slice(0, 6);
}
function labelRoutes(routes) {
  const tops = routes.map(mainRoads);
  routes.forEach((rt, i) => {
    const own = tops[i].filter((n) => !tops.every((t, j) => j === i || t.includes(n)));
    const pick = (own.length ? own : tops[i]).slice(0, 2);
    rt.via = pick.length ? `via ${pick.join(', ')}` : '';
  });
}
function selectRoute(i) {
  const rt = state.routes?.[i]; if (!rt) return;
  state.sel = i;
  setRoute(rt);
  drawAlts(); renderAlts();
}
function drawAlts() {
  const show = !state.navigating && (state.routes?.length || 0) > 1;
  map.getSource('alts')?.setData(!show ? EMPTY : { type: 'FeatureCollection', features: state.routes
    .map((rt, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: rt.coords } }))
    .filter((f) => f.properties.i !== state.sel) });
}
function renderAlts() {
  const row = $('altRow');
  const routes = state.routes || [];
  row.hidden = state.navigating || routes.length < 2;
  document.body.classList.toggle('has-alts', !row.hidden);
  if (row.hidden) return;
  row.replaceChildren();
  const fastest = Math.min(...routes.map((r) => r.time));
  routes.forEach((rt, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `alt${i === state.sel ? ' sel' : ''}`;
    b.setAttribute('aria-pressed', i === state.sel);
    const t = document.createElement('b'); t.textContent = fmtDur(rt.time);
    const tag = document.createElement('em');
    const extra = rt.time - fastest;
    tag.textContent = extra < 60 ? 'Snelst' : `+${fmtMin(extra)}`;
    tag.className = extra < 60 ? 'best' : '';
    const meta = document.createElement('span'); meta.className = 'alt-meta';
    const bits = [fmtDist(rt.total)];
    if (rt.live && rt.delay >= 120) bits.push(`+${fmtMin(rt.delay)} file`);
    meta.textContent = bits.join(' · ');
    const price = document.createElement('span'); price.className = 'alt-meta alt-cost';
    const c = routeCost(rt);
    price.textContent = cfg.showFuel ? `${eur(shownCost(c))}${cfg.showToll && c.toll ? ` · tol ${eur(c.toll)}` : ''}` : cfg.showToll ? `tol ${eur(c.toll)}` : '';
    const via = document.createElement('span'); via.className = 'alt-via'; via.textContent = rt.via || `Route ${i + 1}`;
    b.append(t, tag, via, meta, price);
    b.addEventListener('click', () => selectRoute(i));
    row.append(b);
  });
}

// Alle routes in beeld, tussen de zoekbalk en het onderpaneel.
function fitRoutes() {
  const routes = (state.routes?.length ? state.routes : state.route ? [state.route] : []).filter((r) => r.coords?.length > 1);
  if (!routes.length || state.navigating) return;
  const b = new maplibregl.LngLatBounds(routes[0].coords[0], routes[0].coords[0]);
  routes.forEach((rt) => rt.coords.forEach((c) => b.extend(c)));
  const top = $('planBar').getBoundingClientRect().bottom + 16;
  const sh = $('sheet').hidden ? 0 : $('sheet').getBoundingClientRect().height;
  const bottom = Math.min(innerHeight - top - 80, sh + 16);
  map.fitBounds(b, { padding: { top, bottom: Math.max(20, bottom), left: 30, right: 80 }, maxZoom: 15, bearing: 0, pitch: 0, duration: 700 });
}
function routeError(err) {
  if (err.code === 442 || err.code === 443 || err.code === 'NOROUTE') return 'Geen route gevonden die past bij de maten en het gewicht van je vrachtwagen.';
  if (err.code === 171 || err.code === 170) return 'De bestemming ligt te ver van een berijdbare weg.';
  if (err instanceof TypeError) return 'Geen verbinding met de routeservice. Controleer je internet en probeer het opnieuw.';
  return `Route berekenen lukte niet (${err.message}).`;
}
function setRoute(rt) {
  state.route = rt; state.idx = 0; state.along = 0; state.offCount = 0;
  drawRoute();
  if (!state.navigating) showSheet('plan');
  renderSummary(rt.time, rt.total);
  const notes = [];
  if (rt.hasToll) notes.push('bevat tolwegen');
  if (rt.hasFerry) notes.push('bevat een veerpont');
  $('routeNote').textContent = notes.length ? `Let op: route ${notes.join(' en ')}.` : '';
  if (state.poiOn && !state.navigating) loadPois();
  if (cfg.cams) { if (CAM.list.length && CAM.loadedFor?.startsWith('route')) { CAM.loadedFor = null; } loadCams().then(matchCamsToRoute); }
  if (INC.items?.length) { markIncidentsOnRoute(); placeIncidentLabels(); }
  if (AUTO_START && !autoDone && !state.navigating) { autoDone = true; setTimeout(startNav, 1500); }
  if (params.has('look') && !autoDone) { autoDone = true; setTimeout(() => $('lookBtn').click(), 1500); }
}
function drawRoute() {
  const rt = state.route;
  if (!rt) { map.getSource('route')?.setData(EMPTY); map.getSource('jams')?.setData(EMPTY); return; }
  let coords = rt.coords;
  if (state.navigating && anim.cur && anim.mode === 'route' && anim.route === rt) {
    const at = pointAtAlong(rt, anim.curA);
    coords = [at.ll, ...rt.coords.slice(at.i + 1)];
  } else if (state.navigating && state.pos) coords = [pt(state.pos), ...rt.coords.slice(state.idx + 1)];
  map.getSource('route')?.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
  map.getSource('jams')?.setData({ type: 'FeatureCollection', features: rt.traffic
    .filter((t) => t.to > state.idx && t.to > t.from)
    .map((t) => ({ type: 'Feature', properties: { mag: t.mag },
      geometry: { type: 'LineString', coordinates: rt.coords.slice(Math.max(t.from, state.idx), t.to + 1) } })) });
}
function clearStats() { ['sTime', 'sDist', 'sEta'].forEach((id) => { $(id).textContent = '–'; }); $('trafficLine').hidden = true; }
function renderSummary(sec, meters) {
  renderCost();
  $('sTime').textContent = fmtDur(sec);
  $('sDist').textContent = fmtDist(meters);
  $('sEta').textContent = fmtEta(sec);
  const rt = state.route, tl = $('trafficLine');
  if (!rt) { tl.hidden = true; return; }
  tl.hidden = false;
  if (!rt.live) { tl.className = 'traffic-line'; tl.textContent = 'Zonder live verkeer'; return; }
  const ahead = rt.traffic.filter((t) => t.to > state.idx);
  const delay = ahead.reduce((s, t) => s + t.delay, 0);
  if (delay >= 600) { tl.className = 'traffic-line jam'; tl.textContent = `Files: +${fmtMin(delay)} vertraging`; }
  else if (delay >= 120) { tl.className = 'traffic-line slow'; tl.textContent = `Druk: +${fmtMin(delay)} vertraging`; }
  else { tl.className = 'traffic-line good'; tl.textContent = 'Geen noemenswaardige files op je route'; }
}

/* ---------- Navigeren ---------- */
function currentLimit() {
  const rt = state.route; if (!rt) return null;
  const s = rt.limits.find((l) => state.idx >= l.from && state.idx < l.to);
  if (!s) return null;
  return Math.round(cfg.maxSpeed ? Math.min(s.kmh, cfg.maxSpeed) : s.kmh);
}
function track() {
  const rt = state.route, P = pt(state.pos), n = rt.coords.length;
  let best = { d: Infinity, i: state.idx, t: 0 };
  const scan = (a, b) => {
    for (let i = a; i < b; i++) { const pr = project(P, rt.coords[i], rt.coords[i + 1]); if (pr.d < best.d) best = { d: pr.d, i, t: pr.t }; }
  };
  scan(Math.max(0, state.idx - 3), Math.min(n - 1, state.idx + 400));
  if (best.d > 150) scan(0, n - 1);

  // Van de route af? Niet bij stilstaan/stapvoets (erf, laden en lossen) en niet vlak bij een stop of de bestemming.
  const tol = 45 + Math.min(state.pos.acc || 0, 60);
  const slow = (state.pos.speed ?? 0) < 3;
  const target = state.navStops[0] || state.dest;
  const nearTarget = target && dist(P, pt(target)) < 400;
  if (best.d > tol && !nearTarget) {
    state.offCount++;
    if (state.offCount >= (slow ? 12 : 3) && (!slow || best.d > 120)) reroute('off');
  } else state.offCount = 0;
  // Stilstaan bijhouden (voor bereikte stops op een erf)
  if ((state.pos.speed ?? 0) < 1) state.stillSince = state.stillSince || Date.now(); else state.stillSince = 0;
  const parked = state.stillSince && Date.now() - state.stillSince > 20000;

  state.idx = best.i;
  const along = rt.cum[best.i] + (rt.cum[best.i + 1] - rt.cum[best.i]) * best.t;
  state.along = along;
  const remain = Math.max(0, rt.total - along);

  // Stop bereikt: binnen 150 m, of 20 s stilstaan binnen 400 m (silo of inrit ligt vaak verder van het adres).
  const reached = (place) => { const d = dist(P, pt(place)); return d < 150 || (parked && d < 400); };
  if (!state.viaPending && state.navStops.length && reached(state.navStops[0])) {
    const done = state.navStops.shift();
    speak(`Tussenstop bereikt: ${shortName(done.name)}.`);
    toast(`Tussenstop bereikt: ${shortName(done.name)}`, 5000);
    if (cfg.loaded) showAction(`Gelost bij ${shortName(done.name)}?`, 'Zet op leeg', () => setLoaded(false), 20000);
    renderStopLine();
  }
  if (state.viaPending && state.from && reached(state.from)) {
    state.viaPending = false; speak('Je bent bij je vertrekpunt. We rijden nu naar de bestemming.');
  }

  let si = rt.steps.findIndex((s) => s.idx > best.i);
  if (si < 0) si = rt.steps.length - 1;
  const step = rt.steps[si];
  const dm = Math.max(0, step.d - along);
  renderSummary(timeLeft(rt, along), remain);
  showStep(step, dm, rt.steps[si + 1]);
  showLanes(rt, best.i, step, dm);
  jamAhead(rt, along);
  camAhead(along);
  noteAhead(P);
  announce(step, dm);
  animFix(best.d <= tol, along);
  if (!anim.running) drawRoute();

  if (!state.navStops.length && !state.viaPending && ((si === rt.steps.length - 1 && dm < 30 && remain < 60 && best.d < 60) || dist(P, pt(state.dest)) < 60 || (parked && dist(P, pt(state.dest)) < 400))) arrive();
}
function showStep(step, dm, next) {
  $('mIcon').innerHTML = kindIcon(step.kind);
  $('mDist').textContent = fmtDist(dm);
  $('mInstr').textContent = step.street && !['arrive', 'waypoint'].includes(step.kind) ? `${shortText(step.kind)} ${step.street}` : step.text;
  const signs = $('mSigns'); signs.replaceChildren();
  for (const r of step.roads.slice(0, 3)) {
    const s = document.createElement('span');
    s.className = `road ${r.startsWith('Afrit') ? 'exit' : (r.match(/^[ANE]/)?.[0] || '')}`;
    s.textContent = r.replace(/^([ANE])\s+/, '$1');
    signs.append(s);
  }
  const then = $('mThen');
  if (next && next.d - step.d < 400 && !['arrive', 'waypoint'].includes(step.kind)) {
    then.innerHTML = `<span>Daarna</span>${kindIcon(next.kind)}`; then.hidden = false;
  } else then.hidden = true;
}
function shortText(kind) {
  return ({ right: 'Rechtsaf naar', 'sharp-right': 'Scherp rechts naar', 'slight-right': 'Rechtshouden naar', 'exit-right': 'Afrit rechts naar',
    left: 'Linksaf naar', 'sharp-left': 'Scherp links naar', 'slight-left': 'Linkshouden naar', 'exit-left': 'Afrit links naar',
    roundabout: 'Rotonde naar', uturn: 'Keer om naar', merge: 'Invoegen op', ferry: 'Veerpont naar', depart: 'Vertrek via' })[kind] || 'Volg';
}
function showLanes(rt, idx, step, dm) {
  const box = $('lanes');
  const sec = dm < 2000 ? rt.lanes.filter((l) => l.from >= idx && l.from <= step.idx).pop() : null;
  if (!sec) { box.hidden = true; return; }
  box.replaceChildren();
  for (const lane of sec.lanes) {
    const d = document.createElement('div');
    const dir = lane.follow || lane.directions?.[0] || 'STRAIGHT';
    d.className = `lane${lane.follow ? ' on' : ''}`;
    d.innerHTML = laneSvg(dir);
    box.append(d);
  }
  box.hidden = false;
}
function jamAhead(rt, along) {
  const b = $('jamBanner');
  const t = rt.traffic.find((x) => rt.cum[x.to] > along && x.delay >= 60);
  if (!t) { b.hidden = true; return; }
  const start = rt.cum[t.from] - along;
  const len = rt.cum[t.to] - Math.max(along, rt.cum[t.from]);
  if (start > 10000) { b.hidden = true; return; }
  const what = t.cat === 'ROAD_CLOSURE' ? 'Afsluiting' : t.cat === 'ROAD_WORK' ? 'Werkzaamheden' : 'File';
  b.textContent = start > 0 ? `${what} over ${fmtDist(start)} · ${fmtDist(len)} · +${fmtMin(t.delay)}` : `${what} · nog ${fmtDist(len)} · +${fmtMin(t.delay)}`;
  b.hidden = false;
  const key = `jam:${rt.coords[t.from][0].toFixed(3)},${rt.coords[t.from][1].toFixed(3)}`;
  if (start > 0 && start < 3000 && !state.announced.has(key)) {
    state.announced.add(key);
    speak(`Let op: ${what.toLowerCase()} over ${spokenDist(start)}. Vertraging ongeveer ${Math.max(1, Math.round(t.delay / 60))} minuten.`, false, 'info');
  }
}
function announce(step, dm) {
  const sp = Math.max(8, state.pos.speed ?? 0);
  const far = Math.min(2000, Math.max(400, sp * 45));
  const near = Math.min(250, Math.max(40, sp * 8));
  const kFar = `${step.key}:far`, kNear = `${step.key}:near`;
  if (dm <= near && !state.announced.has(kNear)) {
    state.announced.add(kNear); state.announced.add(kFar);
    speak(step.now);
  } else if (dm <= far && dm > near * 2 && !state.announced.has(kFar)) {
    state.announced.add(kFar);
    speak(`Over ${spokenDist(dm)}, ${step.alert.charAt(0).toLowerCase()}${step.alert.slice(1)}`);
  }
}
function navPoints() {
  const p = pt(state.pos);
  const via = state.viaPending && state.from ? [pt(state.from)] : [];
  return [p, ...via, ...state.navStops.map(pt), pt(state.dest)];
}
async function reroute(reason) {
  if (state.rerouting || Date.now() - state.lastReroute < 15000) return;
  state.rerouting = true; state.lastReroute = Date.now();
  if (reason === 'off') {
    toast('Je bent van de route af. Nieuwe route…');
    if (Date.now() - (state.lastOffSpeech || 0) > 60000) { state.lastOffSpeech = Date.now(); speak('Route wordt herberekend', false, 'info'); }
  }
  try {
    const p = state.pos;
    setRoute(await fetchRoute(navPoints(), (p.speed ?? 0) > 3 ? p.heading : null));
    if (state.demoTimer) state.demoAlong = 0;
    track();
  } catch (err) { toast(routeError(err)); }
  finally { state.rerouting = false; state.offCount = 0; }
}
// Elke 2 minuten: is er door files een snellere route?
async function liveCheck() {
  if (!state.navigating || !hasLive() || state.rerouting || !state.pos) return;
  const rt = state.route, currentLeft = timeLeft(rt, state.along);
  try {
    const p = state.pos;
    const fresh = await fetchRoute(navPoints(), (p.speed ?? 0) > 3 ? p.heading : null);
    if (!state.navigating || !fresh.live) return;
    const saved = currentLeft - fresh.time;
    const remain = rt.total - state.along;
    const sameRoad = Math.abs(fresh.total - remain) < Math.max(300, remain * 0.02);
    if (saved > 180 && !sameRoad) {
      speak(`Snellere route gevonden. Je bespaart ongeveer ${Math.round(saved / 60)} minuten.`, false, 'info');
      toast(`Snellere route gevonden: ${fmtMin(saved)} sneller door files op je oude route.`, 6000);
    } else if (!sameRoad) return; // je gekozen route blijft staan
    setRoute(fresh);
    if (state.demoTimer) state.demoAlong = 0;
    track();
  } catch { /* volgende keer opnieuw */ }
}
function arrive() {
  speak('Je bent op je bestemming aangekomen');
  stopNav(true);
  toast('Je bent op je bestemming aangekomen.', 5000);
  if (cfg.loaded) showAction('Gelost? Dan rekent de volgende route met het leeggewicht.', 'Zet op leeg', () => setLoaded(false), 20000);
  else showAction('Weer geladen?', 'Zet op geladen', () => setLoaded(true), 20000);
}
async function startNav() {
  if (!state.route) return;
  if (!state.pos) { toast('Wachten op GPS-positie…'); return; }
  state.navigating = true;
  Object.assign(anim, { mode: 'll', route: null, from: null, to: null, cur: null, bearing: null, zoom: null, lastFix: 0, dispA: null, dispV: 0 });
  state.announced = new Set(); // nieuwe rit: alle afslagen, files en flitsers opnieuw melden
  state.offCount = 0; state.lastOffSpeech = 0; state.stillSince = 0;
  state.navStops = [...state.stops];
  state.navStopsTotal = state.navStops.length;
  renderStopLine(); renderDrive();
  if (cfg.autoOffline && navigator.onLine !== false) setTimeout(saveRouteOffline, 3000);
  document.body.classList.remove('sheet-min');
  native({ type: 'nav', on: true });
  setTimeout(syncSheetHeight, 50);
  document.body.classList.add('navigating');
  showSheet('nav');
  $('navBar').hidden = false; $('speedCluster').hidden = false;
  $('results').hidden = true;
  setFollow(true);
  // iOS staat spraak pas toe na een tik; deze eerste zin "ontgrendelt" de spraak.
  speak(hasLive() ? 'Navigatie gestart, met live verkeer.' : 'Navigatie gestart.');
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* niet ondersteund */ }
  // Vertrekpunt A is niet je huidige plek? Dan eerst via A rijden.
  if (state.from && dist(pt(state.pos), pt(state.from)) > 300) state.viaPending = true;
  drawAlts(); renderAlts();
  if (state.viaPending) {
    state.lastReroute = 0;
    try { setRoute(await fetchRoute(navPoints(), null)); } catch (err) { toast(routeError(err)); }
  }
  if (DEMO) startDemo();
  if (state.poiOn) loadPois();
  track(); camera(true);
  clearInterval(state.liveTimer);
  state.liveTimer = setInterval(liveCheck, LIVE_CHECK_MS);
}
function stopNav(clear = false) {
  state.navigating = false; state.viaPending = false;
  native({ type: 'nav', on: false });
  closeOverview(false); $('resumeBtn').hidden = true;
  setTimeout(() => { renderStopLine(); renderDrive(); }, 0);
  setTimeout(syncSheetHeight, 50);
  document.body.classList.remove('navigating');
  $('navBar').hidden = true; $('speedCluster').hidden = true;
  stopDemo(); clearInterval(state.liveTimer);
  state.wakeLock?.release?.().catch(() => {}); state.wakeLock = null;
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 });
  if (clear) clearAll();
  else { showSheet(state.route ? 'plan' : 'none'); drawAlts(); renderAlts(); if (state.route) { state.idx = 0; drawRoute(); renderSummary(state.route.time, state.route.total); } }
}
function clearAll() {
  state.dest = null; state.route = null; state.routes = []; state.pendingRoute = false;
  if (INC.items?.length) { markIncidentsOnRoute(); setTimeout(placeIncidentLabels, 0); }
  state.stops = []; state.addingStop = false; renderStops();
  if (cfg.cams) { clearCams(); loadCams(); }
  document.body.classList.remove('sheet-min');
  destMarker.remove(); drawRoute(); drawAlts(); renderAlts(); showSheet('none');
  $('toInput').value = '';
  if (state.poiOn) clearPois();
}
function showSheet(mode) {
  $('sheet').hidden = mode === 'none';
  document.body.classList.toggle('sheet-open', mode === 'plan');
  $('startBtn').hidden = mode !== 'plan' || !state.route;
  $('cancelBtn').textContent = mode === 'nav' ? 'Stop' : 'Wissen';
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && state.navigating) {
    try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* */ }
    liveCheck();
  }
});

/* ---------- Demo: rijden simuleren ---------- */
function startDemo() {
  stopDemo();
  state.demoAlong = 0;
  state.demoTimer = setInterval(() => {
    const rt = state.route; if (!rt) return;
    const speed = 22;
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
    let next = rt.cum[state.idx] || 0;
    rt.coords.forEach((c, i) => { if (i >= state.idx && rt.cum[i] >= next) { pts.push(c); next += step; } });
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
    const j = await overpass(q);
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
    const place = { lon, lat, name: tags.name || kind.label };
    $('toInput').value = place.name;
    if (state.navigating) {
      state.dest = place; destMarker.setLngLat([lon, lat]).addTo(map);
      state.lastReroute = 0; reroute('poi');
    } else setDest(place);
  });
  box.append(go);
  const favb = document.createElement('button'); favb.type = 'button'; favb.className = 'ghost'; favb.textContent = 'Bewaar als favoriet';
  favb.addEventListener('click', () => { popup.remove(); openFavDialog({ lon, lat, name: tags.name || kind.label }); });
  if (state.dest) {
    const add = document.createElement('button'); add.type = 'button'; add.className = 'ghost'; add.textContent = 'Als tussenstop';
    add.addEventListener('click', () => {
      popup.remove();
      const place = { lon, lat, name: tags.name || kind.label };
      if (state.navigating) {
        state.navStops.unshift(place); state.stops.unshift(place);
        toast(`Tussenstop toegevoegd: ${shortName(place.name)}`);
        state.lastReroute = 0; reroute('poi');
      } else if (addStopPlace(place)) planRoute();
    });
    box.append(add);
  }
  box.append(favb);
  const popup = new maplibregl.Popup({ offset: 18, maxWidth: '280px' }).setDOMContent(box);
  state.poiMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([lon, lat]).setPopup(popup).addTo(map));
}
function clearPois() { state.poiMarkers.forEach((m) => m.remove()); state.poiMarkers = []; }

/* ---------- Knoppen ---------- */
$('startBtn').addEventListener('click', startNav);
$('cancelBtn').addEventListener('click', () => { if (state.navigating) stopNav(false); else clearAll(); });
$('locateBtn').addEventListener('click', () => {
  if (!state.pos) { gpsHelp(); return; }
  setFollow(true); camera();
});
let safeTopPx = null;
function safeTop() {
  if (safeTopPx == null) {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top,0px);visibility:hidden';
    document.body.append(probe); safeTopPx = probe.getBoundingClientRect().height; probe.remove();
  }
  return safeTopPx;
}
function fitPanel() {
  const panel = $('optPanel'); if (panel.hidden) return;
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1;
  const fabTop = $('layersBtn').getBoundingClientRect().top;
  // Genoeg ruimte boven de knop? Dan daar. Anders links naast de knoppen, over de volle hoogte.
  const above = fabTop - safeTop() - 20;
  const side = above < 360;
  panel.classList.toggle('side', side);
  const fabsBottom = $('fabs').getBoundingClientRect().bottom;
  const avail = Math.max(160, side ? fabsBottom - safeTop() - 10 : above);
  panel.style.maxHeight = `${Math.floor(avail / z)}px`;
  // Nameten: komt de bovenkant toch boven het scherm uit (bijv. bij grote tekst), dan korter maken.
  for (let k = 0; k < 2; k++) {
    const r = panel.getBoundingClientRect();
    const over = safeTop() + 10 - r.top;
    if (over <= 0) break;
    const scale = r.height / (panel.offsetHeight || r.height) || 1;
    panel.style.maxHeight = `${Math.max(120, Math.floor(parseFloat(panel.style.maxHeight) - over / scale))}px`;
  }
}
function setPanel(open) {
  $('optPanel').hidden = !open;
  $('layersBtn').setAttribute('aria-expanded', String(open));
  if (open) { $('optPanel').scrollTop = 0; fitPanel(); }
}
addEventListener('resize', fitPanel);
$('layersBtn').addEventListener('click', () => setPanel($('optPanel').hidden));
$('optClose').addEventListener('click', () => setPanel(false));
$('moreSettings').addEventListener('click', () => { setPanel(false); openSettings(); });
$('camBtn').addEventListener('click', () => {
  cfg.cams = !cfg.cams; saveCfg(); renderCams();
  if (cfg.cams) loadCams(); else clearCams();
  toast(cfg.cams ? 'Flitsers aan' : 'Flitsers uit');
});
$('poiBtn').addEventListener('click', () => {
  state.poiOn = !state.poiOn;
  $('poiBtn').classList.toggle('on', state.poiOn);
  if (state.poiOn) loadPois(); else { clearPois(); toast('Parkings en tankstations verborgen.'); }
});
$('satBtn').addEventListener('click', () => {
  setSatellite(!cfg.satellite);
  toast(cfg.satellite ? 'Satellietbeeld aan' : 'Kaart');
});
$('lookBtn').addEventListener('click', () => {
  if (!state.dest) return;
  if (!cfg.satellite) setSatellite(true);
  setSheetMin(true);
  setFollow(false);
  setTimeout(() => map.flyTo({ center: pt(state.dest), zoom: 18.3, pitch: 0, bearing: 0, duration: 1600,
    padding: { top: $('planBar').getBoundingClientRect().bottom, bottom: $('sheet').getBoundingClientRect().height, left: 0, right: 0 } }), 250);
  toast('Je bestemming van boven. Terug naar de kaart via Kaartopties › Satellietbeeld.', 5000);
});
$('trafficBtn').addEventListener('click', () => {
  if (!hasLive()) { toast('Live verkeer staat nog uit. Voeg een gratis TomTom-sleutel toe bij de instellingen.', 5000); openSettings(true); return; }
  cfg.trafficLayer = !cfg.trafficLayer; saveCfg(); applyTrafficLayer();
  toast(cfg.trafficLayer ? 'Verkeer op de kaart aan' : 'Verkeer op de kaart uit');
});
function renderVoice() { $('voiceBtn').classList.toggle('off', !cfg.voice); }
$('voiceBtn').addEventListener('click', () => {
  cfg.voice = !cfg.voice; saveCfg(); renderVoice();
  toast(cfg.voice ? 'Gesproken instructies aan' : 'Gesproken instructies uit');
  if (cfg.voice) speak('Spraak staat aan', true);
});

/* ---------- Rijtijdenteller (hulpmiddel; de tachograaf blijft leidend) ---------- */
const DRIVE_MAX = 4.5 * 3600, DRIVE_WARN = 4 * 3600, DRIVE_FIND = 4.25 * 3600;
const DRV = Object.assign({ driven: 0, day: 0, lastTs: 0, stillStart: 0, split: false, warned: {} }, store.get('truckroute.drive', {}));
let drvSaved = 0;
function saveDrive(force = false) { if (force || Date.now() - drvSaved > 15000) { drvSaved = Date.now(); store.set('truckroute.drive', DRV); } }
const fmtHM = (sec) => `${Math.floor(sec / 3600)}:${String(Math.floor(sec % 3600 / 60)).padStart(2, '0')}`;
function registerBreak(sec) {
  if (sec >= 9 * 3600) { DRV.driven = 0; DRV.day = 0; DRV.split = false; DRV.warned = {}; }
  else if (sec >= 45 * 60 || (DRV.split && sec >= 30 * 60)) { DRV.driven = 0; DRV.split = false; DRV.warned = {}; }
  else if (sec >= 15 * 60) DRV.split = true;
}
function driveTick(p) {
  if (!cfg.driveTimer || DEMO) return;
  const now = Date.now();
  const dt = DRV.lastTs ? (now - DRV.lastTs) / 1000 : 0;
  DRV.lastTs = now;
  if (dt > 15 * 60) registerBreak(dt); // app was dicht of geen GPS: telt als stilstand
  else if ((p.speed ?? 0) > 1.5) {
    if (DRV.stillStart) { registerBreak((now - DRV.stillStart) / 1000); DRV.stillStart = 0; }
    DRV.driven += dt; DRV.day += dt;
  } else if (!DRV.stillStart) DRV.stillStart = now;
  else if (DRV.driven > 0 && (now - DRV.stillStart) / 1000 >= 45 * 60) { registerBreak((now - DRV.stillStart) / 1000); }
  saveDrive();
  renderDrive();
  driveWarnings();
}
function renderDrive() {
  const on = cfg.driveTimer && cfg.showDrive;
  const txt = `${fmtHM(DRV.driven)} van 4:30 · vandaag ${fmtHM(DRV.day)}`;
  $('optDrive').hidden = !on;
  $('optDriveText').textContent = txt;
  const line = $('driveLine');
  line.hidden = !on || !state.navigating;
  line.textContent = DRV.driven >= DRIVE_MAX ? `Rijtijd ${fmtHM(DRV.driven)}: neem nu 45 min pauze` : `Rijtijd ${txt}`;
  line.classList.toggle('warn', DRV.driven >= DRIVE_WARN && DRV.driven < DRIVE_MAX);
  line.classList.toggle('over', DRV.driven >= DRIVE_MAX);
}
function driveWarnings() {
  const w = DRV.warned;
  if (DRV.driven >= DRIVE_WARN && !w.a) { w.a = 1; saveDrive(true); speak('Je rijdt nu 4 uur. Over een half uur moet je pauze nemen.', false, 'info'); }
  if (DRV.driven >= DRIVE_FIND && !w.b) { w.b = 1; saveDrive(true); suggestParking(); }
  if (DRV.driven >= DRIVE_MAX && !w.c) { w.c = 1; saveDrive(true); speak('Maximale rijtijd bereikt. Neem 45 minuten pauze.', false, 'info'); suggestParking(); }
}
// Dichtstbijzijnde truckparking vooruit op de route (of in de buurt zonder route).
async function findParkingAhead() {
  if (!state.pos) return null;
  const P = pt(state.pos);
  const filters = ['["amenity"="parking"]["hgv"~"^(yes|designated)$"]', '["highway"="rest_area"]', '["highway"="services"]'];
  let area, rt = state.navigating && state.route;
  if (rt) {
    const pts = []; let next = state.along;
    for (let i = state.idx; i < rt.coords.length && rt.cum[i] < state.along + 60000; i++) if (rt.cum[i] >= next) { pts.push(rt.coords[i]); next += 3000; }
    if (pts.length < 2) rt = null;
    else area = `(around:1500,${pts.map((c) => `${c[1].toFixed(5)},${c[0].toFixed(5)}`).join(',')})`;
  }
  if (!rt) area = `(around:30000,${P[1].toFixed(5)},${P[0].toFixed(5)})`;
  const q = `[out:json][timeout:25];(${filters.map((f) => `nwr${f}${area};`).join('')});out center tags 200;`;
  const j = await overpass(q);
  let best = null;
  for (const el of j.elements || []) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null) continue;
    const name = el.tags?.name || (el.tags?.highway === 'services' ? 'Verzorgingsplaats' : el.tags?.highway === 'rest_area' ? 'Rustplaats' : 'Truckparking');
    let d;
    if (rt) {
      let bi = -1, bd = Infinity, bt = 0;
      for (let i = state.idx; i < rt.coords.length - 1 && rt.cum[i] < state.along + 62000; i++) {
        const pr = project([lon, lat], rt.coords[i], rt.coords[i + 1]); if (pr.d < bd) { bd = pr.d; bi = i; bt = pr.t; }
      }
      if (bi < 0 || bd > 1500) continue;
      d = rt.cum[bi] + (rt.cum[bi + 1] - rt.cum[bi]) * bt - state.along;
      if (d < 500) continue;
    } else d = dist(P, [lon, lat]);
    if (!best || d < best.d) best = { name, lon, lat, d };
  }
  return best;
}
async function suggestParking() {
  try {
    const p = await findParkingAhead();
    if (!p) { toast('Geen truckparking gevonden in de buurt. Zet Kaartopties › Truckparkings aan om verder te zoeken.', 7000); return; }
    speak(`Dichtstbijzijnde truckparking: ${p.name}, over ${spokenDist(p.d)}.`, false, 'info');
    showAction(`Pauze: ${p.name} over ${fmtDist(p.d)}`, 'Erheen', () => {
      const place = { lon: p.lon, lat: p.lat, name: p.name };
      if (state.navigating) { state.navStops.unshift(place); state.lastReroute = 0; reroute('poi'); }
      else setDest(place);
    }, 30000);
  } catch { toast('Truckparkings zoeken lukte niet. Probeer het zo opnieuw.'); }
}
$('breakBtn').addEventListener('click', () => {
  DRV.driven = 0; DRV.split = false; DRV.warned = {}; DRV.stillStart = 0; saveDrive(true); renderDrive();
  toast('Rijtijd teruggezet na je pauze.');
});

/* ---------- Geladen / leeg ---------- */
function renderLoad() {
  $('loadBtn').classList.toggle('on', !!cfg.loaded);
  $('loadNote').textContent = cfg.loaded ? `Gerekend met ${nl(cfg.wt)} t` : `Leeg: gerekend met ${nl(effWt())} t`;
  $('loadPill').textContent = cfg.loaded ? 'Geladen' : 'Leeg';
  $('loadPill').classList.toggle('empty', !cfg.loaded);
  renderChips();
}
function setLoaded(on, quiet = false) {
  if (cfg.loaded === on) return;
  cfg.loaded = on; saveCfg(); renderLoad();
  if (!quiet) toast(on ? `Geladen: route voor ${nl(effWt())} t` : `Leeg: route voor ${nl(effWt())} t. Er kunnen bruggen en wegen bij komen.`, 4500);
  if (state.navigating) { state.lastReroute = 0; reroute('poi'); }
  else if (state.dest) planRoute();
}
$('loadBtn').addEventListener('click', () => setLoaded(!cfg.loaded));
$('loadPill').addEventListener('click', () => setLoaded(!cfg.loaded));

/* ---------- Melding met knop ---------- */
let actTimer;
function showAction(text, label, fn, ms = 12000) {
  $('actText').textContent = text; $('actBtn').textContent = label;
  $('actBtn').onclick = () => { $('actToast').hidden = true; fn(); };
  $('actToast').hidden = false;
  clearTimeout(actTimer); actTimer = setTimeout(() => { $('actToast').hidden = true; }, ms);
}

/* ---------- Instellingen-venster ---------- */
/* ---------- Weergave ---------- */
function applyLook(v = cfg) {
  $('settings').querySelector('.dlg-title')?.classList.toggle('tight', (SIZES[v.textSize] || 1) > 1.1);
  const root = document.documentElement;
  if (v.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = v.theme;
  const [acc, accFg] = ACCENTS[v.accent] || ACCENTS.geel;
  root.style.setProperty('--accent', acc); root.style.setProperty('--accent-fg', accFg);
  root.style.setProperty('--ui-zoom', SIZES[v.textSize] || 1);
  const [f, d] = FONTS[v.font] || FONTS.standaard;
  root.style.setProperty('--font', f); root.style.setProperty('--display', d);
  const dark = v.theme === 'dark' || (v.theme === 'auto' && darkQuery.matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a0d11' : '#11151b');
  const prev = cfg.theme; cfg.theme = v.theme; applyMapStyle(); cfg.theme = prev;
  syncSheetHeight?.();
}
darkQuery.addEventListener?.('change', () => { if (cfg.theme === 'auto') applyLook(); });
function buildAccentSeg() {
  const box = $('accentSeg'); if (box.childElementCount) return;
  for (const [name, [c]] of Object.entries(ACCENTS)) {
    const l = document.createElement('label');
    const i = document.createElement('input'); i.type = 'radio'; i.name = 'accent'; i.value = name;
    const sp = document.createElement('span');
    const sw = document.createElement('i'); sw.className = 'sw'; sw.style.setProperty('--c', c);
    sp.append(sw, name.charAt(0).toUpperCase() + name.slice(1));
    l.append(i, sp); box.append(l);
  }
}
const LOOK_KEYS = ['theme', 'accent', 'textSize', 'font'];
const lookFromForm = () => Object.fromEntries(LOOK_KEYS.map((k) => [k, document.querySelector(`input[name="${k}"]:checked`)?.value || cfg[k]]));
// Direct laten zien wat je kiest; pas bij Opslaan bewaren.
$('settings').addEventListener('change', (e) => { if (LOOK_KEYS.includes(e.target.name)) applyLook(lookFromForm()); });

const FIELDS = ['h', 'w', 'l', 'wt', 'ax'];
function renderChips() {
  $('truckChip').textContent = `Mijn vrachtwagen: ${nl(cfg.h, 2)} m · ${nl(effWt())} t${cfg.loaded ? '' : ' (leeg)'} · ${nl(cfg.l)} m${cfg.hz ? ' · ADR' : ''}`;
  const tc = $('trafficChip');
  tc.textContent = hasLive() ? '' : 'Vraagt een gratis TomTom-sleutel';
  tc.classList.toggle('live', hasLive());
}
function buildTollInputs() {
  const box = $('tollRates'); if (box.childElementCount) return;
  for (const [c, name] of Object.entries(TOLL_COUNTRIES)) {
    const l = document.createElement('label');
    l.append(`${name}${TOLL_ALL_ROADS[c] ? ' (alle wegen)' : ''}`);
    const sp = document.createElement('span');
    const inp = document.createElement('input');
    inp.type = 'number'; inp.step = '0.01'; inp.min = '0'; inp.inputMode = 'decimal'; inp.id = `toll-${c}`;
    sp.append('€', inp, '/km');
    l.append(sp); box.append(l);
  }
}
function fillForm(v) {
  buildTollInputs(); buildAccentSeg();
  $('autoOffline').checked = !!v.autoOffline; updateOfflineStatus();
  $('saver').checked = !!v.saver;
  $('camsAbroad').checked = !!v.camsAbroad;
  $('emptyWt').value = v.emptyWt; $('emptyAx').value = v.emptyAx; $('driveTimer').checked = !!v.driveTimer;
  $('showFuel').checked = !!v.showFuel; $('showToll').checked = !!v.showToll; $('showDrive').checked = !!v.showDrive;
  $('axles').value = v.axles; $('maxSpeed').value = v.maxSpeed; $('emission').value = v.emission; $('adrTunnel').value = v.adrTunnel || '';
  $('adrRow').hidden = !v.hz;
  for (const k of LOOK_KEYS) { const r = document.querySelector(`input[name="${k}"][value="${v[k]}"]`); if (r) r.checked = true; }
  $('fuelUse').value = v.fuelUse; $('fuelPrice').value = v.fuelPrice;
  for (const c of Object.keys(TOLL_COUNTRIES)) $(`toll-${c}`).value = v.tollRates?.[c] ?? TOLL_DEFAULTS[c];
  FIELDS.forEach((k) => { $(k).value = v[k]; });
  $('hz').checked = !!v.hz; $('toll').checked = !!v.toll; $('ferry').checked = !!v.ferry;
}
const ROUTE_KEYS = ['h', 'w', 'l', 'wt', 'ax', 'hz', 'toll', 'ferry', 'emptyWt', 'emptyAx', 'axles', 'maxSpeed', 'emission', 'adrTunnel', 'ttKey'];
let routeKeyAtOpen = '';
const routeKey = () => JSON.stringify(ROUTE_KEYS.map((k) => cfg[k]));
// Korte samenvatting onder elke kop, zodat je ziet wat er ingesteld is zonder open te klappen.
function renderSecSums() {
  const set = (k, t) => { const e = $(`sum-${k}`); if (e) e.textContent = t; };
  set('truck', `${nl(cfg.h, 2)} m hoog · ${nl(cfg.wt)} t (leeg ${nl(cfg.emptyWt)} t) · ${nl(cfg.l)} m · ${cfg.axles} assen · max ${cfg.maxSpeed} km/u${cfg.hz ? ' · ADR' : ''}`);
  set('live', hasLive() ? 'Aan (TomTom-sleutel ingevuld)' : 'Uit: vul een gratis TomTom-sleutel in');
  set('look', `${{ auto: 'Automatisch', light: 'Licht', dark: 'Donker' }[cfg.theme]} · ${cfg.accent} · tekst ${{ klein: 'klein', normaal: 'normaal', groot: 'groot', xl: 'extra groot' }[cfg.textSize]}`);
  set('drive', cfg.driveTimer ? `Teller aan · ${fmtHM(DRV.driven)} van 4:30` : 'Teller uit');
  set('cam', cfg.camsAbroad ? 'Ook in DE, FR en CH' : 'Alleen waar het mag');
  set('offline', `${(tileCount || 0).toLocaleString('nl-NL')} kaartstukjes opgeslagen${cfg.autoOffline ? ' · route automatisch' : ''}`);
  set('cost', `${nl(cfg.fuelUse)} l/100 km · € ${nl(cfg.fuelPrice, 2)} per liter`);
}
function openSection(key, scroll = true) {
  const sec = document.querySelector(`#settings .sec[data-sec="${key}"]`);
  if (!sec) return;
  sec.open = true;
  if (scroll) setTimeout(() => sec.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
}
function openSettings(focusKey = false) {
  routeKeyAtOpen = routeKey();
  fillForm(cfg); $('ttKey').value = cfg.ttKey; $('keyStatus').textContent = ''; $('keyStatus').className = 'keystatus';
  document.querySelectorAll('#settings .sec').forEach((d) => { d.open = false; });
  renderSecSums();
  $('settings').showModal();
  $('settings').scrollTop = 0;
  if (focusKey) { openSection('live'); $('settings').querySelector('.sec[data-sec="live"] details.howto').open = true; }
}
$('settingsBtn').addEventListener('click', () => openSettings());
$('hz').addEventListener('change', () => { $('adrRow').hidden = !$('hz').checked; });
// Tik naast het menu = sluiten zonder opslaan.
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close('cancel'); });
$('truckChip').addEventListener('click', () => { setPanel(false); openSettings(); });
document.querySelectorAll('.presets button').forEach((b) => b.addEventListener('click', () => fillForm({ ...cfg, ...PRESETS[b.dataset.p] })));
$('testKey').addEventListener('click', async () => {
  const key = $('ttKey').value.trim(), st = $('keyStatus');
  if (!key) { st.textContent = 'Vul eerst een sleutel in.'; st.className = 'keystatus bad'; return; }
  st.textContent = 'Testen…'; st.className = 'keystatus';
  try {
    const r = await fetch(`${API.tomtom}/routing/1/calculateRoute/52.0907,5.1214:52.1000,5.1300/json?key=${encodeURIComponent(key)}&travelMode=truck&traffic=true`);
    if (r.ok) { st.textContent = 'Sleutel werkt'; st.className = 'keystatus ok'; }
    else if (r.status === 401 || r.status === 403) { st.textContent = 'Sleutel wordt geweigerd. Controleer of je hem helemaal hebt gekopieerd.'; st.className = 'keystatus bad'; }
    else { st.textContent = `TomTom antwoordt met fout ${r.status}.`; st.className = 'keystatus bad'; }
  } catch { st.textContent = 'Geen verbinding met TomTom.'; st.className = 'keystatus bad'; }
});
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'ok') { applyLook(cfg); return; } // niet opgeslagen: weergave terugzetten
  Object.assign(cfg, lookFromForm());
  cfg.autoOffline = $('autoOffline').checked;
  if (cfg.saver !== $('saver').checked) { cfg.saver = $('saver').checked; map.setPixelRatio(mapPixelRatio()); }
  cfg.camsAbroad = $('camsAbroad').checked;
  cfg.driveTimer = $('driveTimer').checked;
  cfg.showFuel = $('showFuel').checked; cfg.showToll = $('showToll').checked; cfg.showDrive = $('showDrive').checked;
  renderAlts(); renderCost();
  { const e = parseFloat(String($('emptyWt').value).replace(',', '.')); if (e > 0) cfg.emptyWt = e; }
  { const e = parseFloat(String($('emptyAx').value).replace(',', '.')); if (e > 0) cfg.emptyAx = e; }
  renderLoad(); renderDrive();
  { const a = parseInt($('axles').value, 10); if (a >= 2 && a <= 9) cfg.axles = a; }
  { const m = parseInt($('maxSpeed').value, 10); if (m >= 40 && m <= 130) cfg.maxSpeed = m; }
  cfg.emission = $('emission').value; cfg.adrTunnel = $('adrTunnel').value;
  FIELDS.forEach((k) => { const v = parseFloat(String($(k).value).replace(',', '.')); if (!Number.isNaN(v) && v > 0) cfg[k] = v; });
  cfg.hz = $('hz').checked; cfg.toll = $('toll').checked; cfg.ferry = $('ferry').checked;
  const num = (id) => parseFloat(String($(id).value).replace(',', '.'));
  if (num('fuelUse') > 0) cfg.fuelUse = num('fuelUse');
  if (num('fuelPrice') > 0) cfg.fuelPrice = num('fuelPrice');
  for (const c of Object.keys(TOLL_COUNTRIES)) { const v = num(`toll-${c}`); if (v >= 0) cfg.tollRates[c] = v; }
  const keyChanged = cfg.ttKey !== $('ttKey').value.trim();
  cfg.ttKey = $('ttKey').value.trim();
  saveCfg(); renderChips();
  if (keyChanged) applyTrafficLayer();
  toast(keyChanged && hasLive() ? 'Opgeslagen. Live verkeer staat aan.' : 'Instellingen opgeslagen');
  if (state.dest && !state.navigating) planRoute();
  else if (state.navigating && routeKey() !== routeKeyAtOpen) { state.lastReroute = 0; reroute('poi'); toast('Instellingen gewijzigd: route opnieuw berekend.'); }
});
$('resetTolls').addEventListener('click', () => {
  for (const c of Object.keys(TOLL_COUNTRIES)) $(`toll-${c}`).value = TOLL_DEFAULTS[c];
});
$('costLine').addEventListener('click', () => {
  openSettings(); openSection('cost');
});

/* ---------- Offline kaarten opslaan ---------- */
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = rad(lat); return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
function routeTiles(rt, zmin = 5) {
  const zmax = state.tileMaxZoom || 14, set = new Set();
  for (let z = zmin; z <= zmax; z++) {
    const buf = z >= 12 ? 1 : 0;
    const step = 40075016 * Math.cos(rad(rt.coords[0][1])) / 2 ** z / 3;
    let i = 0;
    for (let d = 0; d <= rt.total; d += step) {
      while (i < rt.cum.length - 2 && rt.cum[i + 1] < d) i++;
      const seg = rt.cum[i + 1] - rt.cum[i], t = seg ? Math.min(1, (d - rt.cum[i]) / seg) : 0;
      const a = rt.coords[i], b = rt.coords[i + 1] || a;
      const x = lon2x(a[0] + (b[0] - a[0]) * t, z), y = lat2y(a[1] + (b[1] - a[1]) * t, z);
      for (let dx = -buf; dx <= buf; dx++) for (let dy = -buf; dy <= buf; dy++) set.add(`${z}/${x + dx}/${y + dy}`);
    }
  }
  return [...set];
}
function areaTiles(bounds, zmin = 5) {
  const zmax = state.tileMaxZoom || 14, keys = [];
  for (let z = zmin; z <= zmax; z++) {
    const x0 = lon2x(bounds.getWest(), z), x1 = lon2x(bounds.getEast(), z);
    const y0 = lat2y(bounds.getNorth(), z), y1 = lat2y(bounds.getSouth(), z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${z}/${x}/${y}`);
  }
  return keys;
}
let dlAbort = null;
async function downloadTiles(keys, title) {
  if (!state.tileTemplate) { toast('De kaart is nog niet geladen. Probeer het zo opnieuw.'); return; }
  if (dlAbort) { toast('Er wordt al een kaart opgeslagen.'); return; }
  dlAbort = new AbortController();
  const urls = keys.map((k) => { const [z, x, y] = k.split('/'); return state.tileTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y); });
  $('dlTitle').textContent = title; $('dlBar').hidden = false;
  let done = 0, fail = 0, next = 0;
  const show = () => {
    $('dlCount').textContent = `${done.toLocaleString('nl-NL')} / ${urls.length.toLocaleString('nl-NL')}`;
    $('dlFill').style.width = `${Math.round(done / urls.length * 100)}%`;
    $('offlineStatus').textContent = `${title} ${Math.round(done / urls.length * 100)}%`;
  };
  const worker = async () => {
    while (next < urls.length && !dlAbort.signal.aborted) {
      const u = urls[next++];
      try {
        const ex = await tileDB.entry(u);
        if (!ex || Date.now() - (ex.ts || 0) > TILE_MAX_AGE) {
          const r = await fetch(u, { signal: dlAbort.signal });
          if (r.ok) { await tileDB.put(u, await r.arrayBuffer(), true); if (!ex) tileCount++; }
          else if (r.status !== 204 && r.status !== 404) fail++;
        } else if (!ex.keep) await tileDB.put(u, ex.b, true); // al bekeken: nu vastzetten
      } catch { if (!dlAbort.signal.aborted) fail++; }
      done++; if (done % 10 === 0 || done === urls.length) show();
    }
  };
  show();
  await Promise.all(Array.from({ length: 6 }, worker));
  const stopped = dlAbort.signal.aborted;
  dlAbort = null; $('dlBar').hidden = true;
  toast(stopped ? 'Opslaan gestopt. Wat al binnen was, blijft bewaard.'
    : fail ? `Kaart opgeslagen, maar ${fail} stukjes lukten niet (geen internet?).` : 'Kaart opgeslagen voor offline gebruik.', 5000);
  updateOfflineStatus();
}
$('dlStop').addEventListener('click', () => dlAbort?.abort());
async function updateOfflineStatus() {
  try {
    const n = await tileDB.count(); tileCount = n;
    let mb = '';
    const est = await navigator.storage?.estimate?.();
    if (est?.usage) mb = ` · ongeveer ${Math.round(est.usage / 1048576)} MB`;
    $('offlineStatus').textContent = n ? `Opgeslagen: ${n.toLocaleString('nl-NL')} kaartstukjes${mb}` : 'Nog geen kaarten opgeslagen.';
  } catch { $('offlineStatus').textContent = 'Opslag op dit toestel is niet beschikbaar.'; }
}
function saveRouteOffline() {
  const rt = state.route;
  if (!rt) { toast('Plan eerst een route.'); return; }
  const keys = routeTiles(rt);
  downloadTiles(keys, `Route opslaan (${keys.length.toLocaleString('nl-NL')} stukjes)`);
}
$('dlRoute').addEventListener('click', saveRouteOffline);
$('dlArea').addEventListener('click', () => {
  const keys = areaTiles(map.getBounds());
  if (keys.length > 8000) { $('offlineStatus').textContent = `Dit gebied is te groot (${keys.length.toLocaleString('nl-NL')} stukjes). Zoom verder in, of sla je route op.`; return; }
  downloadTiles(keys, `Gebied opslaan (${keys.length.toLocaleString('nl-NL')} stukjes)`);
});
let clearArmed = false;
$('clearTiles').addEventListener('click', async () => {
  if (!clearArmed) { clearArmed = true; $('clearTiles').textContent = 'Tik nog een keer om te wissen'; setTimeout(() => { clearArmed = false; $('clearTiles').textContent = 'Offline kaarten wissen'; }, 4000); return; }
  clearArmed = false; $('clearTiles').textContent = 'Offline kaarten wissen';
  try { await tileDB.clear(); tileCount = 0; mapStyle = null; applyMapStyle(); } catch { /* */ }
  updateOfflineStatus();
});
addEventListener('offline', () => toast('Geen internet. Opgeslagen kaarten blijven werken; een nieuwe route berekenen kan pas weer met internet.', 6000));
addEventListener('online', () => toast('Weer verbonden met internet.'));

/* ---------- Route-overzicht en alternatieven tijdens het rijden ---------- */
async function openOverview() {
  if (!state.navigating || !state.route) return;
  state.overview = true;
  $('overviewBtn').classList.add('on');
  setFollow(false);
  const rt = state.route, rest = rt.coords.slice(Math.max(0, state.idx));
  const b = new maplibregl.LngLatBounds(rest[0], rest[0]);
  rest.forEach((c) => b.extend(c));
  const top = $('navBar').getBoundingClientRect().bottom + 16;
  const fit = (bb) => map.fitBounds(bb, { padding: { top, bottom: $('sheet').getBoundingClientRect().height + 20, left: 30, right: 80 }, bearing: 0, maxZoom: 15, duration: 900 });
  map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } }); // recht van boven
  fit(b);
  // Alternatieven vanaf je huidige positie (alleen zonder tussenstops)
  const box = $('navAlts');
  box.hidden = false; box.replaceChildren();
  const head = document.createElement('div'); head.className = 'na-head';
  head.textContent = state.navStops.length ? 'Overzicht van je route' : 'Alternatieven zoeken…';
  box.append(head);
  setTimeout(syncSheetHeight, 0);
  if (state.navStops.length || state.viaPending) return;
  try {
    const p = state.pos;
    const routes = await fetchRoutes([pt(p), pt(state.dest)], (p.speed ?? 0) > 3 ? p.heading : null, true);
    if (!state.overview) return;
    const curLeft = timeLeft(rt, state.along), curRemain = rt.total - state.along;
    const others = routes.filter((r) => Math.abs(r.total - curRemain) > Math.max(400, curRemain * 0.03));
    state.navAlts = others.slice(0, 2);
    labelRoutes([...state.navAlts]);
    head.textContent = state.navAlts.length ? 'Kies een andere route' : 'Geen andere routes gevonden';
    const row = (label, time, diff, cls, onPick) => {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = `nav-alt${cls ? ` ${cls}` : ''}`;
      const t = document.createElement('b'); t.textContent = fmtDur(time);
      const sp = document.createElement('span'); sp.textContent = label;
      const em = document.createElement('em');
      if (diff == null) em.textContent = 'huidige route';
      else { em.textContent = diff < 0 ? `${fmtMin(-diff)} sneller` : `+${fmtMin(diff)}`; em.className = diff < 0 ? 'faster' : 'slower'; }
      btn.append(t, sp, em);
      if (onPick) btn.addEventListener('click', onPick);
      box.append(btn);
    };
    row('Zoals je nu rijdt', curLeft, null, 'cur', () => closeOverview(true));
    state.navAlts.forEach((r, i) => row(`${r.via || `Route ${i + 2}`} · ${fmtDist(r.total)}`, r.time, r.time - curLeft, '', () => pickNavAlt(i)));
    map.getSource('alts')?.setData({ type: 'FeatureCollection', features: state.navAlts.map((r, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: r.coords } })) });
    if (state.navAlts.length) { const bb = new maplibregl.LngLatBounds(rest[0], rest[0]); [rest, ...state.navAlts.map((r) => r.coords)].forEach((cs) => cs.forEach((c) => bb.extend(c))); fit(bb); }
    setTimeout(syncSheetHeight, 0);
  } catch { head.textContent = 'Alternatieven zoeken lukte niet.'; }
}
function pickNavAlt(i) {
  const r = state.navAlts?.[i]; if (!r) return;
  setRoute(r);
  toast(`Je rijdt nu ${r.via || 'een andere route'}.`);
  speak('Nieuwe route gekozen.', false, 'info');
  closeOverview(true);
}
function closeOverview(resume) {
  if (!state.overview) { if (resume) { setFollow(true); anim.zoomFast = true; } return; }
  state.overview = false; state.navAlts = [];
  $('overviewBtn').classList.remove('on');
  $('navAlts').hidden = true;
  map.getSource('alts')?.setData(EMPTY);
  setTimeout(syncSheetHeight, 0);
  if (resume) { setFollow(true); anim.zoomFast = true; }
}
$('overviewBtn').addEventListener('click', () => (state.overview ? closeOverview(true) : openOverview()));

/* ---------- Tussenstop overslaan en klantnotities onderweg ---------- */
function renderStopLine() {
  const box = $('stopLine');
  const n = state.navStops.length;
  box.hidden = !state.navigating || !n;
  if (!n) return;
  const total = state.navStopsTotal || n;
  $('stopLineText').textContent = `Naar stop ${total - n + 1} van ${total}: ${shortName(state.navStops[0].name)}`;
}
$('skipStopBtn').addEventListener('click', () => {
  if (!state.navStops.length) return;
  const s0 = state.navStops.shift();
  toast(`Overgeslagen: ${shortName(s0.name)}`);
  renderStopLine();
  state.lastReroute = 0; reroute('poi');
});
function noteAhead(P) {
  const b = $('noteBanner');
  const target = state.viaPending ? null : (state.navStops[0] || state.dest);
  const f = target && findFav(target);
  if (!f?.note) { b.hidden = true; return; }
  const d = dist(P, pt(f));
  if (d > 2000) { b.hidden = true; return; }
  b.textContent = `${f.label}: ${f.note}`;
  b.hidden = false;
  const key = `note:${f.lon.toFixed(5)},${f.lat.toFixed(5)}`;
  if (!state.announced.has(key)) { state.announced.add(key); speak(`Notitie bij ${f.label}: ${f.note}`, false, 'info'); }
}

/* ---------- Flitsers (vaste flitsers uit OpenStreetMap) ---------- */
// In deze landen is een flitserwaarschuwing tijdens het rijden verboden.
const CAM_BANNED = { DE: 'Duitsland', FR: 'Frankrijk', CH: 'Zwitserland' };
const CAM = { list: [], markers: [], onRoute: [], loadedFor: null, viewBox: null };
const CAM_SVG = '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="14" height="10" rx="2" fill="#1c232c"/><path d="M17 10l4-2v8l-4-2z" fill="#1c232c"/><circle cx="10" cy="12" r="3" fill="#f5a400"/></svg>';
function renderCams() {
  $('camBtn').classList.toggle('on', !!cfg.cams);
}
function clearCams() { CAM.markers.forEach((m) => m.remove()); CAM.markers = []; CAM.list = []; CAM.onRoute = []; CAM.loadedFor = null; CAM.viewBox = null; $('camBanner').hidden = true; }
async function loadCams() {
  if (!cfg.cams) return;
  let area, key;
  if (state.route && state.route.coords.length > 1) {
    const rt = state.route, step = Math.max(1500, rt.total / 150), pts = [];
    let next = 0;
    rt.coords.forEach((c, i) => { if (rt.cum[i] >= next) { pts.push(c); next += step; } });
    pts.push(rt.coords[rt.coords.length - 1]);
    area = `(around:${Math.round(step * 0.6 + 50)},${pts.map((c) => `${c[1].toFixed(5)},${c[0].toFixed(5)}`).join(',')})`;
    key = `route:${rt.total.toFixed(0)}:${rt.coords[0].join()}`;
  } else {
    if (map.getZoom() < 10) return;
    const b = map.getBounds();
    if (CAM.viewBox && b.getWest() >= CAM.viewBox[0] && b.getSouth() >= CAM.viewBox[1] && b.getEast() <= CAM.viewBox[2] && b.getNorth() <= CAM.viewBox[3]) return;
    const c = b.getCenter(), hw = (b.getEast() - b.getWest()), hh = (b.getNorth() - b.getSouth());
    CAM.viewBox = [c.lng - hw, c.lat - hh, c.lng + hw, c.lat + hh];
    area = `(${CAM.viewBox[1].toFixed(4)},${CAM.viewBox[0].toFixed(4)},${CAM.viewBox[3].toFixed(4)},${CAM.viewBox[2].toFixed(4)})`;
    key = `view:${CAM.viewBox.join()}`;
  }
  if (CAM.loadedFor === key) return;
  CAM.loadedFor = key;
  const q = `[out:json][timeout:25];(node["highway"="speed_camera"]${area};node["enforcement"="maxspeed"]${area};);out tags 2000;`;
  try {
    const j = await overpass(q);
    if (!cfg.cams) return;
    CAM.list = (j.elements || []).filter((e) => e.lat != null).map((e) => ({
      lon: e.lon, lat: e.lat, max: parseInt(e.tags?.maxspeed, 10) || null,
      dir: parseFloat(e.tags?.direction ?? e.tags?.['camera:direction']), kind: e.tags?.['speed_camera'] || '' }));
    drawCams(); matchCamsToRoute();
  } catch { CAM.loadedFor = null; }
}
function drawCams() {
  CAM.markers.forEach((m) => m.remove());
  CAM.markers = CAM.list.slice(0, 400).map((c) => {
    const el = document.createElement('div'); el.className = 'cammark'; el.innerHTML = CAM_SVG;
    el.setAttribute('aria-label', `Flitser${c.max ? `, maximaal ${c.max}` : ''}`);
    return new maplibregl.Marker({ element: el }).setLngLat([c.lon, c.lat]).addTo(map);
  });
}
// Welke flitsers staan langs de route, en in onze rijrichting?
function matchCamsToRoute() {
  const rt = state.route; CAM.onRoute = [];
  if (!rt || rt.coords.length < 2) return;
  for (const c of CAM.list) {
    const P = [c.lon, c.lat];
    let best = { d: Infinity, i: 0, t: 0 };
    for (let i = 0; i < rt.coords.length - 1; i++) {
      const a = rt.coords[i];
      if (Math.abs(a[1] - c.lat) > 0.05 || Math.abs(a[0] - c.lon) > 0.08) continue;
      const pr = project(P, a, rt.coords[i + 1]); if (pr.d < best.d) best = { d: pr.d, i, t: pr.t };
    }
    if (best.d > 25) continue;
    if (Number.isFinite(c.dir)) {
      const brg = bearing(rt.coords[best.i], rt.coords[best.i + 1]);
      const diff = Math.abs(((c.dir - brg) % 360 + 540) % 360 - 180);
      if (diff > 70 && diff < 290) continue; // flitser voor de andere rijrichting
    }
    CAM.onRoute.push({ ...c, along: rt.cum[best.i] + (rt.cum[best.i + 1] - rt.cum[best.i]) * best.t });
  }
  CAM.onRoute.sort((a, b) => a.along - b.along);
}
function camAhead(along) {
  const b = $('camBanner');
  if (!cfg.cams || !CAM.onRoute.length) { b.hidden = true; return; }
  const cc = countryAt(state.pos.lon, state.pos.lat, null);
  if (CAM_BANNED[cc] && !cfg.camsAbroad) {
    b.hidden = true;
    if (!state.announced.has(`camban:${cc}`)) { state.announced.add(`camban:${cc}`); toast(`Flitsermeldingen staan uit: in ${CAM_BANNED[cc]} zijn ze tijdens het rijden verboden. Aanzetten kan bij Alle instellingen › Flitsers.`, 7000); }
    return;
  }
  if (CAM_BANNED[cc] && !state.announced.has(`camwarn:${cc}`)) {
    state.announced.add(`camwarn:${cc}`);
    toast(`Let op: flitsermeldingen zijn in ${CAM_BANNED[cc]} verboden voor de bestuurder.`, 6000);
  }
  const next = CAM.onRoute.find((c) => c.along > along - 20);
  const d = next ? next.along - along : Infinity;
  if (!next || d > 1500) { b.hidden = true; return; }
  b.textContent = `Flitser ${d > 0 ? `over ${fmtDist(d)}` : 'nu'}${next.max ? ` · max ${next.max}` : ''}`;
  b.hidden = false;
  const key = `cam:${next.lon.toFixed(5)},${next.lat.toFixed(5)}`;
  const warnAt = Math.min(800, Math.max(250, (state.pos.speed ?? 15) * 15));
  if (d > 0 && d <= warnAt && !state.announced.has(key)) {
    state.announced.add(key);
    speak(`Flitser over ${spokenDist(d)}${next.max ? `. Maximaal ${next.max}` : ''}.`, false, 'info');
  }
}
map.on('moveend', () => { if (cfg.cams && !state.route) loadCams(); });

/* ---------- Onderpaneel in- en uitklappen ---------- */
function setSheetMin(on) {
  document.body.classList.toggle('sheet-min', on);
  $('grab').setAttribute('aria-expanded', String(!on));
  setTimeout(() => { syncSheetHeight(); fitRoutes(); }, 220);
}
(() => {
  const grab = $('grab'), sheet = $('sheet');
  let y0 = null, dy = 0, moved = false;
  const start = (y) => { y0 = y; dy = 0; moved = false; sheet.classList.add('dragging'); };
  const move = (y) => {
    if (y0 == null) return;
    dy = y - y0; if (Math.abs(dy) > 6) moved = true;
    const min = document.body.classList.contains('sheet-min');
    sheet.style.transform = `translateY(${min ? Math.min(0, dy) * 0.4 : Math.max(0, dy)}px)`;
  };
  const end = () => {
    if (y0 == null) return;
    sheet.classList.remove('dragging'); sheet.style.transform = '';
    const min = document.body.classList.contains('sheet-min');
    if (!moved) setSheetMin(!min);
    else if (!min && dy > 50) setSheetMin(true);
    else if (min && dy < -30) setSheetMin(false);
    y0 = null;
  };
  grab.addEventListener('touchstart', (e) => start(e.touches[0].clientY), { passive: true });
  grab.addEventListener('touchmove', (e) => { move(e.touches[0].clientY); e.preventDefault(); }, { passive: false });
  grab.addEventListener('touchend', (e) => { e.preventDefault(); end(); }); // geen extra muisklik na een tik
  grab.addEventListener('mousedown', (e) => { start(e.clientY); const mm = (ev) => move(ev.clientY);
    const mu = () => { end(); removeEventListener('mousemove', mm); removeEventListener('mouseup', mu); };
    addEventListener('mousemove', mm); addEventListener('mouseup', mu); });
  grab.addEventListener('click', (e) => { if (e.detail === 0) setSheetMin(!document.body.classList.contains('sheet-min')); }); // toetsenbord
})();

/* ---------- Start ---------- */
// Knoppen en meldingen schuiven mee met de hoogte van het onderpaneel.
function syncSheetHeight() {
  const sh = $('sheet');
  const h = sh.hidden ? 0 : Math.round(sh.getBoundingClientRect().height - parseFloat(getComputedStyle(sh).paddingBottom || 0));
  document.documentElement.style.setProperty('--sheet-h', `${Math.max(0, h)}px`);
  // Te weinig ruimte boven het paneel? Zet de knoppen naast elkaar.
  const top = document.body.classList.contains('navigating') ? $('navBar') : $('planBar');
  const free = innerHeight - h - top.getBoundingClientRect().bottom;
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1;
  const nav = document.body.classList.contains('navigating');
  const tooLow = free < (2 * 62 + 30) * z;
  // Plannen: knoppen naast elkaar, of even weg als ook dat niet past. Navigeren: onder elkaar, alleen spraak en positie.
  $('fabs').classList.toggle('row', !nav && tooLow);
  $('fabs').classList.toggle('gone', !nav && free < 78 * z);
  $('fabs').classList.toggle('compact', nav && tooLow);
}
if ('ResizeObserver' in window) new ResizeObserver(syncSheetHeight).observe($('sheet'));
new MutationObserver(syncSheetHeight).observe($('sheet'), { attributes: true, attributeFilter: ['hidden'] });
renderChips(); renderVoice(); renderCams(); renderLoad(); renderDrive(); showSheet('none'); setGps('zoeken'); applyLook();
startGps();
if (DEMO) toast(`Demomodus: GPS wordt gesimuleerd vanaf Utrecht${DEMO_SPEEDUP > 1 ? ` (${DEMO_SPEEDUP}x sneller)` : ''}.`, 5000);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
