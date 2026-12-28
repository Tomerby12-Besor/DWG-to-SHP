// Shapefile -> DWG/DXF engine (browser + Node). No DOM access; proj4 and acad-ts are passed in by the caller.
import { bounds, guessCrs } from './convert.js';

// ---------- ZIP reader (stored + deflate) ----------
const CP862 = [...'אבגדהוזחטיךכלםמןנסעףפץצקרשת'];
function zipName(b, utf8) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { if (utf8) return new TextDecoder().decode(b); }
  return Array.from(b, c => c < 128 ? String.fromCharCode(c) : CP862[c - 128] || '_').join(''); // Windows Hebrew ZIP
}
async function inflate(u8) {
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}
export async function readZip(u8, want = () => true) { // -> [{name, data}]
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('קובץ ה-ZIP פגום');
  const n = v.getUint16(e + 10, true);
  let o = v.getUint32(e + 16, true);
  if (o === 0xFFFFFFFF || n === 0xFFFF) throw new Error('קובץ ZIP גדול מדי (ZIP64). חלצו אותו וגררו את הקבצים עצמם');
  const out = [];
  for (let i = 0; i < n; i++) {
    if (v.getUint32(o, true) !== 0x02014b50) throw new Error('קובץ ה-ZIP פגום');
    const flag = v.getUint16(o + 8, true), method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true);
    const nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true), lo = v.getUint32(o + 42, true);
    const name = zipName(u8.subarray(o + 46, o + 46 + nl), flag & 0x800);
    o += 46 + nl + xl + cl;
    if (name.endsWith('/') || !want(name)) continue;
    if (flag & 1) throw new Error('קובץ ה-ZIP מוגן בסיסמה');
    const s = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = u8.subarray(s, s + size);
    if (method !== 0 && method !== 8) throw new Error('שיטת דחיסה לא נתמכת ב-ZIP');
    out.push({ name, data: method ? await inflate(raw) : raw });
  }
  return out;
}

// ---------- SHP ----------
const GEOM = { 1: 'point', 3: 'line', 5: 'polygon', 8: 'multipoint' };
export function parseShp(u8) { // -> {kind, hasZ, recs:[{parts:[[x,y,z?]...]}|null], bad}
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 100 || v.getInt32(0) !== 9994) throw new Error('הקובץ אינו SHP תקין');
  const ht = v.getInt32(32, true), recs = [];
  let bad = 0, o = 100;
  while (o + 12 <= u8.length) {
    const len = v.getInt32(o + 4) * 2, s = o + 8, end = s + len;
    if (len < 4 || end > u8.length) { bad++; break; } // truncated file
    const t = v.getInt32(s, true), base = t % 10, z = t >= 11 && t <= 18;
    o = end;
    if (t === 0) { recs.push(null); continue; }
    if (!GEOM[base] || t > 28) { bad++; recs.push(null); continue; }
    const P = (at, zat) => {
      const p = [v.getFloat64(at, true), v.getFloat64(at + 8, true)];
      if (z) { const h = v.getFloat64(zat, true); p.push(isFinite(h) && h > -1e38 ? h : 0); }
      return p;
    };
    try {
      if (base === 1) { recs.push({ parts: [[P(s + 4, s + 20)]] }); continue; }
      const multi = base === 8, np = multi ? 1 : v.getInt32(s + 36, true), n = v.getInt32(s + (multi ? 36 : 40), true);
      const xy = multi ? s + 40 : s + 44 + 4 * np, zo = xy + 16 * n + 16, idx = [];
      for (let i = 0; i < np; i++) idx.push(multi ? 0 : v.getInt32(s + 44 + 4 * i, true));
      const parts = idx.map((a, i) => { const r = []; for (let k = a; k < (idx[i + 1] ?? n); k++) r.push(P(xy + 16 * k, zo + 8 * k)); return r; });
      recs.push({ parts });
    } catch { bad++; recs.push(null); }
  }
  for (const r of recs) if (r) {
    r.parts = r.parts.map(p => p.filter(q => isFinite(q[0]) && isFinite(q[1]))).filter(p => p.length);
  }
  return { kind: GEOM[ht % 10] || null, hasZ: ht >= 11 && ht <= 18, recs, bad };
}

// ---------- DBF ----------
function dbfEncoding(u8, cpg) {
  const c = String(cpg || '').trim().toLowerCase();
  if (/utf-?8|65001/.test(c)) return 'utf-8';
  const m = c.match(/(125\d|8859-?\d+)/);
  if (m) return m[1].startsWith('125') ? 'windows-' + m[1] : 'iso-' + m[1].replace(/^8859-?/, '8859-');
  try { new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(new DataView(u8.buffer, u8.byteOffset).getUint16(8, true))); return 'utf-8'; }
  catch { return 'windows-1255'; }
}
export function parseDbf(u8, cpg) { // -> {fields:[{name,type}], rows:[{..}], encoding}
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = v.getUint32(4, true), h = v.getUint16(8, true), rl = v.getUint16(10, true);
  const encoding = dbfEncoding(u8, cpg);
  let dec; try { dec = new TextDecoder(encoding); } catch { dec = new TextDecoder('windows-1255'); }
  const cut = b => { const i = b.indexOf(0); return i < 0 ? b : b.subarray(0, i); };
  const fields = [];
  for (let o = 32, p = 1; o + 32 <= h && u8[o] !== 0x0D; o += 32) {
    const type = String.fromCharCode(u8[o + 11]), len = type === 'C' ? u8[o + 16] + 256 * u8[o + 17] : u8[o + 16];
    // a C field never has decimals; some writers use that byte as the high length byte
    fields.push({ name: dec.decode(cut(u8.subarray(o, o + 11))).trim(), type, len, p }); p += len;
  }
  const rows = [];
  for (let i = 0; i < n; i++) {
    const s = h + i * rl; if (s + rl > u8.length + 1) break;
    const r = {};
    for (const f of fields) {
      const raw = dec.decode(cut(u8.subarray(s + f.p, s + f.p + f.len))).trim();
      if (f.type === 'N' || f.type === 'F') { const x = raw === '' ? NaN : Number(raw); r[f.name] = isFinite(x) ? x : null; }
      else if (f.type === 'D' && /^\d{8}$/.test(raw)) r[f.name] = `${raw.slice(6)}/${raw.slice(4, 6)}/${raw.slice(0, 4)}`;
      else r[f.name] = raw;
    }
    rows.push(r);
  }
  return { fields: fields.map(({ name, type }) => ({ name, type })), rows, encoding };
}

// ---------- coordinate systems ----------
// Datum shifts follow EPSG "Israel 1993 to WGS 84 (2)" (0.5 m); the old grid is chained through "Palestine 1923 to Israel 1993 (1)" (1.5 m).
export const CRS_DEFS = {
  itm: '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +towgs84=23.772,17.49,17.859,-0.3132,-1.85274,1.67299,-5.4262 +units=m +no_defs',
  ics: '+proj=cass +lat_0=31.73409694444445 +lon_0=35.21208055555556 +x_0=170251.555 +y_0=126867.909 +a=6378300.789 +b=6356566.435 +towgs84=-157.228,-104.5105,242.8563,-0.3132,-1.85274,1.67299,-5.4262 +units=m +no_defs',
  cs: '+proj=cass +lat_0=31.73409694444445 +lon_0=35.21208055555556 +x_0=170251.555 +y_0=1126867.909 +a=6378300.789 +b=6356566.435 +towgs84=-157.228,-104.5105,242.8563,-0.3132,-1.85274,1.67299,-5.4262 +units=m +no_defs',
  wgs: '+proj=longlat +datum=WGS84 +no_defs',
  merc: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs'
};
export const CRS_NAMES = { itm: 'רשת ישראל החדשה', ics: 'רשת ישראל הישנה', cs: 'רשת ישראל הישנה (Israeli CS)', wgs: 'WGS84', merc: 'Web Mercator' };
export function detectPrj(wkt) { // -> {id, name, def} | null
  wkt = String(wkt || '').replace(/^\uFEFF/, '').trim();
  if (!/^(PROJ|GEOG|COMPD)/i.test(wkt)) return null;
  const name = (wkt.match(/"([^"]*)"/) || [])[1] || '?';
  const mk = id => ({ id, name: CRS_NAMES[id], def: CRS_DEFS[id] });
  if (/^GEOG/i.test(wkt)) return /WGS[_ ]?(19)?84/i.test(name) ? mk('wgs') : { id: 'other', name, def: wkt };
  if (/israel.*TM/i.test(name)) return mk('itm');
  if (/cassini/i.test(wkt) && /palestine|israel/i.test(wkt)) return mk(/126867\.9/.test(wkt) && /1126867\.9/.test(wkt) ? 'cs' : 'ics');
  if (/web_?mercator|pseudo.?mercator/i.test(name)) return mk('merc');
  return { id: 'other', name, def: wkt };
}

// ---------- group loose files into datasets ----------
const EXT = /\.(shp|dbf|prj|cpg)$/i;
export const isShpPart = n => EXT.test(n) && !/(^|\/)(__MACOSX\/|\._)/.test(n);
export function loadSets(files) { // [{name, data}] -> {sets, problems}
  const g = new Map(), problems = [];
  for (const f of files) {
    if (!isShpPart(f.name)) continue;
    const ext = f.name.match(EXT)[1].toLowerCase(), stem = f.name.replace(EXT, '');
    const k = stem.toLowerCase();
    if (!g.has(k)) g.set(k, { name: stem.split(/[\\/]/).pop() });
    g.get(k)[ext] = f.data;
  }
  const sets = [], txt = d => d ? new TextDecoder().decode(d) : '';
  for (const s of g.values()) {
    if (!s.shp) { problems.push(`${s.name}: חסר קובץ SHP`); continue; }
    try {
      const shp = parseShp(s.shp);
      if (!shp.kind) { problems.push(`${s.name}: סוג גאומטריה לא נתמך`); continue; }
      let dbf = { fields: [], rows: [], encoding: '' };
      if (s.dbf) { try { dbf = parseDbf(s.dbf, txt(s.cpg)); } catch { problems.push(`${s.name}: קובץ ה-DBF לא נקרא, נקלטה רק הגאומטריה`); } }
      else problems.push(`${s.name}: אין קובץ DBF, נקלטה רק הגאומטריה`);
      if (shp.bad) problems.push(`${s.name}: ${shp.bad} רשומות פגומות או לא נתמכות`);
      let crs = detectPrj(txt(s.prj)), guessed = false;
      if (!crs) {
        const id = guessCrs(bounds(shp.recs.filter(Boolean).map(r => ({ geom: 'polygon', coords: r.parts }))));
        if (id) { crs = { id, name: CRS_NAMES[id], def: CRS_DEFS[id] }; guessed = true; }
      }
      const has = n => dbf.fields.some(f => f.name === n);
      sets.push({ name: s.name, ...shp, ...dbf, crs, guessed, ours: has('LAYER') && has('ETYPE') && has('HANDLE') }); // "ours" = exported by this tool
    } catch (e) { problems.push(`${s.name}: ${e.message}`); }
  }
  return { sets, problems };
}

// ---------- datasets -> features (same shape the DWG->SHP side uses, plus props) ----------
export const cadLayer = s => String(s ?? '').replace(/[<>\/\\":;?*|=,`\u0000-\u001f]+/g, '_').trim().slice(0, 200) || '0';
const PAL = [5, 1, 3, 6, 4, 30, 2, 94, 200, 40, 150, 12];
const area = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]); return a / 2; };
function inside(rings) { // a point inside the polygon: middle of the widest span on a horizontal scan line
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  let best = null, w = -1;
  for (const k of [0.5, 0.37, 0.63]) {
    const y = y0 + (y1 - y0) * k, xs = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[j], b = r[i]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  }
  return best || rings[0][0];
}
function midLine(c) {
  let L = 0; for (let i = 1; i < c.length; i++) L += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
  let d = L / 2;
  for (let i = 1; i < c.length; i++) {
    const dx = c[i][0] - c[i - 1][0], dy = c[i][1] - c[i - 1][1], s = Math.hypot(dx, dy);
    if (s && d <= s) { let a = Math.atan2(dy, dx) * 180 / Math.PI; if (a > 90) a -= 180; if (a <= -90) a += 180; return { p: [c[i - 1][0] + dx * d / s, c[i - 1][1] + dy * d / s], a }; }
    d -= s;
  }
  return { p: c[0], a: 0 };
}

// opt: {target:'itm'|'ics'|'wgs'|'none', layerBy:'auto'|'file'|field, labelBy:''|field, labelH, elevBy:'auto'|field, proj4}
export function toFeatures(sets, opt = {}) {
  const feats = [], canon = new Map(), notes = [];
  const lay = s => { const n = cadLayer(s), k = n.toUpperCase(); if (!canon.has(k)) canon.set(k, n); return canon.get(k); }; // CAD layer names ignore case
  const target = opt.target || 'none';
  sets.forEach(s => {
    const names = new Set(s.fields.map(f => f.name));
    const lf = !opt.layerBy || opt.layerBy === 'auto' ? (s.ours ? 'LAYER' : null) : (names.has(opt.layerBy) ? opt.layerBy : null);
    const ef = !opt.elevBy || opt.elevBy === 'auto' ? (!s.hasZ && names.has('ELEV') ? 'ELEV' : null) : (names.has(opt.elevBy) ? opt.elevBy : null);
    const isText = s.ours && names.has('TEXT') && names.has('HEIGHT');
    const lb = opt.labelBy && names.has(opt.labelBy) && !isText ? opt.labelBy : null;
    let tf = null;
    if (target !== 'none' && (!s.crs || s.crs.id !== target)) {
      if (!s.crs) notes.push(`${s.name}: מערכת הקואורדינטות לא ידועה, נשאר ללא הסבה`);
      else try { tf = opt.proj4(s.crs.def, CRS_DEFS[target]); tf.forward([35, 31]); } catch { tf = null; notes.push(`${s.name}: לא ניתן להסב מ-${s.crs.name}, נשאר ללא הסבה`); }
    }
    let lost = 0;
    s.recs.forEach((rec, i) => {
      if (!rec) return;
      const props = s.rows[i] || {};
      const h = ef && props[ef] !== '' && props[ef] != null && isFinite(Number(props[ef])) ? Number(props[ef]) : null;
      let ok = true;
      const parts = rec.parts.map(p => p.map(q => {
        const [x, y] = tf ? tf.forward([q[0], q[1]]) : q;
        if (!isFinite(x) || !isFinite(y)) ok = false;
        return [x, y, h ?? q[2] ?? 0];
      }));
      if (!ok || !parts.length) { lost++; return; }
      const layer = lay(lf && props[lf] !== '' && props[lf] != null ? props[lf] : s.name);
      const b = { layer, props, src: s.name, etype: s.ours ? props.ETYPE : '', color: s.ours && props.COLOR > 0 && props.COLOR < 256 ? props.COLOR : null };
      const label = (p, a) => {
        const t = lb && props[lb] != null ? String(props[lb]).replace(/\s+/g, ' ').trim() : '';
        if (t) feats.push({ ...b, geom: 'text', coords: [p[0], p[1], h ?? 0], text: t, height: opt.labelH || 2, angle: a, label: true });
      };
      if (s.kind === 'point' || s.kind === 'multipoint') {
        for (const p of parts.flat()) {
          if (isText) { if (props.TEXT) feats.push({ ...b, geom: 'text', coords: p, text: String(props.TEXT), height: props.HEIGHT || opt.labelH || 2, angle: props.ANGLE || 0 }); }
          else { feats.push({ ...b, geom: 'point', coords: p }); label(p, 0); }
        }
      } else if (s.kind === 'line') {
        const ls = parts.filter(p => p.length >= 2);
        for (const p of ls) feats.push({ ...b, geom: 'line', coords: p });
        if (lb && ls.length) { const m = midLine(ls.reduce((a, c) => c.length > a.length ? c : a)); label(m.p, m.a); }
      } else {
        const rs = parts.filter(r => r.length >= 4);
        if (!rs.length) return;
        feats.push({ ...b, geom: 'polygon', coords: rs });
        if (lb) { const big = rs.reduce((a, c) => Math.abs(area(c)) > Math.abs(area(a)) ? c : a); label(inside(rs.filter(r => r === big || Math.sign(area(r)) !== Math.sign(area(big)))), 0); }
      }
    });
    if (lost) notes.push(`${s.name}: ${lost} ישויות לא הוסבו`);
  });
  const layers = [...new Set(feats.map(f => f.layer))].map((name, i) => ({ name, i }));
  const tally = new Map();
  for (const f of feats) if (f.color) { const m = tally.get(f.layer) || new Map(); m.set(f.color, (m.get(f.color) || 0) + 1); tally.set(f.layer, m); }
  for (const l of layers) { const m = tally.get(l.name); l.color = m ? [...m].sort((a, b) => b[1] - a[1])[0][0] : PAL[l.i % PAL.length]; l.off = false; }
  return { features: feats, layers, notes, skipped: {} };
}

// The DWG->SHP side writes every closed shape twice (line + polygon). Drop the line copy so the DWG has one entity.
const ringKey = (l, r) => { let x = 0, y = 0; const n = r.length - 1; for (let i = 0; i < n; i++) { x += r[i][0]; y += r[i][1]; } return `${l}|${n}|${(x / n).toFixed(3)}|${(y / n).toFixed(3)}|${Math.abs(area(r)).toFixed(2)}`; };
export function dropTwins(feats) {
  const keys = new Set();
  for (const f of feats) if (f.geom === 'polygon' && f.etype) for (const r of f.coords) keys.add(ringKey(f.layer, r));
  return feats.filter(f => !(f.geom === 'line' && f.etype && f.coords.length > 3 && f.coords[0][0] === f.coords.at(-1)[0] && f.coords[0][1] === f.coords.at(-1)[1] && keys.has(ringKey(f.layer, f.coords))));
}

// ---------- DWG / DXF writer. A = acad-ts module ----------
export const VERSIONS = { 2018: 'AC1032', 2013: 'AC1027', 2010: 'AC1024' };
export function buildCad(A, feats, layers, { version = 2018, format = 'dwg', fill = false, metric = true } = {}) {
  const doc = new A.CadDocument();
  const H = doc.header, ms = doc.modelSpace, V = (x, y, z) => new A.XYZ(x, y, z || 0);
  H.version = A.ACadVersion[VERSIONS[version]];
  H.insUnits = metric ? A.UnitsType.Meters : A.UnitsType.Unitless;
  H.pointDisplayMode = 34; H.pointDisplaySize = -1; // visible points, 1% of screen
  const L = new Map(), col = new Map(layers.map(l => [l.name, l.color]));
  const layerOf = n => {
    if (!L.has(n)) { const l = doc.layers.tryGetValue(n) || new A.Layer(n); l.color = new A.Color(col.get(n) || 7); L.set(n, doc.layers.tryAdd(l)); }
    return L.get(n);
  };
  const st = new A.TextStyle('Hebrew'); st.filename = 'arial.ttf'; doc.textStyles.add(st);
  let n = 0;
  const put = (e, f) => { e.layer = layerOf(f.layer); if (f.color && f.color !== col.get(f.layer)) e.color = new A.Color(f.color); ms.entities.add(e); n++; };
  const child = (c, e) => { c.owner = e; c.layer = e.layer; c.color = e.color; doc._addCadObject(c); }; // acad-ts does not give vertices handles by itself
  const poly = (pts, closed, f) => {
    if (closed) pts = pts.slice(0, -1);
    const z = pts[0][2] || 0;
    let e;
    if (pts.every(p => (p[2] || 0) === z)) { e = new A.LwPolyline(pts.map(p => new A.LwPolylineVertex(new A.XY(p[0], p[1])))); e.elevation = z; }
    else {
      e = new A.Polyline3D(pts.map(p => { const v = new A.Vertex3D(V(p[0], p[1], p[2])); v.flags = A.VertexFlags.PolylineVertex3D; return v; }));
      e.isClosed = closed;
      put(e, f);
      for (const v of e.vertices) child(v, e);
      e.vertices.seqend = new A.Seqend(); child(e.vertices.seqend, e);
      return;
    }
    e.isClosed = closed;
    put(e, f);
  };
  const same = r => r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1] && (r[0][2] || 0) === (r.at(-1)[2] || 0);
  feats = dropTwins(feats);
  if (fill) for (const f of feats) if (f.geom === 'polygon') { // fills first, so they stay under the linework
    const h = new A.Hatch();
    h.pattern = A.HatchPattern.solid; h.isSolid = true; h.elevation = f.coords[0][0][2] || 0;
    h.transparency = new A.Transparency(60); h.seedPoints = [new A.XY(...inside(f.coords))];
    h.paths = f.coords.map(r => {
      const p = new A.HatchBoundaryPathPolyline(); p.isClosed = true; p.vertices = r.slice(0, -1).map(q => V(q[0], q[1], 0)); // z = bulge
      const path = new A.HatchBoundaryPath([p]); path.flags = A.BoundaryPathFlags.External; return path;
    });
    put(h, f);
  }
  for (const f of feats) {
    if (f.geom === 'polygon') for (const r of f.coords) poly(same(r) ? r : [...r, r[0]], true, f);
    else if (f.geom === 'line') poly(f.coords, f.coords.length > 3 && same(f.coords), f);
    else if (f.geom === 'point') put(new A.Point(V(...f.coords)), f);
    else {
      const t = new A.TextEntity(f.text.slice(0, 250));
      t.height = f.height; t.rotation = (f.angle || 0) * Math.PI / 180; t.insertPoint = V(...f.coords); t.style = st;
      if (f.label) { t.horizontalAlignment = A.TextHorizontalAlignment.Center; t.verticalAlignment = A.TextVerticalAlignmentType.Bottom; t.alignmentPoint = V(...f.coords); }
      put(t, f);
    }
  }
  const b = bounds(feats);
  if (isFinite(b[0])) {
    H.modelSpaceExtMin = V(b[0], b[1]); H.modelSpaceExtMax = V(b[2], b[3]);
    const vp = doc.vPorts?.tryGetValue('*Active');
    if (vp) { vp.center = new A.XY((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); vp.viewHeight = Math.max(b[3] - b[1], (b[2] - b[0]) / 1.8, 1e-3) * 1.1; }
  }
  if (format === 'dxf') {
    const out = [];
    A.DxfWriter.writeToStream({ write: s => { out.push(s); } }, doc, false);
    return { data: new TextEncoder().encode(out.join('')), count: n };
  }
  let size = 1 << 20; // start near the real size: every retry writes the whole drawing again
  for (const f of feats) size += 600 + 60 * (f.geom === 'polygon' ? f.coords.reduce((s, r) => s + r.length, 0) * 2 : f.geom === 'line' ? f.coords.length * (f.coords.some(p => p[2] !== f.coords[0][2]) ? 4 : 1) : 1);
  for (;;) {
    const buf = new Uint8Array(size);
    try { return { data: buf.slice(0, A.DwgWriter.writeToStream(buf, doc)), count: n }; }
    catch (e) { if (!(e instanceof A.DwgOutputBufferTooSmallError)) throw e; size *= 2; }
  }
}
