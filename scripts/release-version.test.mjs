import assert from "node:assert/strict";
import { test } from "node:test";
import { releaseVersion } from "./release-version.mjs";

test("release versions work as tags and fit the ESP-IDF version field", () => {
  for (const input of ["0.1.2", "v0.1.2"]) assert.equal(releaseVersion(input), "0.1.2");
  for (const input of ["", "v", "1.0", "1.01.2", "1.2.0-rc.1", "refs/tags/v1.2.3",
    "1.2.3\nversion=bad", "1.2.3; echo bad", "1".repeat(28) + ".2.3"]) {
    assert.throws(() => releaseVersion(input));
  }
});
