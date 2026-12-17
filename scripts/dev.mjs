// Rebuilds the client on change and restarts the server on change.
// Run a connector alongside it, e.g. `npm run dummy`.
import { spawn } from "node:child_process";

const run = (args) => spawn("npm", args, { stdio: "inherit", shell: process.platform === "win32" });
const children = [
  run(["run", "watch", "-w", "@agent-office/client"]),
  run(["run", "dev", "-w", "@agent-office/server", "--", ...process.argv.slice(2)]),
];
const stop = () => children.forEach((c) => c.kill("SIGINT"));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
