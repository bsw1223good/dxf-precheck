import { count, statsAllowed, setStatsAllowed, onStatsChange } from "./count.js";
import { analyze, decodeDxf } from "./core.js";
import { repair, RepairError } from "./repair.js";

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const LABEL = { danger: "Problem", warn: "Check", info: "Note", ok: "OK" };
const MAX = 50 * 1024 * 1024;
let req = 0,
  lastText = null,
  lastName = "";

$("file").addEventListener("change", async () => {
  const f = $("file").files[0];
  const my = ++req;
  $("out").hidden = true;
  $("status").innerHTML = "";
  lastText = null;
  lastName = "";
  $("fixcard").hidden = true;
  $("fixout").innerHTML = ""; // never keep a previous file
  if (!f) return;
  try {
    if (f.size > MAX) throw new Error("File is too large (limit 50 MB).");
    $("status").innerHTML = `<div class="empty" role="status">Checking ${esc(f.name)}…</div>`;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (my !== req) return;
    const r = analyze(bytes);
    const dec = r.ok ? decodeDxf(bytes) : null;
    lastText = dec && !dec.error ? dec.text : null;
    lastName = f.name;
    $("fixcard").hidden = !lastText;
    $("fixout").innerHTML = "";
    const sevs = { danger: 0, warn: 0, info: 0 };
    r.findings.forEach((x) => {
      if (sevs[x.sev] !== undefined) sevs[x.sev]++;
    });
    $("find").innerHTML = r.findings
      .map(
        (x) =>
          `<div class="f ${x.sev === "ok" ? "info" : x.sev}"><span class="tag ${x.sev === "ok" ? "info" : x.sev}">${LABEL[x.sev]}</span>${esc(x.msg)}</div>`,
      )
      .join("");
    const ex = r.info.bounds;
    const ver = r.info.versionName ? "DXF " + r.info.versionName : r.info.version || "?";
    $("sum").innerHTML = r.ok
      ? `<div class="crit"><b>${sevs.danger}</b>problems</div><div><b>${sevs.warn}</b>to check</div><div><b>${r.info.entities}</b>model-space objects</div><div><b>${esc(ver)}</b>version</div>` +
        (ex
          ? `<div><b>${ex.width.toFixed(2)} × ${ex.height.toFixed(2)}</b>approximate coordinate bounds (drawing units)</div>`
          : "")
      : `<div class="crit"><b>${sevs.danger}</b>problems</div>`;
    const L = [...r.layers.entries()];
    $("layers").textContent = L.length
      ? L.map(
          ([n, l]) =>
            `${n}: ${l.entities} object(s)${l.off ? ", OFF" : ""}${l.frozen ? ", FROZEN" : ""}, color ${l.color}`,
        ).join("\n")
      : "(no layer table)";
    $("out").hidden = false;
    $("status").innerHTML = `<div class="empty" role="status">Checked: ${esc(f.name)}</div>`;
    count("dxfcheck", r.ok ? "run-ok" : "run-rejected");
  } catch (e) {
    if (my !== req) return;
    count("dxfcheck", "run-error");
    $("status").innerHTML = `<div class="error" role="alert">${esc((e && e.message) || String(e))}</div>`;
  }
});

// two steps: "Clean" shows what will change; the download link appears only after the report is shown
let fixUrl = null;
$("fix").addEventListener("click", () => {
  if (!lastText) return;
  if (fixUrl) {
    URL.revokeObjectURL(fixUrl);
    fixUrl = null;
  }
  const tol = Number($("tol").value);
  try {
    const { dxf, report: rp } = repair(lastText, { gapTol: tol });
    fixUrl = URL.createObjectURL(new Blob([dxf], { type: "application/dxf" }));
    const fname = lastName.replace(/\.dxf$/i, "") + " (cleaned).dxf";
    const sk = Object.entries(rp.input.skipped)
      .map(([k, v]) => `${v} × ${k}`)
      .join(", ");
    const ren = rp.renamedLayers.map(([o, n]) => `“${o}” → “${n}”`).join(", ");
    $("fixout").innerHTML =
      `<div class="note info" role="status">Changes: removed ${rp.removed.exactDuplicates} exact duplicate(s), ${rp.removed.overlapped} overlapped line(s) and ${rp.removed.zeroLength} zero-length line(s); made ${rp.joins} join(s)${rp.junctionsLeftOpen ? `; left ${rp.junctionsLeftOpen} junction(s) where three or more ends meet unjoined` : ""}. Result: ${rp.output.closedShapes} closed shape(s) (including ${rp.output.circles} circle(s)) and ${rp.output.openPaths} open path(s) on ${rp.output.layers} layer(s).</div>` +
      (sk
        ? `<div class="note warn">Not copied (not lines, arcs, circles or polylines): ${esc(sk)}. Convert them in your CAD program if you need them.</div>`
        : "") +
      (ren ? `<div class="note warn">Layer names changed for DXF R12: ${esc(ren)}.</div>` : "") +
      (Object.keys(rp.hiddenLayersLeftOut).length
        ? `<div class="note warn">Left out because their layer is turned off or frozen: ${esc(
            Object.entries(rp.hiddenLayersLeftOut)
              .map(([l, n]) => `${n} object(s) on “${l}”`)
              .join(", "),
          )}.</div>`
        : "") +
      `<div class="note info">Units: the original drawing is in ${esc(rp.originalUnits)}. DXF R12 has no unit field, so choose these units when importing the cleaned file.</div>` +
      `<p><a class="btn" href="${fixUrl}" download="${esc(fname)}">Download cleaned DXF</a></p>`;
    count("dxfcheck", "fix-ok");
  } catch (e) {
    $("fixout").innerHTML =
      `<div class="error" role="alert">No file was created. ${esc(e instanceof RepairError ? e.message : "Unexpected error.")}</div>`;
    count("dxfcheck", "fix-error");
  }
});

const statsBox = document.getElementById("stats");
if (statsBox) {
  statsBox.checked = statsAllowed();
  onStatsChange((v) => {
    statsBox.checked = v;
  });
  statsBox.addEventListener("change", () => {
    setStatsAllowed(statsBox.checked);
    if (statsBox.checked) count("dxfcheck", "view");
  });
}
count("dxfcheck", "view");
