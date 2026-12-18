// Packages each app to run on its own, with nothing else from this repo:
//
//   dist/js/agent-office-<app>.cjs   one portable file each; needs Node ≥ 22 on the target
//   dist/bin/agent-office-<app>      native single-file executable for this OS/CPU (Node SEA)
//
//   node scripts/package.mjs            both
//   node scripts/package.mjs --js-only  just the portable files
//
// Native executables are built for the machine you run this on. Build on each
// target platform (or in CI) for the others.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const at = (...p) => join(root, ...p);
const jsOnly = process.argv.includes("--js-only");
const exe = process.platform === "win32" ? ".exe" : "";

const APPS = [
  { name: "agent-office-server", entry: "apps/server/src/main.ts" },
  { name: "agent-office-client", entry: "apps/client/src/main.ts", embedUi: true },
  { name: "agent-office-dummy", entry: "apps/connector-dummy/src/main.ts" },
  { name: "agent-office-paperclip", entry: "apps/connector-paperclip/src/main.ts" },
  { name: "agent-office-claude", entry: "apps/connector-claude-code/src/main.ts" },
  { name: "agent-office-github", entry: "apps/connector-github/src/main.ts" },
];

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png",
};

/** Replace the client's disk-reading assets module with the built UI, inlined. */
function embedUiPlugin() {
  const dist = at("apps/client/ui/dist");
  return {
    name: "embed-ui",
    setup(build) {
      build.onResolve({ filter: /\/assets\.ts$/ }, (args) =>
        args.importer.includes(join("apps", "client", "src")) ? { path: "embedded-ui", namespace: "embedded-ui" } : undefined);
      build.onLoad({ filter: /.*/, namespace: "embedded-ui" }, () => {
        const files = {};
        const walk = (dir) => {
          for (const f of readdirSync(dir)) {
            const p = join(dir, f);
            if (statSync(p).isDirectory()) walk(p);
            else if (TYPES[extname(p)]) files["/" + relative(dist, p).split("\\").join("/")] = [TYPES[extname(p)], readFileSync(p).toString("base64")];
          }
        };
        walk(dist);
        if (!files["/index.html"]) throw new Error("UI not built");
        return {
          loader: "js",
          contents: `const files = ${JSON.stringify(files)};
export const embedded = true;
export function getAsset(path) {
  const f = files[path];
  return f ? { type: f[0], body: Buffer.from(f[1], "base64") } : null;
}`,
        };
      });
    },
  };
}

const version = JSON.parse(readFileSync(at("package.json"), "utf8")).version;
const { APP_VERSION } = await import(pathToFileURL(at("packages/protocol/src/index.ts")).href);
if (APP_VERSION !== version) throw new Error(`package.json is ${version} but protocol APP_VERSION is ${APP_VERSION}; keep them in step`);

console.log("Building the client UI…");
execFileSync(process.execPath, [at("apps/client/build.mjs")], { stdio: "inherit" });

rmSync(at("dist"), { recursive: true, force: true });
mkdirSync(at("dist/js"), { recursive: true });
if (!jsOnly) mkdirSync(at("dist/bin"), { recursive: true });

for (const app of APPS) {
  const js = at("dist/js", `${app.name}.cjs`);
  await esbuild.build({
    entryPoints: [at(app.entry)],
    outfile: js,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    minify: true,
    legalComments: "none",
    // ws loads these native speed-ups if present and works without them.
    external: ["bufferutil", "utf-8-validate"],
    plugins: app.embedUi ? [embedUiPlugin()] : [],
    logLevel: "warning",
  });
  console.log(`  ${relative(root, js)}  ${(statSync(js).size / 1024).toFixed(0)} KB`);

  if (jsOnly) continue;
  const work = at("dist", ".sea", app.name);
  mkdirSync(work, { recursive: true });
  const blob = join(work, "app.blob");
  writeFileSync(join(work, "sea.json"), JSON.stringify({ main: js, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }));
  execFileSync(process.execPath, ["--experimental-sea-config", join(work, "sea.json")], { stdio: "pipe" });
  const bin = at("dist/bin", app.name + exe);
  copyFileSync(process.execPath, bin);
  chmodSync(bin, 0o755); // the source binary may be read-only (e.g. Homebrew)
  if (process.platform === "darwin") execFileSync("codesign", ["--remove-signature", bin]);
  execFileSync(process.execPath, [at("node_modules/postject/dist/cli.js"),
    bin, "NODE_SEA_BLOB", blob,
    "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    ...(process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : []),
  ], { stdio: "pipe" });
  if (process.platform === "darwin") execFileSync("codesign", ["--sign", "-", bin]);
  console.log(`  ${relative(root, bin)}  ${(statSync(bin).size / 1024 / 1024).toFixed(0)} MB`);
}
rmSync(at("dist/.sea"), { recursive: true, force: true });
console.log(`Done: agent-office ${version} for ${process.platform}-${process.arch}`);
