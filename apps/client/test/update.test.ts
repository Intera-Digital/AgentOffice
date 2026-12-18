import assert from "node:assert/strict";
import test from "node:test";
import { fetchUpdate, newerThan, parseVersion } from "../src/update.ts";

test("release versions are parsed and compared numerically", () => {
  assert.deepEqual(parseVersion("v1.12.3"), [1, 12, 3]);
  assert.equal(parseVersion("1.2"), null);
  assert.equal(parseVersion("1.02.3"), null);
  assert.equal(newerThan("v1.10.0", "1.9.9"), true);
  assert.equal(newerThan("v1.2.3", "1.2.3"), false);
  assert.equal(newerThan("v1.2.2", "1.2.3"), false);
});

test("update check selects the greatest valid tag", async () => {
  const fakeFetch = async () => new Response(JSON.stringify([
    { name: "not-a-release" }, { name: "v1.9.0" }, { name: "v2.0.0" }, { name: "v1.12.0" },
  ]), { status: 200 });
  const update = await fetchUpdate("1.8.0", fakeFetch as typeof fetch);
  assert.deepEqual(update, {
    current: "1.8.0",
    latest: "2.0.0",
    available: true,
    url: "https://github.com/Intera-Digital/AgentOffice/releases/tag/v2.0.0",
  });
});

test("update check stays quiet when this build is current", async () => {
  const fakeFetch = async () => new Response('[{"name":"v2.0.0"}]', { status: 200 });
  assert.equal((await fetchUpdate("2.0.0", fakeFetch as typeof fetch)).available, false);
});
