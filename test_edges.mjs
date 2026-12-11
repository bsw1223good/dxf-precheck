// node test_edges.mjs  — release edge cases requested by the paid-product review (GEO-01..24 subset)
import assert from "node:assert/strict";
import { repair, RepairError } from "./repair.js";
const ent = (...e) => `0\nSECTION\n2\nENTITIES\n${e.join("")}0\nENDSEC\n0\nEOF\n`;
const L = (x1, y1, x2, y2, o = {}) => `0\nLINE\n8\n${o.layer ?? "0"}\n${o.color ? `62\n${o.color}\n` : ""}${o.ps ? "67\n1\n" : ""}10\n${x1}\n20\n${y1}\n30\n${o.z ?? 0}\n11\n${x2}\n21\n${y2}\n31\n${o.z ?? 0}\n`;
const C = (x, y, r, o = {}) => `0\nCIRCLE\n8\n${o.layer ?? "0"}\n10\n${x}\n20\n${y}\n30\n0\n40\n${r}\n${o.tilt ? "210\n0.5\n220\n0\n230\n0.866\n" : ""}`;
const withBlocks = (blocks, ents) => `0\nSECTION\n2\nBLOCKS\n${blocks}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
const B = (name, body) => `0\nBLOCK\n8\n0\n2\n${name}\n70\n0\n10\n0\n20\n0\n30\n0\n${body}0\nENDBLK\n8\n0\n`;
const I = (name, o = {}) => `0\nINSERT\n8\n${o.layer ?? "0"}\n2\n${name}\n10\n${o.x ?? 0}\n20\n${o.y ?? 0}\n30\n0\n${o.sx ? `41\n${o.sx}\n` : ""}${o.sy ? `42\n${o.sy}\n` : ""}${o.rot ? `50\n${o.rot}\n` : ""}`;
const R = (dxf, tol = 0.01) => repair(dxf, { gapTol: tol });
let n = 0; const t = (name, fn) => { try { fn(); n++; console.log("ok  ", name); } catch (e) { console.log("FAIL", name, e.message); process.exitCode = 1; } };
const refuses = (dxf, re) => assert.throws(() => R(dxf), (e) => e instanceof RepairError && re.test(e.message));

t("GEO-01 reversed duplicate line removed", () => { const r = R(ent(L(0, 0, 10, 0), L(10, 0, 0, 0))).report; assert.equal(r.removed.exactDuplicates, 1); });
t("GEO-02 fully contained straight line removed", () => { const r = R(ent(L(0, 0, 10, 0), L(2, 0, 5, 0))).report; assert.equal(r.removed.overlapped, 1); assert.equal(r.output.openPaths, 1); });
t("GEO-03 partial overlap kept (documented: only fully covered lines are removed)", () => { const r = R(ent(L(0, 0, 10, 0), L(5, 0, 15, 0))).report; assert.equal(r.removed.overlapped + r.removed.exactDuplicates, 0); });
t("GEO-04 coincident lines on different layers both kept", () => { const r = R(ent(L(0, 0, 10, 0, { layer: "CUT" }), L(0, 0, 10, 0, { layer: "ENGRAVE" }))).report; assert.equal(r.removed.exactDuplicates, 0); });
t("GEO-05 coincident lines with different colours both kept", () => { const r = R(ent(L(0, 0, 10, 0, { color: 1 }), L(0, 0, 10, 0, { color: 5 }))).report; assert.equal(r.removed.exactDuplicates, 0); });
t("GEO-06 three-way junction: not joined, reported", () => { const r = R(ent(L(0, 0, 10, 0), L(10, 0, 20, 0), L(10, 0, 10, 10))).report; assert.equal(r.joins, 0); assert.ok(r.junctionsLeftOpen >= 1); });
t("GEO-07 four-way junction: not joined, reported", () => { const r = R(ent(L(0, 0, 10, 0), L(10, 0, 20, 0), L(10, 0, 10, 10), L(10, 0, 10, -10))).report; assert.equal(r.joins, 0); assert.ok(r.junctionsLeftOpen >= 1); });
t("GEO-08 tolerance boundary is inclusive (gap 0.009 & 0.01 joined, 0.0101 not)", () => {
  assert.equal(R(ent(L(0, 0, 10, 0), L(10.009, 0, 20, 0))).report.joins, 1);
  assert.equal(R(ent(L(0, 0, 10, 0), L(10.01, 0, 20, 0)), 0.0100001).report.joins, 1);
  assert.equal(R(ent(L(0, 0, 10, 0), L(10.0101, 0, 20, 0))).report.joins, 0);
});
t("GEO-09 zero-length line removed and counted", () => { const r = R(ent(L(0, 0, 10, 0), L(5, 5, 5, 5))).report; assert.equal(r.removed.zeroLength, 1); });
t("GEO-13 nested INSERT expanded with transforms", () => { const r = R(withBlocks(B("IN", L(0, 0, 1, 0)) + B("OUT", I("IN", { x: 5 })), I("OUT", { x: 10, rot: 90 }))); assert.equal(r.report.input.segments, 1); assert.match(r.dxf, /\n10\r?\n10\r?\n20\r?\n5\r?\n30\r?\n0\r?\n11\r?\n10\r?\n21\r?\n6\r?\n/); });
t("GEO-14 uniformly scaled block keeps proportions", () => { const r = R(withBlocks(B("S", C(0, 0, 1)), I("S", { sx: 2, sy: 2 }))); assert.match(r.dxf, /\n40\r?\n2(\.0+)?\r?\n/); });
t("GEO-15 unequally scaled circle refused with explanation", () => refuses(withBlocks(B("S", C(0, 0, 1)), I("S", { sx: 2, sy: 1 })), /unequal X\/Y scaling/));
t("GEO-16 tilted circle refused with explanation", () => refuses(ent(C(0, 0, 1, { tilt: 1 })), /tilted plane/));
t("GEO-21 paper-space objects not included, and listed as not copied", () => { const r = R(ent(L(0, 0, 10, 0), L(0, 5, 10, 5, { ps: 1 }))).report; assert.equal(r.input.segments, 1); assert.deepEqual(r.input.skipped, { "PAPER-SPACE OBJECT": 1 }); });
t("GEO-22 self-referencing block refused, no infinite loop", () => refuses(withBlocks(B("A", I("A")), I("A")), /nested too deeply|contain themselves/));
t("GEO-24 already-clean drawing: nothing removed or joined", () => { const r = R(ent(L(0, 0, 10, 0), L(0, 5, 10, 5))).report; assert.equal(r.joins + r.removed.exactDuplicates + r.removed.overlapped + r.removed.zeroLength, 0); });
t("Z coordinates dropped in output", () => { const r = R(ent(L(0, 0, 10, 0, { z: 7 }))); assert.doesNotMatch(r.dxf, /\n30\r?\n7/); });
t("output header has no drawing-unit field (R12) — units must be chosen on import", () => { const r = R(ent(L(0, 0, 10, 0))); assert.doesNotMatch(r.dxf, /INSUNITS/); });
t("TEXT-only drawing: valid empty output, TEXT reported", () => { const r = R(ent("0\nTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n1\nHi\n")).report; assert.equal(r.input.segments, 0); assert.deepEqual(r.input.skipped, { TEXT: 1 }); });
t("300,000 separate lines (many paths) do not overflow the call stack", () => { const e = []; for (let i = 0; i < 300000; i++) e.push(L((i % 1000) * 3, Math.floor(i / 1000) * 3, (i % 1000) * 3 + 1.5, Math.floor(i / 1000) * 3 + 1)); const r = R(ent(e.join(""))).report; assert.equal(r.output.openPaths, 300000); });
console.log(process.exitCode ? "SOME FAILED" : `ALL OK (${n} tests)`);
