// Custom-function entry point. NOT exercised in desktop Excel.
// Registration of the functions with the host is done through Office's custom
// functions API (CustomFunctions.associate); the ids match functions.json.
import { customFunctions } from "./core.mjs";

export const ids = Object.keys(customFunctions);

if (typeof globalThis.CustomFunctions?.associate === "function") {
  for (const id of ids) globalThis.CustomFunctions.associate(id, customFunctions[id]);
}
