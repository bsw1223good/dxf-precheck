// node test_repair.mjs   (PY=<python with ezdxf> adds the geometry oracle checks)
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { repair, readGeometry, dedupe, RepairError } from "./repair.js";
const F = new URL("./fixtures/", import.meta.url).pathname,
  PY = process.env.PY,
  TMP = process.env.TMPDIR || "/tmp";
let n = 0;
const t = (name, fn) => {
  try {
    fn();
    n++;
  } catch (e) {
    console.log("FAIL:", name);
    console.log(e);
    process.exit(1);
  }
};
const fix = (name, opts) => repair(fs.readFileSync(F + name, "utf8"), opts);
const oracle = (a, b) => {
  if (!PY) return null;
  const out = execFileSync(PY, ["-I", F + "geom_oracle.py", a, b, "0.01"])
    .toString()
    .trim()
    .split(" ");
  return { ab: +out[0], ba: +out[1], closedOut: +out[3].split("=")[1] };
};

t(
  "vendor-like file: gaps closed, duplicates removed, blocks (rotated/scaled/mirrored) expanded, text reported",
  () => {
    const r = fix("messy_vendor.dxf");
    assert.equal(r.report.removed.exactDuplicates, 1);
    assert.equal(r.report.removed.overlapped, 1);
    assert.equal(r.report.output.closedShapes, 4);
    assert.deepEqual(r.report.input.skipped, { TEXT: 1 });
    const out = `${TMP}/messy_fixed.dxf`;
    fs.writeFileSync(out, r.dxf);
    const o = oracle(F + "messy_vendor.dxf", out);
    if (o) {
      assert.ok(o.ab <= 0.006 && o.ba <= 0.006, JSON.stringify(o));
      assert.equal(o.closedOut, 4);
    }
  },
);
t("near-closed square becomes one closed polyline; geometry unchanged", () => {
  const r = fix("near_closed.dxf");
  assert.equal(r.report.output.closedShapes, 1);
  assert.equal(r.report.output.openPaths, 0);
  const out = `${TMP}/nc_fixed.dxf`;
  fs.writeFileSync(out, r.dxf);
  const o = oracle(F + "near_closed.dxf", out);
  if (o) assert.ok(o.ab <= 0.006 && o.ba <= 0.006, JSON.stringify(o));
});
t("gap larger than the tolerance stays open (no invented geometry)", () => {
  const r = fix("near_closed.dxf", { gapTol: 1e-4 });
  assert.equal(r.report.output.closedShapes, 0);
});
t("output is ASCII R12 that this checker itself reads back", () => {
  const r = fix("messy_vendor.dxf");
  assert.ok(r.dxf.includes("AC1009"));
  assert.ok(/^[\x00-\x7f]*$/.test(r.dxf));
  const back = readGeometry(r.dxf);
  assert.ok(back.segs.length > 0);
  assert.equal(back.skipped.size, 0);
});
t("bad inputs rejected clearly", () => {
  assert.throws(() => repair("0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n"), /no ENTITIES/);
  assert.throws(() => repair("garbage"), RepairError);
  assert.throws(() => fix("near_closed.dxf", { gapTol: 0 }), /tolerance/);
  assert.throws(() => fix("near_closed.dxf", { gapTol: 1e-6 }), /tolerance/);
  const self =
    "0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nA\n10\n0\n20\n0\n0\nINSERT\n2\nA\n10\n0\n20\n0\n0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nINSERT\n2\nA\n10\n0\n20\n0\n0\nENDSEC\n0\nEOF\n";
  assert.throws(() => repair(self), /nested too deeply/);
});

// ---- R2 regression (GPT R1) ----
t(
  "F02: identical shapes on different layers are kept (no cross-layer dedupe/join); layer colours kept",
  () => {
    const r = fix("r2_layers.dxf");
    assert.equal(r.report.removed.exactDuplicates, 0);
    assert.equal(r.report.output.closedShapes, 2);
    assert.equal(r.report.output.layers, 2);
    assert.match(r.dxf, /LAYER\r\n2\r\nCUT\r\n70\r\n0\r\n62\r\n1\r\n/);
    assert.match(r.dxf, /LAYER\r\n2\r\nENGRAVE\r\n70\r\n0\r\n62\r\n5\r\n/);
    const back = readGeometry(r.dxf);
    assert.equal(
      back.segs.filter((s) => s.layer === "CUT").length,
      back.segs.filter((s) => s.layer === "ENGRAVE").length,
    );
  },
);
t("F01: circle in a non-uniformly scaled block is rejected, not distorted", () => {
  assert.throws(() => fix("r2_nonuniform.dxf"), /unequal X\/Y scaling/);
});
t(
  "F03: extrusion (0,0,-1) arcs/circles are placed correctly (ezdxf oracle); tilted extrusion rejected",
  () => {
    const r = fix("r2_ocs.dxf");
    const out = `${TMP}/ocs_fixed.dxf`;
    fs.writeFileSync(out, r.dxf);
    const o = oracle(F + "r2_ocs.dxf", out);
    if (o) assert.ok(o.ab <= 0.006 && o.ba <= 0.006, JSON.stringify(o));
    assert.throws(() => fix("r2_tilted.dxf"), /tilted plane/);
  },
);
t("F04: missing required coordinate is an error, not 0", () => {
  const txt = "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n1\n20\n2\n11\n5\n0\nENDSEC\n0\nEOF\n";
  assert.throws(() => repair(txt), /missing a required value \(group 21\)/);
  const lw =
    "0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\n0\n90\n3\n70\n0\n10\n0\n20\n0\n10\n1\n20\n0\n0\nENDSEC\n0\nEOF\n";
  assert.throws(() => repair(lw), /vertex count/);
});
t("F05/F06: a parallel line 0.02 away is kept; a 3-way junction is not chained", () => {
  const r = fix("r2_near.dxf");
  assert.equal(r.report.removed.exactDuplicates + r.report.removed.overlapped, 0);
  assert.equal(r.report.junctionsLeftOpen >= 1, true);
  const back = readGeometry(r.dxf);
  assert.equal(back.segs.length, 5);
  const out = `${TMP}/near_fixed.dxf`;
  fs.writeFileSync(out, r.dxf);
  const o = oracle(F + "r2_near.dxf", out);
  if (o) assert.ok(o.ab <= 0.006 && o.ba <= 0.006);
});
t("F07: layer names that collide after renaming stay separate and are reported", () => {
  const r = fix("r2_names.dxf");
  assert.equal(r.report.output.layers, 2);
  assert.ok(r.report.renamedLayers.length >= 1);
  const names = [...r.dxf.matchAll(/\r\nLAYER\r\n2\r\n([^\r]*)\r\n/g)].map((m) => m[1]);
  assert.equal(new Set(names.map((n) => n.toUpperCase())).size, 2);
});

// ---- R3 regression (GPT R2) ----
t(
  "R2-01: objects on hidden (off) and frozen layers are left out and reported; units reported, not written",
  () => {
    const r = fix("r3_hidden.dxf");
    assert.deepEqual(r.report.hiddenLayersLeftOut, { OFF: 1, FROZEN: 1 });
    assert.equal(r.report.input.segments, 1);
    assert.equal(r.report.originalUnits, "millimetres");
    assert.ok(!r.dxf.includes("$INSUNITS"));
    assert.ok(!/\r\n62\r\n-/.test(r.dxf));
  },
);
t(
  "R2-02/03/04: 0.005-apart parallels kept; one-sided match not joined; arc not bridged to a line 0.005 away",
  () => {
    const r = fix("r3_precision.dxf");
    assert.equal(r.report.removed.exactDuplicates + r.report.removed.overlapped, 0);
    const back = readGeometry(r.dxf);
    assert.equal(back.segs.length, 7);
    // the only join is between the two parallel lines' left ends (0.005 apart, each other's unique partner);
    // the 3-way area at x=25 and the arc/line pair are not joined
    assert.equal(r.report.joins, 1);
    assert.ok(r.report.junctionsLeftOpen >= 1);
    const out = `${TMP}/prec_fixed.dxf`;
    fs.writeFileSync(out, r.dxf);
    const o = oracle(F + "r3_precision.dxf", out);
    if (o) assert.ok(o.ab <= 0.006 && o.ba <= 0.006, JSON.stringify(o));
  },
);
t("R2-05: invalid derived dimensions rejected", () => {
  const big = "0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\n0\n10\n0\n20\n0\n40\n1e300\n0\nENDSEC\n0\nEOF\n";
  assert.throws(() => repair(big), RepairError);
});

// ---- R4 regression (GPT R3) ----
t(
  "R3-01: layer names are case-insensitive (hidden layer referenced in other case stays hidden); R3-03 unit codes",
  () => {
    const r = fix("r4_case.dxf");
    assert.equal(r.report.input.segments, 1);
    assert.deepEqual(Object.values(r.report.hiddenLayersLeftOut), [1]);
    assert.equal(r.report.originalUnits, "microns");
    assert.equal(
      repair("0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n0\nENDSEC\n0\nEOF\n").report
        .originalUnits,
      "not specified",
    );
    assert.equal(
      repair(
        "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n99\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n0\n0\nENDSEC\n0\nEOF\n",
      ).report.originalUnits,
      "unknown unit code 99",
    );
  },
);
t("R3-02: a near-full arc and a tiny arc with matching ends are not duplicates", () => {
  const a = { kind: "arc", c: [0, 0], r: 1, a0: 0, a1: 359.9999999, layer: "0", group: "0|L" };
  const b = { kind: "arc", c: [0, 0], r: 1, a0: 359.9999999, a1: 0, layer: "0", group: "0|L" };
  assert.equal(dedupe([a, b], 1e-6, 0.01).segs.length, 2);
  assert.equal(dedupe([a, { ...a }], 1e-6, 0.01).segs.length, 1);
});
t("R3-05: per-object colours kept; same line in two colours stays twice; true colour rejected", () => {
  const r = fix("r4_colors.dxf");
  assert.equal(r.report.removed.exactDuplicates, 0);
  const back = readGeometry(r.dxf);
  assert.deepEqual(back.segs.map((s) => s.color).sort(), [1, 1, 5]);
  assert.throws(() => fix("r4_truecolor.dxf"), /true colour/);
});

// ---- R5 regression (GPT R4) ----
t(
  "R4-01/02: RGB layer colour rejected; BYBLOCK child takes the BYLAYER insert's layer colour, not its own layer's",
  () => {
    assert.throws(() => fix("r5_layer_rgb.dxf"), /true colour/);
    const r = fix("r5_byblock.dxf");
    const back = readGeometry(r.dxf);
    assert.equal(back.segs.length, 1);
    assert.equal(back.segs[0].color, 1);
    assert.equal(back.segs[0].layer, "CHILD");
  },
);
console.log(`ALL OK (${n} tests)`);
