// DXF repair — produces a cleaned copy for laser software; never changes the input.
//
// Reads LINE, LWPOLYLINE, 2D POLYLINE, ARC, CIRCLE and INSERT (blocks are expanded) from model space and, separately
// on every layer (cut and engrave layers are never merged):
//   1. flattens everything to Z = 0,
//   2. removes exact duplicates and straight segments that lie completely on another straight segment of the same layer,
//   3. joins segment ends closer than the gap tolerance into polylines — only where exactly two ends meet
//      (junctions where three or more ends meet are left as they are),
//   4. closes polylines whose start and end are within the gap tolerance,
// and writes an ASCII DXF R12 file (LINE / ARC / CIRCLE / POLYLINE with bulges, layer table with colours) plus a
// change report. Other entity types (text, hatch, spline, solids, images …) are not copied; the report lists them.
// Files that cannot be converted faithfully (non-uniformly scaled or sheared arcs/circles, tilted extrusion
// directions) are rejected with a clear message instead of being changed.
export const REPAIR_VERSION = "0.2.0";
export class RepairError extends Error {}
const bad = (m) => {
  throw new RepairError(m);
};
export const LIMITS = {
  maxPairs: 8_000_000,
  maxSegments: 1_000_000,
  maxInsertDepth: 8,
  maxExpanded: 1_000_000,
  maxCoord: 1e9,
  maxOutputChars: 200 * 1048576,
  maxComparisons: 50_000_000,
  dupTol: 1e-6, // duplicate precision (drawing units), independent of the gap tolerance
  minGapTol: 1e-4,
};

function pairs(text) {
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length % 2) bad("The file ends in the middle of a group code/value pair.");
  if (lines.length / 2 > LIMITS.maxPairs) bad("The file is too large for this tool.");
  const out = [];
  for (let i = 0; i < lines.length; i += 2) {
    const code = lines[i].trim();
    if (!/^-?\d+$/.test(code)) bad(`Line ${i + 1}: expected a group code. This does not look like a valid ASCII DXF file.`);
    out.push([+code, lines[i + 1]]);
  }
  return out;
}

function entities(p, from, to) {
  const out = [];
  let cur = null;
  for (let i = from; i < to; i++) {
    const [c, v] = p[i];
    if (c === 0) {
      cur = { type: v.trim(), g: [] };
      out.push(cur);
    } else if (cur) cur.g.push([c, v]);
  }
  return out;
}
const parseNum = (e, code, raw) => {
  const t = String(raw).trim();
  const n = t === "" ? NaN : +t;
  if (!Number.isFinite(n)) bad(`A ${e.type} has an invalid number (group ${code}).`);
  return n;
};
// required numeric value: missing or invalid -> error (never a silent 0)
const req = (e, code) => {
  const f = e.g.find((x) => x[0] === code);
  if (!f) bad(`A ${e.type} is missing a required value (group ${code}).`);
  return parseNum(e, code, f[1]);
};
// optional numeric value with its DXF default
const opt = (e, code, def) => {
  const f = e.g.find((x) => x[0] === code);
  return f ? parseNum(e, code, f[1]) : def;
};
const str = (e, code, def = "") => {
  const f = e.g.find((x) => x[0] === code);
  return f ? String(f[1]).trim() : def;
};

function sections(p) {
  const s = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i][0] === 0 && p[i][1].trim() === "SECTION" && p[i + 1] && p[i + 1][0] === 2) {
      const name = p[i + 1][1].trim();
      let j = i + 2;
      while (j < p.length && !(p[j][0] === 0 && p[j][1].trim() === "ENDSEC")) j++;
      if (j >= p.length) bad(`The ${name} section is not closed.`);
      s[name] = [i + 2, j];
      i = j;
    }
  }
  if (!s.ENTITIES) bad("The file has no ENTITIES section, so there is nothing to clean. It may be empty or damaged.");
  return s;
}

// --- geometry: 2D affine matrices [a, b, c, d, e, f]: (x, y) -> (a x + b y + c, d x + e y + f)
const T = (m, x, y) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
const mul = (A, B) => [
  A[0] * B[0] + A[1] * B[3],
  A[0] * B[1] + A[1] * B[4],
  A[0] * B[2] + A[1] * B[5] + A[2],
  A[3] * B[0] + A[4] * B[3],
  A[3] * B[1] + A[4] * B[4],
  A[3] * B[2] + A[4] * B[5] + A[5],
];
const ID = [1, 0, 0, 0, 1, 0];
const det = (m) => m[0] * m[4] - m[1] * m[3];
// circles stay circles only under a similarity (uniform scale + rotation, optionally mirrored)
function isSimilarity(m) {
  const c1 = Math.hypot(m[0], m[3]),
    c2 = Math.hypot(m[1], m[4]),
    dot = m[0] * m[1] + m[3] * m[4];
  return Math.abs(c1 - c2) <= 1e-9 * Math.max(c1, c2, 1) && Math.abs(dot) <= 1e-9 * Math.max(c1 * c2, 1);
}
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// extrusion direction (object coordinate system): (0,0,1) is the default; (0,0,-1) is a mirrored drawing plane
// (OCS x -> -x). Any tilted direction is rejected.
function ocs(e) {
  const x = opt(e, 210, 0),
    y = opt(e, 220, 0),
    z = opt(e, 230, 1);
  const L = Math.hypot(x, y, z);
  if (!(L > 0)) bad(`A ${e.type} has an invalid extrusion direction.`);
  if (Math.abs(x / L) < 1e-9 && Math.abs(y / L) < 1e-9) return z > 0 ? ID : [-1, 0, 0, 0, 1, 0];
  bad(
    `A ${e.type} lies in a tilted plane (its extrusion direction is not along Z). This tool handles flat 2D drawings only; flatten the drawing in your CAD program first.`,
  );
}

function bulgeToArc(p1, p2, b) {
  const dx = p2[0] - p1[0],
    dy = p2[1] - p1[1],
    d = Math.hypot(dx, dy);
  if (d === 0) return null;
  const off = (d * (1 - b * b)) / (4 * b),
    nx = -dy / d,
    ny = dx / d;
  const c = [(p1[0] + p2[0]) / 2 + nx * off, (p1[1] + p2[1]) / 2 + ny * off];
  return { c, r: Math.hypot(p1[0] - c[0], p1[1] - c[1]), ccw: b > 0 };
}

export function readGeometry(text) {
  const p = pairs(text),
    s = sections(p);
  const blocks = new Map();
  if (s.BLOCKS) {
    let cur = null;
    for (const e of entities(p, s.BLOCKS[0], s.BLOCKS[1])) {
      if (e.type === "BLOCK") {
        cur = { name: str(e, 2), base: [opt(e, 10, 0), opt(e, 20, 0)], ents: [] };
        blocks.set(cur.name, cur);
      } else if (e.type === "ENDBLK") cur = null;
      else if (cur) cur.ents.push(e);
    }
  }
  // layer table: colour, and whether the layer is hidden (negative colour = off) or frozen (flag 1)
  // layer names are case-insensitive in DXF: everything is keyed by the upper-case name
  const K = (n) => String(n).toUpperCase();
  const layerColors = new Map(),
    hiddenLayers = new Set(),
    layerDisplay = new Map();
  if (s.TABLES)
    for (const e of entities(p, s.TABLES[0], s.TABLES[1]))
      if (e.type === "LAYER") {
        const c = opt(e, 62, 7);
        const n = str(e, 2);
        if (e.g.some((x) => x[0] === 420))
          bad(`Layer "${n}" uses a true colour (RGB). DXF R12 keeps only indexed colours, which could change laser operations; set an indexed (ACI) layer colour in your CAD program first.`);
        layerColors.set(K(n), Math.abs(c) || 7);
        if (!layerDisplay.has(K(n))) layerDisplay.set(K(n), n);
        if (c < 0 || (opt(e, 70, 0) & 1) === 1) hiddenLayers.add(K(n));
      }
  const hiddenLeftOut = new Map();
  const segs = [],
    skipped = new Map();
  let expanded = 0;
  const skip = (t) => skipped.set(t, (skipped.get(t) || 0) + 1);
  // other layouts keep their objects in *Paper_Space<n> blocks: never copied, but counted like other paper-space objects
  for (const [name, b] of blocks)
    if (/^\*paper_space/i.test(name))
      for (const e of b.ents) if (!["VERTEX", "SEQEND", "ATTRIB"].includes(e.type)) skip("PAPER-SPACE OBJECT");
  const check = (pt) => {
    if (!(Math.abs(pt[0]) <= LIMITS.maxCoord && Math.abs(pt[1]) <= LIMITS.maxCoord))
      bad("The drawing has coordinates too far from the origin for this tool.");
    return pt;
  };
  let curColor = null;
  const fin = (x) => Number.isFinite(x) && Math.abs(x) <= LIMITS.maxCoord;
  const push = (seg) => {
    if (segs.length >= LIMITS.maxSegments) bad("The drawing has too many segments for this tool.");
    const ok =
      seg.kind === "line"
        ? fin(seg.a[0]) && fin(seg.a[1]) && fin(seg.b[0]) && fin(seg.b[1])
        : fin(seg.c[0]) && fin(seg.c[1]) && fin(seg.r) && seg.r > 0 && (seg.kind === "circle" || (Number.isFinite(seg.a0) && Number.isFinite(seg.a1)));
    if (!ok) bad("The drawing contains a shape with out-of-range or invalid dimensions.");
    seg.color = curColor;
    seg.group = `${seg.layer}|${curColor ?? "L"}`;
    segs.push(seg);
  };
  const needSimilar = (m, type) => {
    if (!isSimilarity(m))
      bad(
        `A ${type} is placed with unequal X/Y scaling or shear (for example a stretched block). Arcs and circles cannot be copied faithfully that way; explode or rescale the block in your CAD program first.`,
      );
  };
  // colour: 256 = BYLAYER (null), 0 = BYBLOCK (inherits the inserting block's colour), 1..255 = explicit
  // index of the last record that belongs to list[i]: VERTEX.. SEQEND after a POLYLINE, ATTRIB.. SEQEND after an INSERT
  const ownedEnd = (list, i) => {
    let j = i;
    const t = list[i].type;
    const sub = t === "POLYLINE" ? "VERTEX" : t === "INSERT" ? "ATTRIB" : null;
    if (!sub) return j;
    // an INSERT owns following records only when ATTRIBs follow, or when it is flagged "attributes follow" (66 = 1)
    if (t === "INSERT" && !(j + 1 < list.length && (list[j + 1].type === "ATTRIB" || (list[j + 1].type === "SEQEND" && opt(list[i], 66, 0) === 1)))) return j;
    while (j + 1 < list.length && list[j + 1].type === sub) j++;
    if (j + 1 < list.length && list[j + 1].type === "SEQEND") j++;
    return j;
  };
  // attached: upper-case tags of the ATTRIBs attached to the INSERT whose block is being walked
  function walk(list, m, depth, layerOverride, colorOverride, attached = null) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (opt(e, 67, 0) === 1) { skip("PAPER-SPACE OBJECT"); i = ownedEnd(list, i); continue; } // paper space: not copied, but listed (one per object)
      if (++expanded > LIMITS.maxExpanded) bad("The drawing has too many objects for this tool.");
      const own = str(e, 8, "0");
      const layerName = layerOverride && own === "0" ? layerOverride : own;
      if (!layerDisplay.has(K(layerName))) layerDisplay.set(K(layerName), layerName);
      const layer = K(layerName);
      if (e.g.some((x) => x[0] === 420) && !["VERTEX", "SEQEND"].includes(e.type))
        bad(`A ${e.type} uses a true colour (RGB). DXF R12 keeps only indexed colours, which could merge different laser operations; set indexed (ACI) colours in your CAD program first.`);
      const rawC = opt(e, 62, 256);
      const color = rawC === 0 ? colorOverride : rawC === 256 ? null : Math.abs(rawC);
      if (color !== null && color !== undefined && !(Number.isInteger(color) && color >= 1 && color <= 255)) bad(`A ${e.type} has an invalid colour number.`);
      curColor = color ?? null;
      // objects on hidden (off) or frozen layers are not drawn by CAD programs: never turn them into cut paths
      if ((hiddenLayers.has(layer) || rawC < 0) && e.type !== "VERTEX" && e.type !== "SEQEND") {
        const lbl = layerDisplay.get(layer);
        hiddenLeftOut.set(lbl, (hiddenLeftOut.get(lbl) || 0) + 1);
        i = ownedEnd(list, i);
        continue;
      }
      switch (e.type) {
        case "LINE":
          push({ kind: "line", a: check(T(m, req(e, 10), req(e, 20))), b: check(T(m, req(e, 11), req(e, 21))), layer });
          break;
        case "CIRCLE": {
          const mm = mul(m, ocs(e));
          needSimilar(mm, "circle");
          const r = req(e, 40);
          if (!(r > 0)) bad("A circle has a zero or negative radius.");
          push({ kind: "circle", c: check(T(mm, req(e, 10), req(e, 20))), r: r * Math.hypot(mm[0], mm[3]), layer });
          break;
        }
        case "ARC": {
          const mm = mul(m, ocs(e));
          needSimilar(mm, "arc");
          const cx = req(e, 10),
            cy = req(e, 20),
            r = req(e, 40);
          if (!(r > 0)) bad("An arc has a zero or negative radius.");
          const d0 = (req(e, 50) * Math.PI) / 180,
            d1 = (req(e, 51) * Math.PI) / 180;
          const c = check(T(mm, cx, cy)),
            p0 = T(mm, cx + r * Math.cos(d0), cy + r * Math.sin(d0)),
            p1 = T(mm, cx + r * Math.cos(d1), cy + r * Math.sin(d1));
          const ang = (q) => (Math.atan2(q[1] - c[1], q[0] - c[0]) * 180) / Math.PI;
          const mir = det(mm) < 0;
          push({ kind: "arc", c, r: dist(c, p0), a0: mir ? ang(p1) : ang(p0), a1: mir ? ang(p0) : ang(p1), layer });
          break;
        }
        case "LWPOLYLINE": {
          const pts = [];
          let cur = null;
          for (const [c, v] of e.g) {
            if (c === 10) {
              cur = { x: parseNum(e, 10, v), y: NaN, b: 0 };
              pts.push(cur);
            } else if (c === 20 && cur) cur.y = parseNum(e, 20, v);
            else if (c === 42 && cur) cur.b = parseNum(e, 42, v);
          }
          if (pts.some((q) => !Number.isFinite(q.y))) bad("A polyline vertex is missing its Y coordinate.");
          if (opt(e, 90, pts.length) !== pts.length) bad("A polyline's vertex count does not match its vertices.");
          polySegs(pts, (opt(e, 70, 0) & 1) === 1, mul(m, ocs(e)), layer);
          break;
        }
        case "POLYLINE": {
          const flags = opt(e, 70, 0);
          const pts = [];
          while (i + 1 < list.length && list[i + 1].type === "VERTEX") {
            const v = list[++i];
            pts.push({ x: req(v, 10), y: req(v, 20), b: opt(v, 42, 0) });
          }
          if (!(i + 1 < list.length && list[i + 1].type === "SEQEND")) bad("A polyline is not terminated (SEQEND missing).");
          i++;
          if (flags & (8 | 16 | 64)) {
            skip("POLYLINE (3D/mesh)");
            break;
          }
          polySegs(pts, (flags & 1) === 1, mul(m, ocs(e)), layer);
          break;
        }
        case "INSERT": {
          // attribute values (ATTRIB) are text: not copied, but listed; their SEQEND belongs to this INSERT
          const end = ownedEnd(list, i);
          const tags = new Set();
          for (let k = i + 1; k <= end; k++) if (list[k].type === "ATTRIB") { skip("ATTRIB"); tags.add(str(list[k], 2, "").toUpperCase()); }
          i = end;
          const b = blocks.get(str(e, 2));
          if (!b) {
            skip("INSERT (missing block)");
            break;
          }
          if (depth >= LIMITS.maxInsertDepth) bad("Blocks are nested too deeply (or contain themselves).");
          const sx = opt(e, 41, 1),
            sy = opt(e, 42, 1),
            ang = (opt(e, 50, 0) * Math.PI) / 180;
          if (sx === 0 || sy === 0) bad("A block is inserted with a zero scale.");
          const cols = Math.max(1, opt(e, 70, 1)),
            rows = Math.max(1, opt(e, 71, 1)),
            dc = opt(e, 44, 0),
            dr = opt(e, 45, 0);
          if (cols * rows > 10000) bad("A block array is too large.");
          const o = ocs(e),
            cos = Math.cos(ang),
            sin = Math.sin(ang);
          for (let rr = 0; rr < rows; rr++)
            for (let cc = 0; cc < cols; cc++) {
              const ox = req(e, 10) + cc * dc * cos - rr * dr * sin,
                oy = req(e, 20) + cc * dc * sin + rr * dr * cos;
              const local = [cos * sx, -sin * sy, ox, sin * sx, cos * sy, oy];
              const toBase = [1, 0, -b.base[0], 0, 1, -b.base[1]];
              // children with BYBLOCK colour take the INSERT's actual colour: explicit, inherited, or (BYLAYER)
              // the colour of the INSERT's own layer
              walk(b.ents, mul(m, mul(o, mul(local, toBase))), depth + 1, layerName, color ?? (layerColors.get(layer) || 7), tags);
            }
          break;
        }
        case "VERTEX":
        case "SEQEND":
          bad(`Unexpected ${e.type} outside a polyline.`);
          break;
        case "ATTDEF": {
          // inside a block, an ordinary ATTDEF is only a template (its value is shown by an attached ATTRIB, counted
          // there); a visible constant ATTDEF (flag 2, not flag 1) is drawn as text, so it is listed unless an attached
          // ATTRIB with the same tag already was
          const f = opt(e, 70, 0);
          if (depth > 0 && !((f & 2) && !(f & 1) && !(attached && attached.has(str(e, 2, "").toUpperCase())))) break;
          skip(e.type);
          break;
        }
        default:
          skip(e.type);
      }
    }
  }
  function polySegs(pts, closed, m, layer) {
    const n = pts.length;
    if (n < 2) return;
    if (pts.some((q) => q.b && Math.abs(q.b) > 1e-12)) needSimilar(m, "polyline with arcs");
    const mir = det(m) < 0,
      last = closed ? n : n - 1;
    for (let k = 0; k < last; k++) {
      const p1 = pts[k],
        p2 = pts[(k + 1) % n];
      const a = check(T(m, p1.x, p1.y)),
        b = check(T(m, p2.x, p2.y));
      if (p1.b && Math.abs(p1.b) > 1e-12) {
        const arc = bulgeToArc(a, b, mir ? -p1.b : p1.b);
        if (arc) {
          const ang = (q) => (Math.atan2(q[1] - arc.c[1], q[0] - arc.c[0]) * 180) / Math.PI;
          push(
            arc.ccw
              ? { kind: "arc", c: arc.c, r: arc.r, a0: ang(a), a1: ang(b), layer }
              : { kind: "arc", c: arc.c, r: arc.r, a0: ang(b), a1: ang(a), layer },
          );
          continue;
        }
      }
      push({ kind: "line", a, b, layer });
    }
  }
  walk(entities(p, s.ENTITIES[0], s.ENTITIES[1]), ID, 0, null, null);
  return { segs, skipped, layerColors, hiddenLeftOut, layerDisplay };
}

// --- cleaning (always within one layer) -----------------------------------------------------------------------
const arcPt = (s, deg) => [s.c[0] + s.r * Math.cos((deg * Math.PI) / 180), s.c[1] + s.r * Math.sin((deg * Math.PI) / 180)];
const ends = (s) => (s.kind === "line" ? [s.a, s.b] : s.kind === "arc" ? [arcPt(s, s.a0), arcPt(s, s.a1)] : null);
const norm360 = (a) => ((a % 360) + 360) % 360;
function sameGeometry(s, t, tol) {
  if (s.kind !== t.kind || s.group !== t.group) return false;
  if (s.kind === "line")
    return (dist(s.a, t.a) <= tol && dist(s.b, t.b) <= tol) || (dist(s.a, t.b) <= tol && dist(s.b, t.a) <= tol);
  if (s.kind === "circle") return dist(s.c, t.c) <= tol && Math.abs(s.r - t.r) <= tol;
  const [p0, p1] = ends(s),
    [q0, q1] = ends(t);
  // same centre, radius, end points AND same angular extent (a near-full arc is not a tiny arc)
  const sw = (a) => norm360(a.a1 - a.a0) || 360,
    mid = (a) => arcPt(a, a.a0 + sw(a) / 2);
  return dist(s.c, t.c) <= tol && Math.abs(s.r - t.r) <= tol && dist(p0, q0) <= tol && dist(p1, q1) <= tol && dist(mid(s), mid(t)) <= tol;
}
const lineDist = (p, a, b) =>
  Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / dist(a, b);

// tol here is the duplicate precision (much smaller than the gap tolerance): only truly coincident geometry is removed
export function dedupe(segs, tol, cellSize) {
  const q = cellSize,
    grid = new Map(),
    out = [];
  let exact = 0,
    overlapped = 0,
    work = 0;
  const cell = (s) => {
    const p = s.kind === "line" ? [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2] : s.c;
    return [Math.floor(p[0] / q), Math.floor(p[1] / q)];
  };
  for (const s of segs) {
    const [cx, cy] = cell(s);
    let dup = false;
    for (let x = cx - 1; x <= cx + 1 && !dup; x++)
      for (let y = cy - 1; y <= cy + 1 && !dup; y++)
        for (const t of grid.get(`${x},${y}`) || []) {
          if (++work > LIMITS.maxComparisons) bad("The drawing is too dense for this tool (too many overlapping objects in one place).");
          if (sameGeometry(s, t, tol)) {
            dup = true;
            break;
          }
        }
    if (dup) {
      exact++;
      continue;
    }
    const k = `${cx},${cy}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(s);
    out.push(s);
  }
  // straight segments lying completely on another straight segment of the same layer, verified geometrically
  const lines = out.filter((s) => s.kind === "line" && dist(s.a, s.b) > tol),
    buckets = new Map();
  for (const s of lines) {
    let dx = s.b[0] - s.a[0],
      dy = s.b[1] - s.a[1];
    const L = Math.hypot(dx, dy);
    dx /= L;
    dy /= L;
    if (dx < -1e-12 || (Math.abs(dx) <= 1e-12 && dy < 0)) {
      dx = -dx;
      dy = -dy;
    }
    const off = -dy * s.a[0] + dx * s.a[1];
    const bk = `${s.group}|${Math.round(dx * 1e4)},${Math.round(dy * 1e4)},${Math.round(off / q)}`;
    s._t = [dx * s.a[0] + dy * s.a[1], dx * s.b[0] + dy * s.b[1]].sort((u, v) => u - v);
    if (!buckets.has(bk)) buckets.set(bk, []);
    buckets.get(bk).push(s);
  }
  const drop = new Set();
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    list.sort((u, v) => u._t[0] - v._t[0] || v._t[1] - u._t[1]);
    let host = list[0];
    for (let i = 1; i < list.length; i++) {
      const s = list[i];
      const inside = s._t[0] >= host._t[0] - tol && s._t[1] <= host._t[1] + tol;
      if (inside && lineDist(s.a, host.a, host.b) <= tol && lineDist(s.b, host.a, host.b) <= tol) {
        drop.add(s);
        overlapped++;
      } else if (s._t[1] > host._t[1]) host = s;
    }
  }
  for (const s of lines) delete s._t;
  return { segs: out.filter((s) => !drop.has(s)), exact, overlapped };
}

// chain segments of one layer. An end is joined only when it and the other end are each other's only partner
// within the tolerance (no junctions, no one-sided matches). Ends of arcs are joined only when they coincide
// (within the duplicate precision), so arcs are never bent to bridge a gap; straight lines may bridge gaps.
export function join(segs, tol, dupTol, cellSize) {
  const open = segs.filter((s) => s.kind !== "circle"),
    circles = segs.filter((s) => s.kind === "circle");
  const q = cellSize,
    grid = new Map();
  const items = open.map((s) => ({ s, e: ends(s), used: false }));
  for (const it of items)
    for (let k = 0; k < 2; k++) {
      const c = `${Math.floor(it.e[k][0] / q)},${Math.floor(it.e[k][1] / q)}`;
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push([it, k]);
    }
  let work = 0;
  const reach = (it, k, other) => (it.s.kind === "arc" || other.s.kind === "arc" ? dupTol : tol);
  const around = (it, k) => {
    const p = it.e[k],
      cx = Math.floor(p[0] / q),
      cy = Math.floor(p[1] / q),
      res = [];
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (const [o, j] of grid.get(`${x},${y}`) || []) {
          if (++work > LIMITS.maxComparisons) bad("The drawing is too dense for this tool (too many line ends in one place).");
          if (!(o === it && j === k) && dist(p, o.e[j]) <= reach(it, k, o)) res.push([o, j]);
        }
    return res;
  };
  const junctionEnds = new Set();
  // mutual, unique partner
  const partner = (it, k) => {
    const res = around(it, k);
    if (res.length !== 1) {
      if (res.length > 1) junctionEnds.add(`${it.e[k][0]},${it.e[k][1]}`);
      return null;
    }
    const [o, j] = res[0];
    if (o === it) return null;
    const back = around(o, j);
    if (back.length !== 1 || back[0][0] !== it || back[0][1] !== k) {
      junctionEnds.add(`${it.e[k][0]},${it.e[k][1]}`);
      return null;
    }
    return res[0];
  };
  let joins = 0;
  const paths = [];
  for (const start of items) {
    if (start.used) continue;
    start.used = true;
    const fwd = [{ s: start.s, rev: false }],
      back = [];
    let tailIt = start,
      tailK = 1,
      headIt = start,
      headK = 0;
    for (;;) {
      const n = partner(tailIt, tailK);
      if (!n || n[0].used) break;
      const [it, k] = n;
      it.used = true;
      fwd.push({ s: it.s, rev: k === 1 });
      tailIt = it;
      tailK = 1 - k;
      joins++;
    }
    for (;;) {
      const n = partner(headIt, headK);
      if (!n || n[0].used) break;
      const [it, k] = n;
      it.used = true;
      back.push({ s: it.s, rev: k === 0 });
      headIt = it;
      headK = 1 - k;
      joins++;
    }
    const path = back.reverse().concat(fwd);
    // close only when the two free ends are each other's unique partner
    let closed = false;
    if (path.length > 1 || start.s.kind === "arc") {
      const a = around(headIt, headK);
      closed = a.length === 1 && a[0][0] === tailIt && a[0][1] === tailK;
      if (closed) {
        const b2 = around(tailIt, tailK);
        closed = b2.length === 1 && b2[0][0] === headIt && b2[0][1] === headK;
      }
    }
    paths.push({ parts: path, closed });
  }
  return { paths, circles, joins, junctions: junctionEnds.size };
}

// --- R12 writer ------------------------------------------------------------------------------------------------
const f = (x) => (Math.abs(x) < 1e-12 ? 0 : +x.toFixed(9)).toString();
function partPoints(part) {
  const s = part.s;
  if (s.kind === "line") return part.rev ? { a: s.b, b: s.a, bulge: 0 } : { a: s.a, b: s.b, bulge: 0 };
  let sweep = norm360(s.a1 - s.a0);
  if (sweep === 0) sweep = 360;
  const bulge = Math.tan((sweep * Math.PI) / 180 / 4);
  const p0 = arcPt(s, s.a0),
    p1 = arcPt(s, s.a1);
  return part.rev ? { a: p1, b: p0, bulge: -bulge } : { a: p0, b: p1, bulge };
}
// R12 has no reliable Unicode: unsupported characters in layer names become "_"; collisions get a suffix
export function layerNames(layers) {
  const map = new Map(),
    used = new Set(),
    renamed = [];
  for (const name of layers) {
    const base = (name || "0").replace(/[^\x20-\x7e]/g, "_").replace(/[<>/\\":;?*|=`]/g, "_").slice(0, 200) || "0";
    let out = base,
      k = 2;
    while (used.has(out.toUpperCase())) out = `${base}_${k++}`;
    used.add(out.toUpperCase());
    map.set(name, out);
    if (out !== name) renamed.push([name, out]);
  }
  return { map, renamed };
}
export function writeR12(paths, circles, layerColors, nameMap) {
  const o = ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009"];
  o.push("0", "ENDSEC", "0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LAYER", "70", String(nameMap.size));
  for (const [key, name] of nameMap)
    o.push("0", "LAYER", "2", name, "70", "0", "62", String(layerColors.get(key) || 7), "6", "CONTINUOUS");
  o.push("0", "ENDTAB", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES");
  const L = (s) => nameMap.get(s.layer);
  const C = (s) => (s.color ? ["62", String(s.color)] : []);
  let size = 0;
  const emit = (...xs) => {
    for (const x of xs) size += x.length + 2;
    if (size > LIMITS.maxOutputChars) bad("The cleaned drawing would be too large for this tool.");
    o.push(...xs);
  };
  for (const c of circles) emit("0", "CIRCLE", "8", L(c), ...C(c), "10", f(c.c[0]), "20", f(c.c[1]), "30", "0", "40", f(c.r));
  for (const p of paths) {
    const pts = p.parts.map(partPoints),
      layer = L(p.parts[0].s);
    if (p.parts.length === 1 && !p.closed) {
      const s = p.parts[0].s;
      if (s.kind === "line")
        emit("0", "LINE", "8", layer, ...C(s), "10", f(pts[0].a[0]), "20", f(pts[0].a[1]), "30", "0", "11", f(pts[0].b[0]), "21", f(pts[0].b[1]), "31", "0");
      else emit("0", "ARC", "8", layer, ...C(s), "10", f(s.c[0]), "20", f(s.c[1]), "30", "0", "40", f(s.r), "50", f(s.a0), "51", f(s.a1));
      continue;
    }
    emit("0", "POLYLINE", "8", layer, ...C(p.parts[0].s), "66", "1", "10", "0", "20", "0", "30", "0", "70", p.closed ? "1" : "0");
    for (const q of pts) {
      emit("0", "VERTEX", "8", layer, "10", f(q.a[0]), "20", f(q.a[1]), "30", "0");
      if (q.bulge) emit("42", f(q.bulge));
    }
    if (!p.closed) emit("0", "VERTEX", "8", layer, "10", f(pts[pts.length - 1].b[0]), "20", f(pts[pts.length - 1].b[1]), "30", "0");
    emit("0", "SEQEND", "8", layer);
  }
  o.push("0", "ENDSEC", "0", "EOF");
  return o.join("\r\n") + "\r\n";
}
// $INSUNITS codes (DXF reference)
const UNITS = { 0: "unitless", 1: "inches", 2: "feet", 3: "miles", 4: "millimetres", 5: "centimetres", 6: "metres", 7: "kilometres", 8: "microinches", 9: "mils", 10: "yards", 11: "angstroms", 12: "nanometres", 13: "microns", 14: "decimetres", 15: "decametres", 16: "hectometres", 17: "gigametres", 18: "astronomical units", 19: "light years", 20: "parsecs", 21: "US survey feet", 22: "US survey inches", 23: "US survey yards", 24: "US survey miles" };
const unitName = (c) => (c === undefined ? "not specified" : UNITS[c] || `unknown unit code ${c}`);
function headerUnits(text) {
  const m = text.match(/\$INSUNITS\s*\r?\n\s*70\s*\r?\n\s*(-?\d+)/);
  return m ? +m[1] : undefined;
}

// full pipeline: returns { dxf, report }
export function repair(text, { gapTol = 0.01 } = {}) {
  if (!(gapTol >= LIMITS.minGapTol && gapTol <= 10)) bad(`Choose a gap tolerance between ${LIMITS.minGapTol} and 10 drawing units.`);
  const { segs, skipped, layerColors, hiddenLeftOut, layerDisplay } = readGeometry(text);
  const dupTol = Math.min(LIMITS.dupTol, gapTol),
    cell = gapTol;
  const tiny = new Set(segs.filter((s) => s.kind === "line" && dist(s.a, s.b) <= gapTol * 1e-3));
  const byLayer = new Map();
  for (const s of segs) {
    if (tiny.has(s)) continue;
    if (!byLayer.has(s.group)) byLayer.set(s.group, []);
    byLayer.get(s.group).push(s);
  }
  let exact = 0,
    overlapped = 0,
    joins = 0,
    junctions = 0;
  const paths = [],
    circles = [];
  for (const list of byLayer.values()) {
    const d = dedupe(list, dupTol, cell);
    exact += d.exact;
    overlapped += d.overlapped;
    const j = join(d.segs, gapTol, dupTol, cell);
    joins += j.joins;
    junctions += j.junctions;
    for (const x of j.paths) paths.push(x); // no spread: a huge array would overflow the call stack
    for (const x of j.circles) circles.push(x);
  }
  const keys = [...new Set(segs.filter((x) => !tiny.has(x)).map((x) => x.layer))];
  const { map: byName, renamed } = layerNames(keys.map((k) => layerDisplay.get(k)));
  const map = new Map(keys.map((k) => [k, byName.get(layerDisplay.get(k))]));
  const report = {
    input: { segments: segs.length, skipped: Object.fromEntries(skipped) },
    removed: { zeroLength: tiny.size, exactDuplicates: exact, overlapped },
    joins,
    junctionsLeftOpen: junctions,
    output: {
      paths: paths.length,
      closedShapes: paths.filter((p) => p.closed).length + circles.length,
      openPaths: paths.filter((p) => !p.closed).length,
      circles: circles.length,
      layers: map.size,
    },
    renamedLayers: renamed,
    hiddenLayersLeftOut: Object.fromEntries(hiddenLeftOut),
    // DXF R12 has no unit field: the original unit code is reported so it can be set when importing
    originalUnits: unitName(headerUnits(text)),
    gapTol,
  };
  return { dxf: writeR12(paths, circles, layerColors, map), report };
}
