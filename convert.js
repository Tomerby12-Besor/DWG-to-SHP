// DWG/DXF -> Shapefile engine (browser + Node). Input: DwgDatabase from @mlightcad/libredwg-web.
const TAU = Math.PI * 2;
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [ // m * n
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const tr = (x, y) => [1, 0, 0, 1, x, y];
const rot = a => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const scl = (x, y) => [x, 0, 0, y, 0, 0];
const ap = (m, p) => [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]];
const ocs = e => (e && e.extrusionDirection && e.extrusionDirection.z < 0) ? scl(-1, 1) : I;
const mscale = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
const mangle = m => Math.atan2(m[1], m[0]);
const mflip = m => (m[0] * m[3] - m[1] * m[2]) < 0;

const ccwT = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
const segX = (a, b, c, d) => ccwT(a, c, d) !== ccwT(b, c, d) && ccwT(a, b, c) !== ccwT(a, b, d);

let TOL = 0.01; // max chord deviation in drawing units
const stepFor = (r, step) => Math.max(step, r > TOL ? 2 * Math.acos(1 - TOL / r) : Math.PI / 2);
function arcPts(cx, cy, r, a0, a1, step, ccw = true) {
  step = stepFor(r, step);
  // angles in radians, ccw sweep from a0 to a1 (or cw)
  let sw = ccw ? a1 - a0 : a0 - a1;
  while (sw <= 1e-12) sw += TAU;
  if (sw > TAU + 1e-9) sw = TAU;
  const n = Math.max(sw > Math.PI ? 4 : 2, Math.ceil(sw / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (ccw ? 1 : -1) * sw * i / n;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

function bulgePts(p1, p2, b, step) {
  if (!b || Math.abs(b) < 1e-9) return [p1];
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  if (Math.hypot(dx, dy) < 1e-12) return [p1];
  const th = 4 * Math.atan(b), f = (1 - b * b) / (4 * b);
  const cx = (p1.x + p2.x) / 2 - dy * f, cy = (p1.y + p2.y) / 2 + dx * f;
  const r = Math.hypot(p1.x - cx, p1.y - cy), a0 = Math.atan2(p1.y - cy, p1.x - cx);
  const n = Math.max(2, Math.ceil(Math.abs(th) / stepFor(r, step)));
  const out = [p1];
  for (let i = 1; i < n; i++) { const a = a0 + th * i / n; out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }); }
  return out;
}

function vertsWithBulge(vs, closed, step) {
  const out = [];
  for (let i = 0; i < vs.length; i++) {
    const a = vs[i], b = vs[i + 1] || (closed ? vs[0] : null);
    if (!b) { out.push({ x: a.x, y: a.y }); break; }
    out.push(...bulgePts(a, b, a.bulge, step));
  }
  if (closed && out.length) out.push({ ...out[0] });
  return out;
}

function ellipsePts(c, maj, ratio, t0, t1, step) {
  const R = Math.hypot(maj.x, maj.y);
  const mn = { x: -maj.y * ratio, y: maj.x * ratio };
  let sw = t1 - t0; while (sw <= 1e-12) sw += TAU; if (sw > TAU) sw = TAU;
  const n = Math.max(8, Math.ceil(sw / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + sw * i / n;
    out.push({ x: c.x + Math.cos(t) * maj.x + Math.sin(t) * mn.x, y: c.y + Math.cos(t) * maj.y + Math.sin(t) * mn.y });
  }
  return { pts: out, full: Math.abs(sw - TAU) < 1e-6, R };
}

function splinePts(e) {
  const cp = e.controlPoints || [], k = e.knots || [], d = e.degree || 3;
  if (cp.length > d && k.length >= cp.length + d + 1) {
    const w = e.weights && e.weights.length === cp.length ? e.weights : null;
    const lo = k[d], hi = k[cp.length];
    const n = Math.min(2000, Math.max(32, cp.length * 10));
    const out = [];
    for (let s = 0; s <= n; s++) {
      const u = lo + (hi - lo) * s / n;
      let span = d;
      while (span < cp.length - 1 && u >= k[span + 1]) span++;
      const P = [];
      for (let j = 0; j <= d; j++) {
        const q = cp[span - d + j], ww = w ? w[span - d + j] : 1;
        P.push([q.x * ww, q.y * ww, (q.z || 0) * ww, ww]);
      }
      for (let r = 1; r <= d; r++) for (let j = d; j >= r; j--) {
        const i = span - d + j, den = k[i + d - r + 1] - k[i];
        const a = den ? (u - k[i]) / den : 0;
        for (let c = 0; c < 4; c++) P[j][c] = (1 - a) * P[j - 1][c] + a * P[j][c];
      }
      const q = P[d];
      out.push({ x: q[0] / q[3], y: q[1] / q[3], z: q[2] / q[3] });
    }
    return out;
  }
  return (e.fitPoints || cp).map(p => ({ x: p.x, y: p.y, z: p.z || 0 }));
}

function hatchRings(h, step) {
  const rings = [];
  for (const p of h.boundaryPaths || []) {
    let pts = [];
    if (p.vertices) pts = vertsWithBulge(p.vertices, true, step);
    else for (const ed of p.edges || []) {
      let seg = [];
      if (ed.type === 1) seg = [ed.start, ed.end];
      else if (ed.type === 2) {
        const ccw = ed.isCCW !== false && ed.isCCW !== 0;
        seg = ccw ? arcPts(ed.center.x, ed.center.y, ed.radius, ed.startAngle, ed.endAngle, step, true)
          : arcPts(ed.center.x, ed.center.y, ed.radius, -ed.startAngle, -ed.endAngle, step, false);
      } else if (ed.type === 3) {
        const ccw = ed.isCCW !== false && ed.isCCW !== 0;
        seg = ccw ? ellipsePts(ed.center, ed.end, ed.lengthOfMinorAxis, ed.startAngle, ed.endAngle, step).pts
          : ellipsePts(ed.center, ed.end, ed.lengthOfMinorAxis, -ed.endAngle, -ed.startAngle, step).pts.reverse();
      } else if (ed.type === 4) seg = splinePts({ degree: ed.degree, controlPoints: ed.controlPoints, knots: ed.knots, fitPoints: ed.fitDatum });
      if (!seg.length) continue;
      if (pts.length) {
        const L = pts[pts.length - 1], a = seg[0], b = seg[seg.length - 1];
        if (Math.hypot(L.x - b.x, L.y - b.y) < Math.hypot(L.x - a.x, L.y - a.y)) seg = seg.slice().reverse();
      }
      pts.push(...seg);
    }
    if (pts.length >= 3) rings.push(pts);
  }
  return rings;
}

const MT = s => String(s || '')
  .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\P/g, ' ').replace(/\\[~]/g, ' ')
  .replace(/\\[ACcFfHhQqTtWw][^;\\{}]*;/g, '').replace(/\\S([^;]*);/g, (_, x) => x.replace(/[#^]/, '/'))
  .replace(/\\[LlOoKkNn]/g, '').replace(/\\([\\{}])/g, '$1').replace(/[{}]/g, '')
  .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '')
  .replace(/\s+/g, ' ').trim();

// mojibake fix: text read as latin-1 that is really Windows-1255 Hebrew
let dec1255 = null;
function fixHeb(s) {
  if (!s || /[֐-׿]/.test(s) || !/[à-ú]/.test(s) || /[^\u0000-ÿ]/.test(s)) return s;
  try {
    dec1255 = dec1255 || new TextDecoder('windows-1255');
    return dec1255.decode(Uint8Array.from(s, ch => ch.charCodeAt(0)));
  } catch { return s; }
}


export function extract(db, opt = {}) {
  const step = (opt.arcDeg || 5) * Math.PI / 180;
  TOL = opt.tol || 0.01;
  const explode = opt.explode !== false;
  const fix = opt.fixHebrew !== false;
  const layers = new Map();
  for (const l of db.tables?.LAYER?.entries || []) layers.set(l.name, l);
  const blocks = new Map(), byHandle = new Map();
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) { blocks.set(b.name, b); byHandle.set(b.handle, b); }
  const ms = [...blocks.values()].find(b => /^\*model_space$/i.test(b.name));
  const msH = ms ? ms.handle : null;
  const top = msH ? db.entities.filter(e => e.ownerBlockRecordSoftId === msH) : db.entities;
  const feats = [], skipped = {};
  const T = s => fix ? fixHeb(s) : s;

  function color(e, ctx) {
    let c = e.colorIndex;
    if (c === 256 || c == null) c = layers.get(ctx.layer)?.colorIndex ?? 7;
    else if (c === 0) c = ctx.color ?? 7;
    return Math.abs(c);
  }
  function add(e, ctx, geom, coords, extra = {}) {
    feats.push({
      geom, coords, layer: T(ctx.layer), etype: e.type, handle: e.handle || '',
      color: color(e, ctx), ltype: e.lineType || '', block: T(ctx.block || ''), ...extra
    });
  }
  const line = (e, ctx, M, pts, closed) => {
    const c = pts.map(p => ap(M, p));
    if (c.length >= 2) add(e, ctx, 'line', c, { elev: pts[0].z ?? e.elevation ?? 0 });
    if (closed && c.length >= 4) add(e, ctx, 'polygon', [c], { elev: pts[0].z ?? e.elevation ?? 0 });
  };
  const text = (e, ctx, M, p, str, h, ang, tag = '') => {
    const s = T(MT(str));
    if (!s) return;
    const sc = mscale(M);
    add(e, ctx, 'text', ap(M, p), { text: s, height: (h || 0) * sc, angle: ((ang + mangle(M)) * 180 / Math.PI % 360 + 360) % 360, tag: T(tag) });
  };

  function walk(e, ctx, M, depth) {
    if (e.isVisible === false && opt.skipHidden) return;
    const lname = (e.layer === '0' && ctx.inBlock) ? ctx.layer : e.layer;
    const c = { ...ctx, layer: lname };
    const t = e.type;
    const O = mul(M, ocs(e));
    switch (t) {
      case 'LINE': line(e, c, M, [e.startPoint, e.endPoint], false); break;
      case 'POINT': add(e, c, 'point', ap(M, e.position), { elev: e.position.z || 0 }); break;
      case 'LWPOLYLINE': {
        const v = e.vertices || [];
        const closed = !!(e.flag & 512) || (v.length > 2 && v[0].x === v[v.length - 1].x && v[0].y === v[v.length - 1].y);
        const vv = (e.flag & 512) ? v : (closed ? v.slice(0, -1) : v);
        const pts = vertsWithBulge(vv, closed, step).map(p => ({ ...p, z: e.elevation || 0 }));
        line(e, c, O, pts, closed); break;
      }
      case 'POLYLINE2D': case 'POLYLINE3D': case 'POLYLINE': {
        const f = e.flag || 0;
        if (f & 16) { skipped['POLYLINE MESH'] = (skipped['POLYLINE MESH'] || 0) + 1; break; }
        if (f & 64) { // polyface
          const vs = e.vertices.filter(v => (v.flag & 64)), fs = e.vertices.filter(v => (v.flag & 128) && !(v.flag & 64));
          for (const fc of fs) {
            const ids = [fc.polyfaceIndex0, fc.polyfaceIndex1, fc.polyfaceIndex2, fc.polyfaceIndex3].map(i => Math.abs(i || 0)).filter(i => i > 0);
            const r = ids.map(i => vs[i - 1]).filter(Boolean).map(p => ap(M, p));
            if (r.length >= 3) { r.push(r[0]); add(e, c, 'polygon', [r], { elev: 0 }); }
          }
          break;
        }
        const closed = !!(f & 1);
        const vs = (e.vertices || []).filter(v => !(v.flag & 16)); // skip spline frame ctrl pts
        const pts = t === 'POLYLINE3D' ? vs.map(v => ({ x: v.x, y: v.y, z: v.z })) : vertsWithBulge(vs, closed, step).map(p => ({ ...p, z: e.elevation || 0 }));
        if (t === 'POLYLINE3D' && closed && pts.length) pts.push({ ...pts[0] });
        line(e, c, t === 'POLYLINE3D' ? M : O, pts, closed); break;
      }
      case 'ARC': line(e, c, O, arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle, step).map(p => ({ ...p, z: e.center.z || 0 })), false); break;
      case 'CIRCLE': line(e, c, O, arcPts(e.center.x, e.center.y, e.radius, 0, TAU, step).map(p => ({ ...p, z: e.center.z || 0 })), true); break;
      case 'ELLIPSE': {
        const r = ellipsePts(e.center, e.majorAxisEndPoint, e.axisRatio, e.startAngle, e.endAngle, step);
        line(e, c, O, r.pts.map(p => ({ ...p, z: e.center.z || 0 })), r.full); break;
      }
      case 'SPLINE': {
        const pts = splinePts(e);
        const closed = !!(e.flag & 1) && pts.length > 3;
        if (closed) { const a = pts[0], b = pts[pts.length - 1]; if (a.x !== b.x || a.y !== b.y) pts.push({ ...a }); }
        line(e, c, M, pts, closed); break;
      }
      case 'SOLID': case 'TRACE': case '3DFACE': {
        let k = [e.corner1, e.corner2, e.corner3, e.corner4];
        if (t !== '3DFACE' && e.corner4 && segX(e.corner2, e.corner3, e.corner4, e.corner1)) k = [e.corner1, e.corner2, e.corner4, e.corner3];
        const r = [];
        for (const p of k) { if (!p) continue; const q = ap(t === '3DFACE' ? M : O, p); const L = r[r.length - 1]; if (!L || L[0] !== q[0] || L[1] !== q[1]) r.push(q); }
        if (r.length >= 3) { r.push(r[0]); add(e, c, 'polygon', [r], { elev: k[0].z || e.elevation || 0 }); }
        break;
      }
      case 'HATCH': {
        const rings = hatchRings(e, step).map(r => r.map(p => ap(O, p)));
        if (rings.length) add(e, c, 'polygon', rings, { elev: e.elevation || 0, pattern: e.patternName || '' });
        break;
      }
      case 'TEXT': {
        const p = (e.halign || e.valign) && e.endPoint && (e.endPoint.x || e.endPoint.y) ? e.endPoint : e.startPoint;
        text(e, c, O, p, e.text, e.textHeight, e.rotation || 0); break;
      }
      case 'MTEXT': {
        const ang = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : (e.rotation || 0);
        text(e, c, M, e.insertionPoint, e.text, e.textHeight, ang); break;
      }
      case 'ATTRIB': {
        const tx = e.text || {};
        if (!(e.flags & 1)) text(e, c, O, tx.startPoint || e.startPoint, tx.text ?? e.text, tx.textHeight, tx.rotation || 0, e.tag);
        break;
      }
      case 'INSERT': case 'MINSERT': {
        const b = blocks.get(e.name);
        const base = b?.basePoint || { x: 0, y: 0 };
        const attrs = (e.attribs || []).map(a => `${a.tag}=${MT(a.text?.text ?? a.text)}`).join('; ');
        if (!explode || !b || depth > 12) {
          add(e, c, 'point', ap(O, e.insertionPoint), { elev: e.insertionPoint.z || 0, block: T(e.name), text: T(attrs), angle: ((e.rotation || 0) * 180 / Math.PI + 360) % 360 });
        } else {
          const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
          for (let ci = 0; ci < cols; ci++) for (let ri = 0; ri < rows; ri++) {
            const Mi = mul(O, mul(tr(e.insertionPoint.x, e.insertionPoint.y), mul(rot(e.rotation || 0),
              mul(tr(ci * (e.columnSpacing || 0), ri * (e.rowSpacing || 0)), mul(scl(e.xScale || 1, e.yScale || 1), tr(-base.x, -base.y))))));
            const cc = { layer: c.layer, color: color(e, c), block: ctx.block || e.name, inBlock: true };
            for (const s of b.entities || []) walk(s, cc, Mi, depth + 1);
          }
        }
        for (const a of e.attribs || []) walk(a, c, M, depth + 1);
        break;
      }
      case 'MLINE': {
        const vs = (e.vertices || []).map(v => v.vertex || v.position || v).filter(p => p && p.x != null);
        if (vs.length >= 2) line(e, c, M, vs, !!(e.flags & 2) || !!(e.flag & 2));
        break;
      }
      default: skipped[t] = (skipped[t] || 0) + 1;
    }
  }
  for (const e of top) {
    if (e.type === 'ATTRIB') continue; // handled with its INSERT
    walk(e, { layer: e.layer, color: 7, block: '', inBlock: false }, I, 0);
  }
  return { features: feats, skipped, layers: [...layers.values()].map(l => ({ name: T(l.name), raw: l.name, color: Math.abs(l.colorIndex ?? 7), off: !!l.off || !!l.frozen })) };
}

// ---------- Shapefile writer ----------
const enc = new TextEncoder();
function cutUtf8(s, max) {
  let b = enc.encode(s);
  if (b.length <= max) return b;
  let n = max; while (n > 0 && (b[n] & 0xC0) === 0x80) n--;
  return b.slice(0, n);
}

const area = r => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; };
const inRing = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
function orient(rings) {
  const rs = rings.map(r => { const q = r.slice(); const a = q[0], b = q[q.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) q.push(a); return q; })
    .filter(r => r.length >= 4).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  return rs.map((r, i) => {
    let depth = 0;
    for (let j = 0; j < i; j++) if (inRing(r[0], rs[j])) depth++;
    const hole = depth % 2 === 1, a = area(r);
    return (hole ? a < 0 : a > 0) ? r.slice().reverse() : r; // outer CW (a<0), hole CCW (a>0)
  });
}

export function writeShp(type, feats, fields) {
  // type: 1 point, 3 polyline, 5 polygon
  const recs = feats.map(f => {
    if (type === 1) { const b = new ArrayBuffer(20), v = new DataView(b); v.setInt32(0, 1, true); v.setFloat64(4, f.coords[0], true); v.setFloat64(12, f.coords[1], true); return { b, box: [f.coords[0], f.coords[1], f.coords[0], f.coords[1]] }; }
    const parts = type === 5 ? orient(f.coords) : [f.coords];
    const np = parts.reduce((s, p) => s + p.length, 0);
    const b = new ArrayBuffer(44 + 4 * parts.length + 16 * np), v = new DataView(b);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of parts) for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    v.setInt32(0, type, true); [x0, y0, x1, y1].forEach((n, i) => v.setFloat64(4 + 8 * i, n, true));
    v.setInt32(36, parts.length, true); v.setInt32(40, np, true);
    let o = 44, k = 0;
    for (const p of parts) { v.setInt32(o, k, true); o += 4; k += p.length; }
    for (const p of parts) for (const [x, y] of p) { v.setFloat64(o, x, true); v.setFloat64(o + 8, y, true); o += 16; }
    return { b, box: [x0, y0, x1, y1] };
  });
  const box = recs.reduce((a, r) => [Math.min(a[0], r.box[0]), Math.min(a[1], r.box[1]), Math.max(a[2], r.box[2]), Math.max(a[3], r.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  if (!recs.length) box.fill(0);
  const shpLen = 100 + recs.reduce((s, r) => s + 8 + r.b.byteLength, 0);
  const shp = new Uint8Array(shpLen), shx = new Uint8Array(100 + 8 * recs.length);
  const hdr = (u8, len) => { const v = new DataView(u8.buffer); v.setInt32(0, 9994); v.setInt32(24, len / 2); v.setInt32(28, 1000, true); v.setInt32(32, type, true); box.forEach((n, i) => v.setFloat64(36 + 8 * i, n, true)); };
  hdr(shp, shpLen); hdr(shx, shx.length);
  const sv = new DataView(shp.buffer), xv = new DataView(shx.buffer);
  let o = 100;
  recs.forEach((r, i) => {
    xv.setInt32(100 + 8 * i, o / 2); xv.setInt32(104 + 8 * i, r.b.byteLength / 2);
    sv.setInt32(o, i + 1); sv.setInt32(o + 4, r.b.byteLength / 2); shp.set(new Uint8Array(r.b), o + 8); o += 8 + r.b.byteLength;
  });
  return { shp, shx, dbf: writeDbf(feats, fields) };
}

export function writeDbf(rows, fields) {
  // fields: [{name, type:'C'|'N', len, dec, get}]
  const recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const hLen = 32 + 32 * fields.length + 1;
  const u8 = new Uint8Array(hLen + recLen * rows.length + 1);
  const v = new DataView(u8.buffer);
  const d = new Date();
  u8[0] = 3; u8[1] = d.getFullYear() - 1900; u8[2] = d.getMonth() + 1; u8[3] = d.getDate();
  v.setUint32(4, rows.length, true); v.setUint16(8, hLen, true); v.setUint16(10, recLen, true);
  fields.forEach((f, i) => {
    const o = 32 + 32 * i;
    u8.set(enc.encode(f.name.slice(0, 10)), o);
    u8[o + 11] = f.type.charCodeAt(0); u8[o + 16] = f.len; u8[o + 17] = f.dec || 0;
  });
  u8[hLen - 1] = 0x0D;
  let o = hLen;
  for (const r of rows) {
    u8[o++] = 0x20;
    for (const f of fields) {
      u8.fill(0x20, o, o + f.len);
      let val = f.get(r);
      if (f.type === 'N') {
        let s = (val == null || !isFinite(val)) ? '' : Number(val).toFixed(f.dec || 0);
        if (s.length > f.len) s = Number(val).toExponential(Math.max(0, f.len - 7));
        u8.set(enc.encode(s.slice(0, f.len)), o + f.len - Math.min(s.length, f.len));
      } else u8.set(cutUtf8(String(val ?? ''), f.len), o);
      o += f.len;
    }
  }
  u8[o] = 0x1A;
  return u8;
}

export const PRJ = {
  itm: 'PROJCS["Israel_TM_Grid",GEOGCS["GCS_Israel",DATUM["D_Israel",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",219529.584],PARAMETER["False_Northing",626907.39],PARAMETER["Central_Meridian",35.20451694444445],PARAMETER["Scale_Factor",1.0000067],PARAMETER["Latitude_Of_Origin",31.73439361111111],UNIT["Meter",1.0]]',
  ics: 'PROJCS["Palestine_1923_Palestine_Grid",GEOGCS["GCS_Palestine_1923",DATUM["D_Palestine_1923",SPHEROID["Clarke_1880_Benoit",6378300.789,293.4663155389811]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Cassini"],PARAMETER["False_Easting",170251.555],PARAMETER["False_Northing",126867.909],PARAMETER["Central_Meridian",35.21208055555556],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",31.73409694444445],UNIT["Meter",1.0]]',
  wgs: 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]',
  none: ''
};

const lenOf = c => { let s = 0; for (let i = 1; i < c.length; i++) s += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); return s; };
const areaOf = rs => { const o = orient(rs); return o.reduce((s, r) => s - area(r), 0); };

const BASE = [
  { name: 'LAYER', type: 'C', len: 120, get: f => f.layer },
  { name: 'ETYPE', type: 'C', len: 16, get: f => f.etype },
  { name: 'HANDLE', type: 'C', len: 16, get: f => f.handle },
  { name: 'COLOR', type: 'N', len: 4, get: f => f.color },
  { name: 'LTYPE', type: 'C', len: 40, get: f => f.ltype },
  { name: 'BLOCK', type: 'C', len: 120, get: f => f.block }
];
const ELEV = { name: 'ELEV', type: 'N', len: 16, dec: 3, get: f => f.elev };
export const SCHEMA = {
  points: { t: 1, fields: [...BASE, ELEV, { name: 'ANGLE', type: 'N', len: 10, dec: 2, get: f => f.angle }, { name: 'ATTRIBS', type: 'C', len: 254, get: f => f.etype === 'INSERT' ? f.text : '' }] },
  lines: { t: 3, fields: [...BASE, ELEV, { name: 'LENGTH', type: 'N', len: 18, dec: 3, get: f => lenOf(f.coords) }] },
  polygons: { t: 5, fields: [...BASE, ELEV, { name: 'PATTERN', type: 'C', len: 40, get: f => f.pattern || '' }, { name: 'AREA', type: 'N', len: 18, dec: 3, get: f => areaOf(f.coords) }] },
  text: { t: 1, fields: [...BASE, { name: 'TEXT', type: 'C', len: 254, get: f => f.text }, { name: 'TAG', type: 'C', len: 40, get: f => f.tag }, { name: 'HEIGHT', type: 'N', len: 12, dec: 3, get: f => f.height }, { name: 'ANGLE', type: 'N', len: 10, dec: 2, get: f => f.angle }] }
};
const KIND = { point: 'points', line: 'lines', polygon: 'polygons', text: 'text' };

export const safeName = s => (String(s).replace(/[\\/:*?"<>|\s.,;'`#%&()[\]{}+=!@$^~]+/g, '_').replace(/^_+|_+$/g, '') || 'layer').slice(0, 60);

// returns [{name, kind, count, files:{ext: Uint8Array|string}}]
export function buildSets(features, { base = 'drawing', split = 'type', prj = 'itm', kinds = ['points', 'lines', 'polygons', 'text'] } = {}) {
  const groups = new Map();
  for (const f of features) {
    const k = KIND[f.geom];
    if (!kinds.includes(k)) continue;
    const key = split === 'layer' ? `${safeName(f.layer)}_${k}` : `${safeName(base)}_${k}`;
    if (!groups.has(key)) groups.set(key, { kind: k, items: [] });
    groups.get(key).items.push(f);
  }
  const used = new Set();
  return [...groups].map(([name, g]) => {
    let n = name, i = 2; while (used.has(n.toLowerCase())) n = `${name}_${i++}`; used.add(n.toLowerCase());
    const s = SCHEMA[g.kind];
    const w = writeShp(s.t, g.items, s.fields);
    const files = { shp: w.shp, shx: w.shx, dbf: w.dbf, cpg: 'UTF-8' };
    if (PRJ[prj]) files.prj = PRJ[prj];
    return { name: n, kind: g.kind, count: g.items.length, files };
  });
}

export function bounds(features) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  const f1 = ([x, y]) => { if (!isFinite(x) || !isFinite(y)) return; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
  for (const f of features) {
    if (f.geom === 'point' || f.geom === 'text') f1(f.coords);
    else if (f.geom === 'line') f.coords.forEach(f1);
    else f.coords.forEach(r => r.forEach(f1));
  }
  return b;
}

// guess CRS from coordinate range
export function guessCrs(b) {
  const [x0, y0, x1, y1] = b;
  if (!isFinite(x0)) return null;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (cx > 100000 && cx < 300000 && cy > 350000 && cy < 820000) return 'itm';
  if (cx > 80000 && cx < 280000 && cy > -150000 && cy < 320000) return 'ics';
  if (cx > 33 && cx < 37 && cy > 28 && cy < 34) return 'wgs';
  return null;
}

// ---------- minimal ZIP writer (stored, UTF-8 names) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
export function makeZip(entries) { // [{name, data: Uint8Array|string}]
  const parts = [], central = [];
  let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const e of entries) {
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data, name = enc.encode(e.name), crc = crc32(data);
    const h = new Uint8Array(30 + name.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
    v.setUint16(10, dt, true); v.setUint16(12, dd, true); v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true);
    v.setUint16(26, name.length, true); h.set(name, 30);
    const c = new Uint8Array(46 + name.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true);
    w.setUint16(12, dt, true); w.setUint16(14, dd, true); w.setUint32(16, crc, true); w.setUint32(20, data.length, true); w.setUint32(24, data.length, true);
    w.setUint16(28, name.length, true); w.setUint32(42, off, true); c.set(name, 46);
    parts.push(h, data); central.push(c); off += h.length + data.length;
  }
  const cs = central.reduce((s, c) => s + c.length, 0), end = new Uint8Array(22), x = new DataView(end.buffer);
  x.setUint32(0, 0x06054b50, true); x.setUint16(8, entries.length, true); x.setUint16(10, entries.length, true); x.setUint32(12, cs, true); x.setUint32(16, off, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
