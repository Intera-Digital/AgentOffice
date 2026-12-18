// Stamp a disposable release checkout. Never changes the wire protocol.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function releaseVersion(input) {
  const match = /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(input ?? "");
  if (!match || match[1].length > 31) throw Error("Expected X.Y.Z or vX.Y.Z (at most 31 version characters)");
  return match[1];
}

export function stamp(version) {
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  const pkg = read("package.json");
  const lock = read("package-lock.json");
  lock.version = version;
  for (const dir of ["", ...pkg.workspaces]) {
    const path = resolve(dir, "package.json");
    const manifest = read(path);
    manifest.version = lock.packages[dir].version = version;
    write(path, manifest);
  }
  write("package-lock.json", lock);
  const protocol = "packages/protocol/src/index.ts";
  const text = readFileSync(protocol, "utf8");
  const declaration = /export const APP_VERSION = "[^"]+";/;
  if (!declaration.test(text)) throw Error("APP_VERSION declaration missing");
  writeFileSync(protocol, text.replace(declaration, `export const APP_VERSION = "${version}";`));
  writeFileSync("apps/portal/version.txt", version + "\n");
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = releaseVersion(process.argv[2]);
  if (process.argv[3] === "--stamp") stamp(version);
  console.log(version);
}
