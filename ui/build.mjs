import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const uiDir = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(uiDir, "src");
const distDir = path.join(uiDir, "dist");

function collectCss(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectCss(full, out);
    else if (entry.isFile() && entry.name.endsWith(".css")) out.push(full);
  }
  return out;
}

// Fail the build if any stylesheet under ui/src/ is not imported by ui/src/app.css.
function verifyCssImports() {
  const entry = readFileSync(path.join(srcDir, "app.css"), "utf8");
  const all = collectCss(srcDir);
  for (const file of all) {
    const rel = path.relative(srcDir, file).replaceAll("\\", "/");
    if (rel === "app.css") continue;
    if (!entry.includes(`./${rel}`)) {
      throw new Error(`Orphan stylesheet ui/src/${rel} is not imported by ui/src/app.css`);
    }
  }
}

verifyCssImports();
mkdirSync(distDir, { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(srcDir, "app.ts")],
    bundle: true,
    minify: true,
    target: "es2022",
    outfile: path.join(distDir, "app.js"),
  }),
  esbuild.build({
    entryPoints: [path.join(srcDir, "editor.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    outfile: path.join(distDir, "editor.js"),
  }),
  esbuild.build({
    entryPoints: [path.join(srcDir, "app.css")],
    bundle: true,
    minify: true,
    external: ["/workspace.jpg"],
    target: "es2022",
    outfile: path.join(distDir, "app.css"),
  }),
]);

execFileSync(process.execPath, [path.join(uiDir, "docs", "build.mjs")], {
  cwd: uiDir,
  stdio: "inherit",
});
