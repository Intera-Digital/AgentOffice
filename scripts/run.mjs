// Runs the server and the client together on this machine — the common
// single-machine setup. They are still two separate apps talking over the
// network (client → localhost:4300). Start a connector alongside, e.g. `npm run dummy`.
//
//   node scripts/run.mjs           run both
//   node scripts/run.mjs --watch   also rebuild the UI and restart either app on change
//
// Extra arguments go to the server, e.g. `npm start -- --config ~/office.yaml`.
import { spawn } from "node:child_process";

const watch = process.argv.includes("--watch");
const serverArgs = process.argv.slice(2).filter((a) => a !== "--watch");
const run = (args) => spawn("npm", args, { stdio: "inherit", shell: process.platform === "win32" });
const children = [
  ...(watch ? [run(["run", "watch", "-w", "@agent-office/client"])] : []),
  run(["run", watch ? "dev" : "start", "-w", "@agent-office/server", "--", ...serverArgs]),
];
// Give the server a moment so the client's first check finds it.
setTimeout(() => children.push(run(["run", watch ? "dev" : "start", "-w", "@agent-office/client"])), 800);
const stop = () => children.forEach((c) => c.kill("SIGINT"));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
