import { count, statsAllowed, setStatsAllowed, onStatsChange } from "./count.js";
import { analyze } from "./core.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LABEL = { danger: "Problem", warn: "Check", info: "Note", ok: "OK" };
const MAX = 50 * 1024 * 1024;
let req = 0;

$("file").addEventListener("change", async () => {
  const f = $("file").files[0]; const my = ++req;
  $("out").hidden = true; $("status").innerHTML = "";
  if (!f) return;
  try {
    if (f.size > MAX) throw new Error("File is too large (limit 50 MB).");
    $("status").innerHTML = `<div class="empty" role="status">Checking ${esc(f.name)}…</div>`;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (my !== req) return;
    const r = analyze(bytes);
    const sevs = { danger: 0, warn: 0, info: 0 };
    r.findings.forEach((x) => { if (sevs[x.sev] !== undefined) sevs[x.sev]++; });
    $("find").innerHTML = r.findings.map((x) => `<div class="f ${x.sev === "ok" ? "info" : x.sev}"><span class="tag ${x.sev === "ok" ? "info" : x.sev}">${LABEL[x.sev]}</span>${esc(x.msg)}</div>`).join("");
    const ex = r.info.bounds;
    const ver = r.info.versionName ? "DXF " + r.info.versionName : (r.info.version || "?");
    $("sum").innerHTML = r.ok
      ? `<div class="crit"><b>${sevs.danger}</b>problems</div><div><b>${sevs.warn}</b>to check</div><div><b>${r.info.entities}</b>model-space objects</div><div><b>${esc(ver)}</b>version</div>` + (ex ? `<div><b>${ex.width.toFixed(2)} × ${ex.height.toFixed(2)}</b>approximate coordinate bounds (drawing units)</div>` : "")
      : `<div class="crit"><b>${sevs.danger}</b>problems</div>`;
    const L = [...r.layers.entries()];
    $("layers").textContent = L.length ? L.map(([n, l]) => `${n}: ${l.entities} object(s)${l.off ? ", OFF" : ""}${l.frozen ? ", FROZEN" : ""}, color ${l.color}`).join("\n") : "(no layer table)";
    $("out").hidden = false;
    $("status").innerHTML = `<div class="empty" role="status">Checked: ${esc(f.name)}</div>`;
    count("dxfcheck", r.ok ? "run-ok" : "run-rejected");
  } catch (e) {
    if (my !== req) return;
    count("dxfcheck", "run-error");
    $("status").innerHTML = `<div class="error" role="alert">${esc((e && e.message) || String(e))}</div>`;
  }
});

const statsBox = document.getElementById("stats");
if (statsBox) {
  statsBox.checked = statsAllowed();
  onStatsChange((v) => { statsBox.checked = v; });
  statsBox.addEventListener("change", () => { setStatsAllowed(statsBox.checked); if (statsBox.checked) count("dxfcheck", "view"); });
}
count("dxfcheck", "view");
