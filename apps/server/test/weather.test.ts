import assert from "node:assert/strict";
import test from "node:test";
import { installed, standard, validDesign, type Environment } from "@agent-office/protocol";
import { currentSky, location, simulated } from "../src/sim/weather.ts";

test("live weather validates coordinates and interprets current conditions", async t => {
  assert.equal(location(" ,2"), undefined);
  assert.equal(location("91,0"), undefined);
  assert.equal(location("0,181"), undefined);
  assert.deepEqual(location("-34, 150"), [-34, 150]);
  let code = 0;
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ current: { weather_code: code, wind_speed_10m: 1 } }));
  for (const [value, sky] of [[0,"Clear"],[2,"Cloudy"],[45,"Fog"],[63,"Rain"],[75,"Snow"],[95,"Storm"]] as const) {
    code = value;
    assert.equal(await currentSky([51,-1]), sky);
  }
  assert.match(String(request.mock.calls[0].arguments[0]), /latitude=51&longitude=-1/);
  const start = Date.parse("2026-12-01T00:00:00Z") / 1000;
  assert.equal(simulated(start,"UTC"), simulated(start + 1799,"UTC"));
});

test("moving or hiding an upgrade preserves the XP gate and cannot duplicate furniture", () => {
  const env: Environment = {
    design: { ...standard, order: [5,1,2,3,4,0] },
    xp: 500, sky: "Clear", liveOffline: false, liveAvailable: false,
  };
  assert.ok(validDesign(env.design));
  assert.equal(installed(env,0), -1);
  assert.equal(installed(env,5), 0);
  env.design.hidden = [0];
  assert.equal(installed(env,5), -1);
  assert.ok(!validDesign({...env.design, order:[0,0,1,2,3,4]}));
});
