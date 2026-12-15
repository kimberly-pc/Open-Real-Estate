// DOM glue for taskpane.html. NOT exercised in desktop Excel or any browser.
import { runOnSelectionSafe, runOnTextSafe } from "./pane.mjs";

const $ = (id) => document.getElementById(id);

function render(r) {
  if (!r.ok) {
    $("verdict").textContent = "Error";
    $("messages").textContent = r.error;
    $("summary").textContent = "";
    return;
  }
  const s = r.summary;
  $("verdict").textContent = s.valid ? "Valid" : `Not valid (${s.errorCount} errors)`;
  $("messages").textContent = s.messages.map((m) => `${m.severity}: ${m.text}`).join("\n");
  $("summary").textContent = s.valid
    ? `Year 1 NOI ${s.year1NOI}\nValue ${s.value} (${s.valueSource})\nUnlevered IRR ${s.unleveredIRRPercent}%`
    : "";
}

const sheetOpt = () => ({ sheetName: $("sheet").value.trim() || undefined });

Office.onReady(() => {
  $("run").onclick = async () => render(await runOnSelectionSafe(Excel, sheetOpt()));
  $("file").onchange = async (e) => {
    const f = e.target.files[0];
    if (f) render(await runOnTextSafe(Excel, await f.text(), sheetOpt()));
  };
});
