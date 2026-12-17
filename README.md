# AgentOffice

An interactive pixel-art office for your AI agents. Agents sit at desks while they work, queue at the door when they need a decision, go to ask their lead when they get stuck, and wander off for coffee or a nap when idle. The office grows as more agents arrive.

Agent Office is three separate apps. Each runs on its own and talks to the others only over the network, so each can be on a different machine:

```
  build box                       office server                        your laptop
┌──────────────────────┐ HTTPS  ┌──────────────────────────┐  WS(S)  ┌───────────────────────┐
│ agent-office-dummy   │ ─────▶ │ agent-office-server      │ ◀────── │ agent-office-client   │
│ (or any connector)   │ events │  office.yaml             │  live   │  serves the UI on     │
└──────────────────────┘ +token │  office.state.json       │ +passwd │  localhost, opens the │
                                └──────────────────────────┘         │  browser, relays      │
                                                                     └───────────────────────┘
```

| App | What it does | Talks to |
|---|---|---|
| `agent-office-server` | Receives agent events, keeps the roster in `office.yaml`, runs the office simulation and streams it. It has no UI of its own. | Nothing: connectors and clients connect to it. |
| `agent-office-client` | Serves the office UI on this machine and opens it in your browser. It relays the server's live stream, so the server address and password stay in the app and out of the browser. | The server's `/ws` |
| `agent-office-paperclip` | Puts the agents of a [Paperclip](https://github.com/paperclipai/paperclip) instance in the office, with their tasks, approvals and spend. | Paperclip's REST API, and the server's `/api/v1/events` |
| `agent-office-dummy` | A pretend team for testing. Other connectors use the same HTTP API, or `packages/connector-sdk`. | The server's `/api/v1/events` |

Running all three on one machine is just the case where every address is `localhost`.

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

While the dummy runs, type `add 20`, `ask`, `fail`, `block`, `done`, `pause` or `remove 5` into its terminal to make things happen. `npm run dev` does the same as `npm start` but rebuilds and restarts on change. `npm run server`, `npm run client` and `npm run dummy` start each app on its own.

## Building the apps

```bash
npm run package
```

This produces, for each app:

- `dist/bin/agent-office-<app>`: a native single-file executable for this OS and CPU, with Node built in. Copy it anywhere and run it.
- `dist/js/agent-office-<app>.cjs`: one portable file that runs on any OS with Node 22 or later (`node agent-office-client.cjs`).

Nothing else needs to be copied. The client embeds its UI, and the server creates its `office.yaml` on first run. Native executables are built for the platform you run `npm run package` on, so build on (or in CI for) each target. `npm run package -- --js-only` skips them.

## Running across machines

**Office server** (e.g. `office.lan`):

```bash
./agent-office-server                    # creates office.yaml in the current directory
```

Then edit `office.yaml` so other machines can connect, and set a password for viewers and a token for connectors. The server reloads the file on save, but restart it after changing `host`, `port` or `tls`:

```yaml
server:
  host: 0.0.0.0
  port: 4300
clients:
  password: correct horse battery staple
connectors:
  tokens: [a-long-connector-secret]
```

**Connector machine:**

```bash
./agent-office-dummy --url office.lan:4300 --token a-long-connector-secret --source build-box
```

**Your laptop:**

```bash
./agent-office-client --server office.lan:4300
```

The page asks for the office password. The client app keeps it in memory until it quits, and never writes it to disk. To skip the prompt, pass `--password` or set `AGENT_OFFICE_PASSWORD`. If you change the password in `office.yaml`, everyone watching is logged out and asked for the new one. After five wrong passwords in a minute, the server refuses that address for a minute.

Each app also reads its settings from the environment: `AGENT_OFFICE_CONFIG` (server), `AGENT_OFFICE_SERVER` and `AGENT_OFFICE_PASSWORD` (client), and `AGENT_OFFICE_URL` and `AGENT_OFFICE_TOKEN` (dummy). Every app takes `--help` and `--version`.

What each app does when something goes wrong:

- **The server restarts or drops.** The client says so in the page ("Can't reach office.lan:4300 (ECONNREFUSED). Reconnecting…") and both the client and connectors carry on by themselves when it's back. A connector keeps its queued events in the meantime.
- **A password or token is wrong.** The server refuses it. The client asks for the password again, and connectors say their token was refused.
- **Versions don't match.** Every message carries a protocol version. A mismatched connector is refused with a clear error, and the client shows a notice instead of a broken office. `GET /api/v1/info` reports the server's version.

**Security.** The password and connector tokens travel as `Authorization: Bearer` headers, and `office.yaml` holds them in plain text, so keep that file private. Across untrusted networks, use TLS: either point `server.tls` at a certificate and key, or put the server behind a reverse proxy that terminates HTTPS. Clients then use `--server https://office.example.com`, and the relay switches to `wss`. For a self-signed certificate, start the client and connectors with `NODE_EXTRA_CA_CERTS=cert.pem`. The client serves its UI on `127.0.0.1` only. If you use `--host 0.0.0.0`, then once you have logged in, anyone who can reach that port can watch the office.

## Paperclip

`agent-office-paperclip` polls a Paperclip instance (every 5 seconds by default) and sends what its agents are doing to the office. It only reads from Paperclip and never changes anything there.

```bash
./agent-office-paperclip --paperclip http://localhost:3100 --key <board-api-key> --url office.lan:4300 --token <connector-token>
```

From source: `npm run paperclip -- --paperclip http://localhost:3100`.

- **`--key`** is a Paperclip board API key (`PAPERCLIP_API_KEY`). Paperclip in local trusted mode needs none. Otherwise create one from a signed-in session with `POST /api/board-api-keys`; scope it to one company with `companyId` if you like. The connector reads companies, agents, issues and approvals.
- **`--company`** limits it to some companies, by id or issue prefix (`-c CLP -c ACM`). By default it watches every company that isn't archived. With more than one company, each company's teams get their own pods.
- **`--once`** prints the events from one poll instead of sending them, to check what the office would see.

How Paperclip shows up in the office:

| In Paperclip | In the office |
|---|---|
| Agent running a heartbeat | Working at their desk, on their in-progress task |
| Agent that requested an approval (a hire, a strategy, a budget override) | Queues at your door with the request |
| Agent with a blocked task | Blocked |
| Paused agent (including out of budget) | Paused, with the reason |
| Agent in error | Failed, with the error |
| Any other agent | Idle; the card shows what's next or in review |
| Task moves to done | Task done: XP and a feed entry |
| Task reassigned between agents | Hand-off |
| Terminated agent | Leaves the office |
| Agent awaiting hire approval | Arrives once the hire is approved |
| `reportsTo` | Who they go to when stuck |
| Role | Team pod: engineer/CTO/QA/DevOps/security → Engineering, PM/designer → Product, CEO → Leadership, and so on |
| Monthly spend and budget | Spend and budget on their card |

Agent cards link back to the agent in Paperclip, and tasks link to the issue. Agent keys in `office.yaml` are Paperclip's agent ids (`paperclip:<uuid>`), so renaming an agent in Paperclip keeps its look. Change the `name` in `office.yaml` if you want a different name in the office.

## Experience and desk upgrades

Agents earn XP as they work, and their desks improve as they level up.

| Earned by | XP |
|---|---|
| Finishing a task (`task.done`, once per task) | 20 |
| A run that ends without failing (`working` → anything but `failed`) | 5 |
| Each minute spent `working` | 1 |
| Handing a task to someone else | 3 |

Level *n* needs 25 × (*n* − 1)² XP: level 2 at 25, 3 at 100, 5 at 400, 10 at 2,025. Failures don't cost XP. Each level-up gets confetti, a "Level 5!" speech bubble and a feed entry naming what was earned. The agent card shows progress to the next level and the next upgrade.

| Level | Desk upgrade |
|---|---|
| 2 | Coffee mug in their colour |
| 3 | Desk lamp, which glows at night |
| 4 | Desk plant |
| 5 | Second monitor |
| 6 | High-backed chair in their colours |
| 7 | Walnut desk |
| 8 | Glowing keyboard |
| 10 | Trophy |
| 12 | Gold-trimmed desk |

Upgrades are kept for good. XP is stored in `office.state.json`, so it survives restarts and agents leaving and coming back. The rules and upgrade levels are in `packages/protocol` (`XP`, `PERKS`), shared by the server and the client.

## office.yaml

The server creates `office.yaml` in the directory you run it from, with every option commented. Use `--config path/to/office.yaml` or `AGENT_OFFICE_CONFIG` to put it somewhere else. The server reloads the file when you save it, so you don't need to restart.

```yaml
office:
  name: Intera Digital
  timezone: Europe/London
server:
  host: 127.0.0.1        # 0.0.0.0 to accept other machines
  port: 4300
  tls: { cert: cert.pem, key: key.pem }   # optional
clients:
  password: change-me    # viewers must enter this; leave unset for an open office
connectors:
  tokens: [connector-secret]
  autoRegister: true
  presenceTimeout: 90
agents:
  claude-code@laptop:main:
    name: Ada
    source: claude-code@laptop
    role: Backend engineer
    team: Platform
    lead: true
    traits: [Coffee addict, Daydreamer]
    look: { skin: 3, hair: auburn, hairStyle: bun, shirt: teal, pants: navy, hat: red, glasses: true, beard: false }
```

How agents get into the file and stay consistent:

- Agents are keyed by `source:agentId`, so two machines can both have an agent called `main` without clashing.
- **Auto-registration.** The first time a connector mentions an unknown agent, the server writes an entry with a generated look and two personality traits. The look is generated deterministically from the key, and once written the YAML is the source of truth, so the agent looks the same on every visit and after every restart, even if the generator changes later.
- **The YAML wins.** A connector's `name`, `role` and `team` only fill in a new entry. If you edit them in the file, the connector can't change them back.
- **Partial looks are fine.** Any look field you leave out is filled from the generator. Colours accept palette names or `"#rrggbb"`.
- **Teams share a pod of desks.** `team` defaults to the source. Same-named teams from different sources share a pod. Pods hold 12 desks and split as they grow.
- `hidden: true` keeps an agent out of the office without forgetting its look.
- `lead: true` puts the agent at the head of its pod, and blocked teammates walk over to it. `reportsTo` picks someone specific instead.

Runtime history (XP, levels, desk positions, the news feed) lives in `office.state.json` next to the YAML, so the YAML stays about *who* the agents are.

Traits: Coffee addict, Tea never coffee, Professional napper, Will talk to anyone, Cat person, Bookworm, Daydreamer, Makes lists of lists, Perfectionist, Hates meetings, Suspicious of everything, Always early, Easily distracted, Quietly competitive. Traits set where an agent wanders when idle. Fine-tune it with `likes: { coffee: 5, nap: 0, … }` (desk, coffee, window, chat, read, board, cat, nap). `lines:` replaces what the agent says in speech bubbles.

## Writing a connector

POST batches of events to `/api/v1/events`:

```bash
curl localhost:4300/api/v1/events -H 'content-type: application/json' -d '{
  "source": "my-tool@build-box",
  "present": ["reviewer"],
  "events": [
    { "type": "agent.hello",  "agent": "reviewer", "name": "Rae", "role": "Code reviewer", "team": "Platform" },
    { "type": "agent.status", "agent": "reviewer", "state": "working", "tool": "Read",
      "task": { "id": "PR-42", "title": "Review checkout PR", "url": "https://…" } }
  ]
}'
```

| Event | Fields | Effect |
|---|---|---|
| `agent.hello` | `name`, `role`, `team`, `reportsTo`, `url` | Introduce an agent. Safe to repeat. |
| `agent.status` | `state`, `task`, `tool`, `activity`, `ask`, `error`, `spent`, `budget` | What it's doing now. `state` is one of `idle`, `working`, `waiting` (needs a decision; include `ask`), `blocked`, `failed` or `paused`. |
| `agent.say` | `text` | Speech bubble (rate-limited). |
| `task.done` | `task` | Confetti and XP. |
| `task.handoff` | `to`, `task` | Records who works with whom. |
| `agent.bye` | | Walks to the lift and leaves. |

`present` is optional. If you send it, it is the full roster for that source, and agents missing from it leave. If a source sends nothing for `presenceTimeout` seconds, its agents leave too. They come back with the same look when the source returns.

From TypeScript or JavaScript, the SDK handles batching, retries and heartbeats:

```ts
import { OfficeConnector } from "@agent-office/connector-sdk";
const office = new OfficeConnector({ url: "http://localhost:4300", source: "my-tool" }).start();
office.hello("reviewer", { name: "Rae", team: "Platform" });
office.working("reviewer", { id: "PR-42", title: "Review checkout PR" }, { tool: "Read" });
office.done("reviewer", { id: "PR-42", title: "Review checkout PR" });
office.idle("reviewer");
```

Include `"protocol": 1` in the batch (the SDK does) so a server on a different protocol version refuses it clearly instead of misreading it. Send the connector token as `Authorization: Bearer …` if the server has `connectors.tokens`.

The server also exposes `GET /api/v1/info` (version, public), `GET /api/v1/health` (public) and `GET /api/v1/agents` (who is here right now, needs the client password). `POST /api/v1/login` with `{"password": "…"}` checks a password.

## Client controls

Drag to pan and scroll to zoom. Click an agent to see their card. Keys: `/` search, `f` fit, `n` names, `p` panel, `+`/`-` zoom, arrow keys pan, `Esc` deselect. URL options: `?tv` hides the controls (for a wall display) and `?hour=22` previews night lighting. The server is chosen when you start the client app with `--server`.

## Layout

```
apps/                       deployable apps (each has src/main.ts)
  server/src/
    main.ts                 CLI entry: wires everything up
    hub.ts                  connector input, auto-registration, presence, config reloads
    config/                 office.yaml schema, generator, store (comment-preserving writes, hot reload)
    appearance/             palettes and personality traits
    sim/                    layout (scales with agents), pathfinding, office simulation
    net/http.ts             REST + WebSocket, password and token checks, optional TLS
    state.ts                office.state.json
  server/test/              node:test suite (npm test)
  client/src/               the client app: serves the UI, relays the stream
  client/ui/src/            the browser UI
    gfx/                    isometric primitives, furniture, characters
    world.ts                client copy of the office, kept in sync from patches
    renderer.ts             camera, depth sorting, lighting, labels
    ui.ts                   side panel and agent card
  connector-dummy/src/      simulated team
  connector-paperclip/src/  Paperclip connector: API client, mapper (Paperclip → office events), CLI
packages/                   libraries shared by the apps
  protocol/                 wire types, protocol and app versions
  connector-sdk/            batching HTTP client for writing connectors
scripts/
  package.mjs               builds dist/js/*.cjs and dist/bin/* executables
  run.mjs                   runs server + client together (npm start / npm run dev)
```

`npm test` runs the tests and `npm run typecheck` runs the type checks. When you release, bump the version in the root `package.json` and in `packages/protocol` (`APP_VERSION`) together; `npm run package` refuses to build if they differ. Bump `PROTOCOL_VERSION` only for wire changes that older apps would misread.
