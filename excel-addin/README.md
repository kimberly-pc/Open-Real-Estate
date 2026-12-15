# ORE Excel add-in (scaffold)

**Status: scaffold. Nothing here has been loaded in desktop Excel.** It is the
starting point for issue #33: an Office.js task pane and custom functions over
the reference engine. Scope is **validate and run only**; open/edit/save in
place and the ORE Excel Layout round trip are not built.

No dependencies and no bundler: plain ES modules that import
`../engine/dist/index.js` (built by `npm run build` at the repo root) and
`../validator/ore-validate-standalone.mjs`. Serve the **repo root** statically.

## Files

| File | What |
|---|---|
| `core.mjs` | DOM-free, Office-free: `.ore` text to validation verdict, messages and a flat engine summary; the custom-function implementations |
| `functions.json` | Custom-function metadata: `ORE.NOI(ore, [year])`, `ORE.VALUE(ore, [method])`, `ORE.IRR(ore, [levered])` |
| `functions.mjs` | Associates the functions with the host (guarded; no-op outside a host) |
| `pane.mjs` | Task-pane logic with the Excel namespace injected (read selection, run, write summary and messages to a sheet) |
| `taskpane.html`, `taskpane.js` | The pane UI and DOM glue |
| `manifest.xml` | Hand-written task-pane manifest (placeholder Id, `https://localhost:3000`) |
| `serve.mjs` | Tiny static server for the repo root (`npm run serve`) |

The custom functions take the `.ore` text held in a cell (for example pasted
as one cell, or the pane's chunks joined). Invalid files raise an error with
the first validation message instead of returning numbers.

## Verified here (`npm test` in this folder, also in the root `npm test`)

- Every file in `examples/` validates through the core and gives the same
  Year 1 NOI, stabilized NOI, concluded value and IRRs as the engine goldens;
  the custom-function implementations return the golden NOI by year, and
  concluded, DCF and direct cap values.
- Invalid and unparseable input gives no numbers; bad arguments throw.
- `functions.json` parses and lists exactly the implemented functions.
- `manifest.xml` parses as XML and has the task-pane elements (tag-balance
  check in the test, and a one-off parse with a standard XML parser).
- The pane logic runs against a hand-made stub of the Excel object model.

## Not verified (needs a human on desktop Excel)

Loading the manifest, sideloading, the task pane rendering, custom-function
registration and calling (`CustomFunctions.associate`, the `ExtendedOverrides`
wiring the manifest does **not** yet contain), and whether the real Office.js
calls in `pane.mjs` (`getSelectedRange`, `getResizedRange`, `values`) behave as
the stub assumes. Also untested: an https certificate for localhost, file
picker use inside the pane, error display for a throwing custom function.

## Sideload checklist (for a person)

1. `npm run build` at the repo root, then `npm run serve` here, over https
   (Office hosts expect https; a local dev certificate is needed, plain
   `serve.mjs` is http only).
2. Sideload `manifest.xml` using the host's documented sideloading route for
   your platform; fix whatever the host's manifest validation reports.
3. Open the pane; select cells holding an example's text; "Validate and run
   selection"; compare to `engine/golden/*.golden.json`.
4. Add the custom-functions section to the manifest (not written here, since it
   cannot be checked), point it at `functions.json` and a runtime page that
   loads `functions.mjs`; try `=ORE.NOI(A1)`.
5. Record what failed in the issue.

## Open decisions (maintainer)

- **Publish location**: npm package (needs the engine published first, as the
  issue says), or a hosted static site.
- **Manifest hosting and the production URL** replacing `localhost`, plus a
  real add-in Id.
- **Signing and distribution**: store submission versus shared-folder or
  admin-deployed manifest.
- **Bundling**: keep plain modules, or a bundle once the engine is published.
- **Input convention** for the `ore` argument (cell text versus a named range
  the pane maintains).
