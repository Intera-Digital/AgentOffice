# Getting started

Getting the server, a client and your connectors running.

## Quick start (one machine, from source)

Requires Node 23.6 or later. The TypeScript runs directly, with no compile step.

```bash
npm install
npm start                     # server on :4300, plus the client, which opens http://localhost:4400
```

In a second terminal:

```bash
npm run dummy -- --agents 12
```

While the dummy runs, type `add 20`, `ask`, `fail`, `block`, `done`, `pause`, `meet` or `remove 5` into its terminal to make things happen. `npm run dev` does the same as `npm start` but rebuilds and restarts on change. `npm run server`, `npm run client` and `npm run dummy` start each app on its own.

### Smoke check

After both commands are running:

- The client opens http://localhost:4400 and serves the office UI, while the server listens for connectors on port 4300.
- `curl http://localhost:4300/api/v1/info` returns JSON whose `app` field is `agent-office-server`, along with the version, protocol version, office name and whether a viewer password is required. If it is unreachable, check the listening address and firewall access to port 4300.
- `curl http://localhost:4300/api/v1/health` returns `{"ok":true,...}` with the current agent and client counts.
- The dummy connector's agents appear at desks in the office and in the side panel; typing `add 20` adds more.

## Install the server and connectors

Start with the server, then set up whichever connectors you use. These commands run from a checkout of this repository. On each machine that will run an Agent Office process, install Node.js 23.6 or later and run `npm ci` from the repository root. For machines without a source checkout, see [Building the apps](development.md#building-the-apps) for the single-file executables.

### 1. Office server

Run `npm run server` once on the host that will receive events. It creates `office.yaml` in the directory where you ran npm. Stop the server with Ctrl+C and edit the existing settings in that file. Replace the example address with the host's LAN IP and choose three separate secrets. You can generate each secret with `openssl rand -hex 32`.

```yaml
server:
  host: 192.168.1.50
  port: 4300
clients:
  password: "YOUR-VIEWER-PASSWORD"
connectors:
  tokens: ["YOUR-CONNECTOR-TOKEN"]
uptimeKumaToken: "YOUR-KUMA-TOKEN"
```

Start `npm run server` again and leave it running. From a machine on the same LAN, run `curl http://192.168.1.50:4300/api/v1/info` using the server's IP. The JSON response should identify `agent-office-server`. If it is unreachable, check the listening address and firewall access to port 4300. Use HTTPS when crossing untrusted networks as described under [Running across machines](configuration.md#running-across-machines).

### 2. Connectors

Set up whichever connectors you use:

- [Uptime Kuma](connectors.md#uptime-kuma) on your NAS
- [GitHub Actions connector](connectors.md#github-actions)
- [Paperclip connector](connectors.md#paperclip)
- [Claude Code connector](connectors.md#claude-code)
- [Dummy connector](connectors.md#dummy) for a pretend team
- [Custom connectors and the SDK](connectors.md#custom-connectors-and-the-sdk)

## Next steps

- Review `office.yaml`, network binding and security in [Configuration](configuration.md).
- Run the server and connectors on separate machines with TLS in [Running across machines](configuration.md#running-across-machines).
- Learn what the office shows in [Office experience](office-experience.md).
