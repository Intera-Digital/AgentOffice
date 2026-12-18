import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Never run a developer's actual SDK or touch a serial device in this test.
test("Portal flash requires an explicit port and verified image", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "portal-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const build = join(root, "apps/portal/build");
  for (const dir of ["scripts", "apps/portal/main", "apps/portal/build"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const script = join(root, "scripts/build-portal.sh");
  copyFileSync(new URL("../../../scripts/build-portal.sh", import.meta.url), script);
  writeFileSync(join(root, "scripts/portal-sprites.mjs"), "");
  writeFileSync(join(root, "idf.py"), '#!/bin/sh\necho "$*" >> "$LOG"\n', { mode: 0o755 });
  writeFileSync(join(root, "python"), '#!/bin/sh\nexec python3 "$@"\n', { mode: 0o755 });
  const log = join(root, "calls");
  const run = (...args: string[]) => spawnSync("bash", [script, ...args], {
    encoding: "utf8", env: { ...process.env, PATH: root + ":" + process.env.PATH, LOG: log },
  });
  for (const args of [["--flash"], ["--flash", "--dry-run"], ["--monitor"], ["--flash", "port", "--typo"]]) {
    assert.equal(run(...args).status, 2);
  }

  const flash_files = { "0x0": "boot", "0x8000": "table", "0x10000": "app" };
  writeFileSync(join(build, "flasher_args.json"), JSON.stringify({
    flash_files, flash_settings: { flash_size: "32MB" }, extra_esptool_args: { chip: "esp32s3" },
  }));
  const bytes = Buffer.alloc(0x10010, 255);
  for (const [offset, file] of Object.entries(flash_files)) {
    writeFileSync(join(build, file), file);
    bytes.write(file, Number(offset));
  }
  writeFileSync(join(build, "merged-binary.bin"), bytes);
  const dry = run("--flash", "port", "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run/);
  assert.doesNotMatch(readFileSync(log, "utf8"), /-p port/);
  assert.equal(run("--verify").status, 0);
  writeFileSync(join(root, "dist/portal/agent-office-1.75C.bin"), "corrupt");
  assert.notEqual(run("--verify").status, 0);
  writeFileSync(join(build, "app"), "wrong");
  assert.notEqual(run("--flash", "port").status, 0);
  assert.doesNotMatch(readFileSync(log, "utf8"), /-p port/);
  writeFileSync(join(build, "app"), "app");
  assert.equal(run("--flash", "port").status, 0);
  assert.match(readFileSync(log, "utf8"), /-p port flash/);
});
