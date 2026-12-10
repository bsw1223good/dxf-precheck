// dxfcheck core — limited, read-only pre-check of a DXF file before importing it into laser software.
// It never changes the input. It reports selected findings; it does not guarantee that a drawing will cut correctly.
export const VERSION = "0.2.0";
const VER = { AC1009: "R12", AC1012: "R13", AC1014: "R14", AC1015: "2000", AC1018: "2004", AC1021: "2007", AC1024: "2010", AC1027: "2013", AC1032: "2018" };
const RISKY = new Map(Object.entries({
  "3DSOLID": ["danger", "3D solid — usually not imported as cut paths"], REGION: ["danger", "region — often not imported"], BODY: ["danger", "3D body — usually not imported"],
  SURFACE: ["danger", "surface — usually not imported"], MESH: ["danger", "mesh — usually not imported"], ACAD_PROXY_ENTITY: ["danger", "proxy object from a plug-in — usually not imported"],
  IMAGE: ["danger", "linked image — not vector geometry"], OLE2FRAME: ["danger", "embedded OLE object — not vector geometry"], WIPEOUT: ["danger", "wipeout mask — not cut geometry"],
  "3DFACE": ["danger", "3D face — usually not imported"],
  HATCH: ["warn", "hatch fill — may be imported as many lines or skipped"], DIMENSION: ["warn", "dimension — may add unwanted lines and text"],
  TEXT: ["warn", "text — may need converting to outlines/curves before import"], MTEXT: ["warn", "multi-line text — may need converting to outlines/curves before import"],
  INSERT: ["warn", "block reference — some programs explode it, some skip it; its contents are not checked here"], SPLINE: ["warn", "spline — converted to segments on import; check smoothness"],
}));
const GRAY_ACI = new Set([8, 9, 250, 251, 252, 253, 254, 255]);
export const COORD_PRECISION = 1e-6;
const OLD_VERSIONS = new Set(["AC1009", "AC1012", "AC1014", "AC1015", "AC1018"]);
const toNum = (raw) => { const t = String(raw).trim(); return t === "" ? NaN : +t; };

const latin = (b) => new TextDecoder("latin1").decode(b);
export function isBinaryDxf(bytes) { return bytes.length >= 18 && latin(bytes.slice(0, 18)) === "AutoCAD Binary DXF"; }
export function isDwg(bytes) { return bytes.length >= 6 && /^AC10\d\d/.test(latin(bytes.slice(0, 6))); }

class FormatError extends Error {}
function pairs(text) {
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length % 2) throw new FormatError("The file ends in the middle of a group code/value pair. It may be truncated or damaged.");
  const out = [];
  for (let i = 0; i < lines.length; i += 2) {
    const code = lines[i].trim();
    if (!/^-?\d+$/.test(code)) throw new FormatError(`Line ${i + 1}: expected a group code, found "${code.slice(0, 20)}". This does not look like a valid ASCII DXF file.`);
    out.push([+code, lines[i + 1]]);
  }
  return out;
}

// shared decoder (checker, cleaner and batch tool): DWG/binary refused; DXF before 2007 uses the declared code page
// (only ANSI_1252 supported for non-ASCII), 2007+ must be valid UTF-8
export function decodeDxf(input) {
  if (isDwg(input)) return { error: "This is a DWG file, not DXF. Many laser programs (including LightBurn) do not open DWG. Save or export it as DXF (ASCII) in your CAD program." };
  if (isBinaryDxf(input)) return { error: "This is a binary DXF. This tool reads ASCII DXF only, and some laser programs also import only ASCII DXF. If the file does not import, try saving it as ASCII DXF." };
  const pre = latin(input);
  const hv = (name) => { const m = pre.match(new RegExp("\\" + name + "\\s*\\r?\\n\\s*\\d+\\s*\\r?\\n([^\\r\\n]*)")); return m ? m[1].trim() : undefined; };
  const ver = hv("$ACADVER"), cp = hv("$DWGCODEPAGE");
  const UNSUPPORTED = "This DXF uses an unsupported text encoding. To avoid incorrect layer information, export it again as a UTF-8 text DXF in your CAD program.";
  if (!input.some((x) => x >= 0x80)) return { text: pre };
  if (OLD_VERSIONS.has(ver)) {
    if ((cp || "").toUpperCase() !== "ANSI_1252") return { error: UNSUPPORTED };
    return { text: new TextDecoder("windows-1252").decode(input), legacy: true };
  }
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(input) }; } catch { return { error: UNSUPPORTED }; }
}

export function analyze(input, opts = {}) {
  const tol = opts.gapTol ?? 0.01, shortTol = opts.shortTol ?? 0.01;
  const res = { ok: false, findings: [], info: Object.create(null), counts: new Map(), layers: new Map() };
  const add = (sev, msg, n) => res.findings.push({ sev, msg, n });
  let text = typeof input === "string" ? input : null;
  if (input instanceof Uint8Array) {
    const d = decodeDxf(input);
    if (d.error) { add("danger", d.error); return res; }
    text = d.text; if (d.legacy) res.info.legacyEncoding = true;
  }
  if (!text || !text.trim()) { add("danger", "The file is empty."); return res; }
  let p;
  try { p = pairs(text); } catch (e) { if (e instanceof FormatError) { add("danger", e.message); return res; } throw e; }
  // structure: sections must open/close and the file must end with EOF
  let open = null, sawSection = false;
  for (let i = 0; i < p.length; i++) {
    const [c, raw] = p[i]; if (c !== 0) continue; const v = raw.trim();
    if (v === "SECTION") {
      if (open) { add("danger", "A SECTION starts before the previous one ends. The file may be damaged."); return res; }
      if (!p[i + 1] || p[i + 1][0] !== 2 || !p[i + 1][1].trim()) { add("danger", "A SECTION has no name (group code 2). The file may be damaged."); return res; }
      open = p[i + 1][1].trim(); sawSection = true;
    }
    else if (v === "ENDSEC") { if (!open) { add("danger", "ENDSEC without a SECTION. The file may be damaged."); return res; } open = null; }
  }
  if (!sawSection) { add("danger", "No DXF sections found. This does not look like a DXF file."); return res; }
  if (open) { add("danger", `The ${open} section is not closed. The file may be truncated.`); return res; }
  const last = p[p.length - 1];
  if (!(last[0] === 0 && last[1].trim() === "EOF")) { add("danger", "The file does not end with EOF. It may be truncated."); return res; }
  res.ok = true;
  // header
  for (let i = 0; i + 1 < p.length; i++) {
    if (p[i][0] !== 9) continue;
    const name = p[i][1].trim(), next = p[i + 1];
    if (name === "$ACADVER") { res.info.version = next[1].trim(); res.info.versionName = VER[res.info.version]; }
    if (name === "$INSUNITS") res.info.units = +next[1];
    if (name === "$DWGCODEPAGE") res.info.codepage = next[1].trim();
  }
  // objects
  let section = null, inBlockDef = false, cur = null;
  const ents = [], layerDefs = [];
  const flush = () => {
    if (!cur) return;
    if (section === "ENTITIES" && !inBlockDef) ents.push(cur);
    else if (section === "TABLES" && cur.type === "LAYER") layerDefs.push(cur);
    cur = null;
  };
  for (let i = 0; i < p.length; i++) {
    const [c, raw] = p[i];
    if (c === 0) {
      flush(); const v = raw.trim();
      if (v === "SECTION") { section = p[i + 1] && p[i + 1][0] === 2 ? p[i + 1][1].trim() : null; continue; }
      if (v === "ENDSEC") { section = null; continue; }
      if (v === "BLOCK") inBlockDef = true; else if (v === "ENDBLK") inBlockDef = false;
      cur = { type: v, g: [] };
    } else if (cur) cur.g.push([c, raw]);
  }
  flush();
  const first = (e, code) => { for (const [c, v] of e.g) if (c === code) return v.trim(); return undefined; };
  const num = (e, code) => { const v = first(e, code); return v === undefined ? undefined : toNum(v); };
  for (const l of layerDefs) {
    const name = first(l, 2); if (name === undefined) continue;
    const color = num(l, 62) ?? 7, flags = num(l, 70) ?? 0;
    res.layers.set(name, { off: color < 0, frozen: !!(flags & 1), color: Math.abs(color), trueColor: first(l, 420) !== undefined, entities: 0 });
  }
  // model-space entities: drop paper space (67 = 1); VERTEX/SEQEND belong to the preceding POLYLINE
  const model = []; let paper = 0, polyOwner = null;
  for (const e of ents) {
    if (e.type === "VERTEX" || e.type === "SEQEND") { if (polyOwner) { if (e.type === "VERTEX") polyOwner.vertices.push(e); else polyOwner = null; } continue; }
    polyOwner = null;
    if (num(e, 67) === 1) { paper++; continue; }
    if (e.type === "POLYLINE") { e.vertices = []; polyOwner = e; }
    model.push(e);
  }
  const fin = (...a) => a.every(Number.isFinite);
  let badCoords = 0;
  const bbox = [Infinity, Infinity, -Infinity, -Infinity]; let nonZeroZ = 0, vertices = 0, shortSegs = 0, nearClosed = 0, gray = 0;
  const lineKeys = new Set(); let dupLines = 0;
  const pt = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { if (x < bbox[0]) bbox[0] = x; if (y < bbox[1]) bbox[1] = y; if (x > bbox[2]) bbox[2] = x; if (y > bbox[3]) bbox[3] = y; } };
  const q = (x) => Math.round(x / COORD_PRECISION);
  const segCheck = (vs, closed) => { // vs: [{x,y,b}] — straight segments only (bulge 0)
    const n = vs.length, segs = closed ? n : n - 1;
    for (let k = 0; k < segs; k++) { const a = vs[k], b = vs[(k + 1) % n]; if (Math.abs(a.b || 0) > 1e-12) continue; if (Math.hypot(b.x - a.x, b.y - a.y) < shortTol) shortSegs++; }
    if (!closed && n > 2) { const gap = Math.hypot(vs[0].x - vs[n - 1].x, vs[0].y - vs[n - 1].y); if (gap > 0 && gap < tol) nearClosed++; }
  };
  for (const e of model) {
    res.counts.set(e.type, (res.counts.get(e.type) || 0) + 1);
    const layer = first(e, 8) ?? "0";
    if (!res.layers.has(layer)) res.layers.set(layer, { off: false, frozen: false, color: 7, entities: 0, undefinedLayer: true });
    const L = res.layers.get(layer); L.entities++;
    const color = num(e, 62), trueColor = first(e, 420) !== undefined;
    const byLayer = color === undefined || color === 256;
    const eff = byLayer ? L.color : Math.abs(color);
    if (!trueColor && !(byLayer && L.trueColor) && GRAY_ACI.has(eff)) gray++;
    let z = false;
    for (const [c, v] of e.g) if ((c === 30 || c === 31 || c === 38) && Math.abs(toNum(v)) > 1e-9) z = true;
    if (e.vertices) for (const vx of e.vertices) for (const [c, v] of vx.g) if (c === 30 && Math.abs(toNum(v)) > 1e-9) z = true;
    if (z) nonZeroZ++;
    if (e.type === "LINE") {
      const x1 = num(e, 10), y1 = num(e, 20), z1 = num(e, 30) ?? 0, x2 = num(e, 11), y2 = num(e, 21), z2 = num(e, 31) ?? 0;
      if (!fin(x1, y1, z1, x2, y2, z2)) { badCoords++; continue; }
      pt(x1, y1); pt(x2, y2); vertices += 2;
      if (Math.hypot(x2 - x1, y2 - y1, z2 - z1) < shortTol) shortSegs++;
      const a = `${q(x1)},${q(y1)},${q(z1)}`, b = `${q(x2)},${q(y2)},${q(z2)}`, k = a < b ? a + "|" + b : b + "|" + a;
      if (lineKeys.has(k)) dupLines++; else lineKeys.add(k);
    } else if (e.type === "LWPOLYLINE") {
      const vs = []; let v = null;
      for (const [c, raw] of e.g) { if (c === 10) { v = { x: toNum(raw), y: NaN, b: 0 }; vs.push(v); } else if (v && c === 20) v.y = toNum(raw); else if (v && c === 42) v.b = toNum(raw); }
      if (!vs.every((a) => fin(a.x, a.y, a.b))) { badCoords++; continue; }
      vertices += vs.length; vs.forEach((a) => pt(a.x, a.y));
      segCheck(vs, ((num(e, 70) ?? 0) & 1) === 1);
    } else if (e.type === "POLYLINE") {
      const vs = e.vertices.map((vx) => ({ x: num(vx, 10), y: num(vx, 20), b: num(vx, 42) ?? 0 }));
      if (!vs.every((a) => fin(a.x, a.y, a.b))) { badCoords++; continue; }
      vertices += vs.length; vs.forEach((a) => pt(a.x, a.y));
      // only plain 2D polylines: skip curve-fit (2), spline-fit (4), 3D (8), mesh (16), polyface (64)
      if (!((num(e, 70) ?? 0) & (2 | 4 | 8 | 16 | 64))) segCheck(vs, ((num(e, 70) ?? 0) & 1) === 1);
    } else if (e.type === "CIRCLE" || e.type === "ARC") {
      const x = num(e, 10), y = num(e, 20), r = num(e, 40) || 0; pt(x - r, y - r); pt(x + r, y + r);
    } else {
      let x = null; // single linear pass: pair each 10 with the next 20
      for (const [c, raw] of e.g) { if (c === 10) x = toNum(raw); else if (c === 20 && x !== null) { pt(x, toNum(raw)); vertices++; x = null; } }
    }
  }
  const total = model.length;
  res.info.entities = total; res.info.vertices = vertices; res.info.paperSpace = paper;
  if (bbox[0] !== Infinity) res.info.bounds = { minX: bbox[0], minY: bbox[1], width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] };
  if (!total) add("danger", "No model-space drawing entities were found. The geometry may be inside an unreferenced block or a paper-space layout. Check the drawing in your CAD program before exporting it again.");
  else if (paper) add("info", `${paper} object(s) are in paper space (layouts) and were not checked; most laser programs import model space.`, paper);
  if (res.info.legacyEncoding) add("info", "The file is not UTF-8 text; it declares Windows-1252 (ANSI_1252) and was read that way.");
  if (badCoords) add("info", `${badCoords} object(s) have missing or non-numeric coordinates and were left out of the geometry checks.`, badCoords);
  if (res.info.version && VER[res.info.version] === undefined) add("warn", `Unknown DXF version "${res.info.version}".`);
  if (res.info.units === undefined || res.info.units === 0) add("info", "The file does not state its units ($INSUNITS missing or unitless). Check the size after import; the program may assume inches or millimeters.");
  for (const [t, n] of res.counts) { const r = RISKY.get(t); if (r) add(r[0], `${n} × ${t}: ${r[1]}.`, n); }
  for (const [name, l] of res.layers) if (l.entities && (l.off || l.frozen)) add("warn", `Layer "${name}" is ${l.off ? "turned off" : "frozen"} and holds ${l.entities} object(s); they may be hidden or skipped on import.`, l.entities);
  if (gray) add("info", `${gray} object(s): Some objects use gray indexed CAD colors. Depending on the importing software and background, these may be difficult to see. Check their appearance after import.`, gray);
  if (nonZeroZ) add("warn", `${nonZeroZ} object(s): Non-zero Z coordinates were detected in the checked coordinate fields. If parts are missing or distorted after import, inspect the drawing's elevation and orientation in your CAD program. This check does not detect every form of 3D geometry.`, nonZeroZ);
  if (dupLines) add("warn", `${dupLines} potential duplicate straight line(s) found: their endpoint coordinates match within the check's coordinate precision (${COORD_PRECISION} units). Overlapping lines may be cut twice. Verify them before removing anything.`, dupLines);
  if (nearClosed) add("warn", `${nearClosed} open polyline(s) almost close (start and end are less than ${tol} units apart). They may not be treated as closed shapes for fills or offsets.`, nearClosed);
  if (shortSegs) add("info", `${shortSegs} very short straight segment(s) (under ${shortTol} units). Many tiny segments can slow the machine or cause stutter.`, shortSegs);
  if (res.info.bounds) {
    const b = res.info.bounds;
    if (Math.max(Math.abs(b.minX), Math.abs(b.minY)) > 1e5) add("warn", "The drawing coordinates lie very far from the origin (0,0). After import it may be off the work area or appear invisible; use the program's 'zoom to fit' or move it to the origin.");
    if (b.width === 0 && b.height === 0) add("warn", "The checked coordinates have zero extent.");
  }
  if (!res.findings.some((f) => f.sev !== "info")) add("ok", "No problems or warnings were detected by the implemented checks. This does not confirm that the drawing is complete or ready to cut. Review any notes and always preview it in your laser software.");
  return res;
}
