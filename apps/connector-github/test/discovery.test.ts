import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { test } from "node:test";

test("unscoped startup discovers org and personal runners across pages", async t => {
  const repo = (name: string) => ({ full_name: "tom/" + name, owner: { login: "tom", type: "User" }, archived: false, pushed_at: null });
  const runner = (id: number) => ({ id, name: "runner-" + id, os: "Linux", status: "online", labels: [], busy: false });
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    let body: unknown;
    switch (url.pathname) {
      case "/user/orgs": body = [{ login: "intera" }]; break;
      case "/user/repos":
        body = url.searchParams.get("page") === "2" ? [repo("altea")] :
          [repo("cardra"), ...Array.from({ length: 99 }, (_, i) => ({ ...repo(String(i)), archived: true }))];
        break;
      case "/orgs/intera/actions/runners": body = { runners: [runner(1)] }; break;
      case "/repos/tom/cardra/actions/runners": body = { runners: [runner(1), runner(2)] }; break;
      case "/repos/tom/altea/actions/runners": body = { runners: [runner(3)] }; break;
      default:
        if (url.pathname.endsWith("/actions/runs")) body = { workflow_runs: [] };
        else res.statusCode = 404;
    }
    res.end(JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const main = new URL("../src/main.ts", import.meta.url);
  const { stdout } = await promisify(execFile)(process.execPath, [main.pathname, "--once", "--api", `http://127.0.0.1:${address.port}`, "--github-token", "test"]);
  const events = stdout.split("\n").filter(line => line.startsWith("{")).map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.type === "agent.hello").map(e => e.agent).sort(), ["runner-1", "runner-2", "runner-3"]);
});
