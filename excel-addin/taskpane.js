// DOM glue for taskpane.html. NOT exercised in desktop Excel or any browser.
import { runOnSelection, runOnText } from "./pane.mjs";

const $ = (id) => document.getElementById(id);

function render(s) {
  $("verdict").textContent = s.valid ? "Valid" : `Not valid (${s.errorCount} errors)`;
  $("messages").textContent = s.messages.map((m) => `${m.severity}: ${m.text}`).join("\n");
  $("summary").textContent = s.valid
    ? `Year 1 NOI ${s.year1NOI}\nValue ${s.value} (${s.valueSource})\nUnlevered IRR ${s.unleveredIRRPercent}%`
    : "";
}

const sheetOpt = () => ({ sheetName: $("sheet").value.trim() || undefined });

Office.onReady(() => {
  $("run").onclick = async () => render(await runOnSelection(Excel, sheetOpt()));
  $("file").onchange = async (e) => {
    const f = e.target.files[0];
    if (f) render(await runOnText(Excel, await f.text(), sheetOpt()));
  };
});
