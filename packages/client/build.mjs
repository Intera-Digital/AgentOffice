// Bundles the client into dist/: main.js, main.css (with fonts) and index.html.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const here = (p) => new URL(p, import.meta.url).pathname;

rmSync(here("dist"), { recursive: true, force: true });
mkdirSync(here("dist"));
copyFileSync(here("index.html"), here("dist/index.html"));

const options = {
  entryPoints: [here("src/main.ts")],
  outdir: here("dist"),
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  minify: !watch,
  loader: { ".woff2": "file", ".woff": "file" },
  assetNames: "fonts/[name]-[hash]",
  logLevel: "info",
};

if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
