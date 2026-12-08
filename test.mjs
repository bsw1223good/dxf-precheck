// Run: node test.mjs  (fixtures built by fixtures/gen.py with ezdxf)
import { analyze } from "./core.js";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
let n = 0; const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error("FAIL:", name); throw e; } };
const A = (f) => analyze(new Uint8Array(readFileSync("fixtures/" + f)));
const has = (r, sev, re) => r.findings.some(x => (!sev || x.sev === sev) && re.test(x.msg));
t("clean file: only ok", () => { const r = A("clean.dxf"); assert.ok(r.ok); assert.ok(has(r, "ok", /No problems or warnings were detected/)); assert.equal(r.findings.filter(f => f.sev === "danger" || f.sev === "warn").length, 0); assert.equal(r.info.units, 4); assert.equal(r.info.version, "AC1024"); assert.equal(Math.round(r.info.bounds.width), 50); });
t("duplicate lines (reversed direction too)", () => { const r = A("dup_lines.dxf"); assert.ok(has(r, "warn", /^1 potential duplicate straight line/)); });
t("near-closed polyline", () => assert.ok(has(A("near_closed.dxf"), "warn", /almost close/)));
t("text needs outlines", () => assert.ok(has(A("text.dxf"), "warn", /TEXT: text/)));
t("layer off", () => assert.ok(has(A("layer_off.dxf"), "warn", /Layer "HIDDEN" is turned off and holds 1/)));
t("layer frozen", () => assert.ok(has(A("layer_frozen.dxf"), "warn", /Layer "FROZEN" is frozen/)));
t("3D Z", () => assert.ok(has(A("z3d.dxf"), "warn", /Non-zero Z coordinates/)));
t("far from origin", () => assert.ok(has(A("far.dxf"), "warn", /far from the origin/)));
t("unitless", () => assert.ok(has(A("unitless.dxf"), "info", /does not state its units/)));
t("light colors", () => assert.ok(has(A("light_color.dxf"), "info", /^1 object\(s\): Some objects use gray indexed/)));
t("drawing only inside a block", () => assert.ok(has(A("only_block.dxf"), "danger", /No model-space drawing entities/)));
t("block reference flagged, block contents not counted as model space", () => { const r = A("insert.dxf"); assert.ok(has(r, "warn", /INSERT/)); assert.equal(r.counts.get("CIRCLE"), undefined); });
t("short segments", () => assert.ok(has(A("short_segs.dxf"), "info", /very short straight segment/)));
t("spline", () => assert.ok(has(A("spline.dxf"), "warn", /SPLINE/)));
t("hatch", () => assert.ok(has(A("hatch.dxf"), "warn", /HATCH/)));
t("R12 readable", () => { const r = A("r12.dxf"); assert.ok(r.ok); assert.equal(r.info.version, "AC1009"); assert.equal(r.counts.get("LINE"), 1); });
t("binary DXF detected", () => { const r = A("binary.dxf"); assert.equal(r.ok, false); assert.ok(has(r, "danger", /binary DXF/)); });
t("DWG detected", () => assert.ok(has(A("fake.dwg"), "danger", /DWG file/)));
t("not a DXF", () => { const r = A("not_dxf.dxf"); assert.equal(r.ok, false); assert.ok(has(r, "danger", /not look like/)); });
t("empty", () => assert.ok(has(A("empty.dxf"), "danger", /empty/)));
t("string input works", () => assert.ok(analyze(readFileSync("fixtures/clean.dxf", "utf8")).ok));
t("input is never modified", () => { const b = new Uint8Array(readFileSync("fixtures/dup_lines.dxf")); const copy = b.slice(); analyze(b); assert.deepEqual(b, copy); });

// ---- R2 regression (GPT review R1 §9) ----
const S = (s) => analyze(s);
const mini = (ents, extra = "") => `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n4\n${extra}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
const LINE = (x1, y1, x2, y2, more = "") => `0\nLINE\n8\n0\n${more}10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;
t("R2-01 HTML in version string is data only", () => { const r = S(mini(LINE(0, 0, 5, 0)).replace("AC1015", '<img src=x onerror=alert(1)>')); assert.ok(r.ok); assert.equal(r.info.version, '<img src=x onerror=alert(1)>'); assert.ok(has(r, "warn", /Unknown DXF version/)); });
t("R2-02 __proto__ / constructor layer names", () => { const r = S(mini(LINE(0, 0, 5, 0).replace("8\n0\n", "8\n__proto__\n") + LINE(0, 1, 5, 1).replace("8\n0\n", "8\nconstructor\n") + `0\nTEXT\n8\n__proto__\n10\n0\n20\n0\n1\nx\n`)); assert.equal(r.layers.get("__proto__").entities, 2); assert.equal(r.layers.get("constructor").entities, 1); assert.equal(({}).polluted, undefined); });
t("R2-03 truncated / unclosed / no EOF rejected", () => { const full = mini(LINE(0, 0, 5, 0)); assert.ok(has(S(full.slice(0, full.indexOf("ENDSEC", full.indexOf("ENTITIES")))), "danger", /not closed|truncated|middle/)); assert.ok(has(S(full.replace("0\nEOF\n", "")), "danger", /EOF/)); assert.ok(has(S(full.replace(/\n21\n0\n/, "\n21\n")), "danger", /middle of a group|expected a group code|truncated/)); });
t("R2-04 paper-space only", () => { const r = A("paper_only.dxf"); assert.ok(has(r, "danger", /No model-space drawing entities/)); });
t("R2-04b paper-space object excluded from counts", () => { const r = S(mini(LINE(0, 0, 5, 0) + LINE(0, 0, 9, 9, "67\n1\n"))); assert.equal(r.counts.get("LINE"), 1); assert.ok(has(r, "info", /paper space/)); });
t("R2-05 old POLYLINE with VERTEX/SEQEND counted once, near-closed detected", () => { const r = A("old_polyline.dxf"); assert.equal(r.counts.get("POLYLINE"), 1); assert.equal(r.counts.get("VERTEX"), undefined); assert.equal(r.counts.get("SEQEND"), undefined); assert.ok(has(r, "warn", /almost close/)); });
t("R2-06 same XY different Z not duplicates", () => { const r = A("same_xy_diff_z.dxf"); assert.ok(!has(r, null, /duplicate/)); assert.ok(has(r, "warn", /Non-zero Z/)); });
t("R2-07 bulge segment not counted as short straight segment", () => { const r = A("arc_bulge.dxf"); assert.ok(!has(r, null, /short straight segment/)); });
t("R2-08 short closing segment counted", () => assert.ok(has(A("short_closing.dxf"), "info", /^1 very short straight segment/)));
t("R2-09 elevation detected", () => assert.ok(has(A("elevation.dxf"), "warn", /Non-zero Z/)));
t("R2-10 true-color override not reported as gray", () => assert.ok(!has(A("truecolor_override.dxf"), null, /gray indexed/)));
t("R2-11 legacy code page read and noted", () => { const r = A("cp1252.dxf"); assert.ok(r.ok); assert.ok(has(r, "info", /declares Windows-1252/)); assert.ok(r.layers.has("Schicht_Größe")); });
t("R2-12 large file is linear (40k lines < 3 s, entity with many points)", () => { let s = ""; for (let i = 0; i < 40000; i++) s += LINE(i, 0, i, 1); let big = "0\nHATCH\n8\n0\n"; for (let i = 0; i < 50000; i++) big += `10\n${i}\n20\n${i}\n`; const t0 = Date.now(); const r = S(mini(s + big)); assert.ok(r.ok); assert.ok(Date.now() - t0 < 3000, "took " + (Date.now() - t0)); });
t("R2-13 findings never contain raw HTML-escaped needs (UI escapes) — layer name kept as data", () => { const r = S(mini(LINE(0, 0, 5, 0).replace("8\n0\n", "8\n<b>x</b>\n"))); assert.ok(r.layers.has("<b>x</b>")); });

// ---- R3 regression (GPT review R2) ----
t("R3-01a section without name rejected", () => assert.ok(has(S(mini(LINE(0, 0, 5, 0)).replace("0\nSECTION\n2\nENTITIES\n", "0\nSECTION\n9\nENTITIES\n")), "danger", /no name/)));
t("R3-01b missing / non-numeric LINE coords excluded, no fake duplicate", () => { const bad = `0\nLINE\n8\n0\n10\n0\n20\n0\n`; const r = S(mini(bad + bad + LINE(0, 0, "abc", 0))); assert.ok(r.ok); assert.ok(!has(r, null, /duplicate/)); assert.ok(has(r, "info", /^3 object\(s\) have missing or non-numeric/)); });
t("R3-02 3D polyline (flag 8) excluded from gap/short checks", () => { const r = A("poly3d.dxf"); assert.ok(!has(r, null, /short straight segment|almost close/)); });
t("R3-03 layer true color suppresses gray warning for BYLAYER", () => { const r = A("layer_truecolor.dxf"); assert.ok(!has(r, null, /gray indexed/)); });
t("R3-03b layer ACI gray without true color still warns", () => assert.ok(has(A("layer_gray.dxf"), "info", /gray indexed/)));
t("R3-04 unsupported code page rejected with exact text", () => { const r = A("cp949.dxf"); assert.equal(r.ok, false); assert.ok(r.findings.some(f => f.msg === "This DXF uses an unsupported text encoding. To avoid incorrect layer information, export it again as a UTF-8 text DXF in your CAD program.")); });

// ---- R4 regression (GPT review R3) ----
t("R4-01 empty / whitespace coordinates are not zero", () => { const blank = `0\nLINE\n8\n0\n10\n\n20\n   \n11\n0\n21\n0\n`; const r = S(mini(blank + blank)); assert.ok(r.ok); assert.ok(!has(r, null, /duplicate|short straight/)); assert.ok(has(r, "info", /^2 object\(s\) have missing or non-numeric/)); });
t("R4-02 pre-2007 file with non-1252 code page rejected even if bytes happen to be valid UTF-8", () => { const enc = new TextEncoder(); const txt = mini(LINE(0, 0, 5, 0).replace("8\n0\n", "8\nÄÖ\n"), "9\n$DWGCODEPAGE\n3\nANSI_949\n"); const r = analyze(enc.encode(txt)); assert.equal(r.ok, false); assert.ok(has(r, "danger", /unsupported text encoding/)); });
t("R4-02b pre-2007 ANSI_1252 with high bytes read as Windows-1252", () => { const txt = mini(LINE(0, 0, 5, 0).replace("8\n0\n", "8\nÄÖ\n"), "9\n$DWGCODEPAGE\n3\nANSI_1252\n"); const bytes = Uint8Array.from([...txt].map(c => c.charCodeAt(0))); const r = analyze(bytes); assert.ok(r.ok); assert.ok(r.layers.has("ÄÖ")); });
t("R4-02c 2007+ file must be UTF-8", () => { const txt = mini(LINE(0, 0, 5, 0).replace("8\n0\n", "8\nÄÖ\n")).replace("AC1015", "AC1024"); const bytes = Uint8Array.from([...txt].map(c => c.charCodeAt(0))); const r = analyze(bytes); assert.equal(r.ok, false); assert.ok(has(r, "danger", /unsupported text encoding/)); const ok = analyze(new TextEncoder().encode(txt)); assert.ok(ok.ok); assert.ok(ok.layers.has("ÄÖ")); });
console.log(`ALL OK (${n} tests)`);
