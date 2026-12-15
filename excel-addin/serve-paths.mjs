// Which repo-root paths the dev server may serve (never .git, node_modules, etc).
export function isServable(pathname) {
  const p = pathname.replace(/\\/g, "/");
  if (p.split("/").includes("..")) return false;
  return (
    /^\/excel-addin\/[\w.-]+\.(html|js|mjs|json|xml)$/.test(p) && !/\.test\.mjs$/.test(p) ||
    /^\/engine\/dist\/[\w.-]+\.js$/.test(p) ||
    p === "/validator/ore-validate-standalone.mjs"
  );
}
