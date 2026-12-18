// Bundles the browser UI into ui/dist: index.html, main.js, main.css and fonts.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

rmSync(here("ui/dist"), { recursive: true, force: true });
mkdirSync(here("ui/dist"), { recursive: true });
copyFileSync(here("ui/index.html"), here("ui/dist/index.html"));

const options = {
  entryPoints: [here("ui/src/main.ts")],
  outdir: here("ui/dist"),
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: watch,
  minify: !watch,
  loader: { ".woff2": "file", ".woff": "file" },
  assetNames: "fonts/[name]-[hash]",
  logLevel: "info",
};

if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
