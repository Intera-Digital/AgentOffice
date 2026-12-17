# AgentOffice

An interactive pixel-art office for your AI agents. Agents sit at desks while they work, queue at the door when they need a decision, go to ask their lead when they get stuck, and wander off for coffee or a nap when idle. The office grows as more agents arrive.

```
 agent connectors             server                          clients
┌───────────────┐  HTTP   ┌──────────────────────────┐  WS   ┌──────────┐
│ dummy         │ ──────▶ │ hub ─▶ office simulation │ ────▶ │ browser  │
│ claude-code@… │ events  │  │        (desks, paths,  │ patch │ renderer │
│ your-tool     │         │  ▼         moods, feed)   │       └──────────┘
└───────────────┘         │ office.yaml  office.state │
                          └──────────────────────────┘
```

- **Server** (`packages/server`) accepts events from connectors, keeps the roster in `office.yaml`, runs the office simulation and streams it to clients.
- **Client** (`packages/client`) is a browser app that draws the office. The server hosts it, and it can also connect to a server elsewhere with `?server=host:port`.
- **Connectors** report what agents are doing. `packages/connector-sdk` is a small dependency-free helper for writing them, and `packages/connector-dummy` is a pretend team you can use for testing.
- **Protocol** (`packages/protocol`) holds the shared types for both wires.

## Quick start

Requires Node 23.6 or later. The TypeScript runs directly, with no compile step.

```bash
npm install
npm start            # builds the client, starts the server on http://localhost:4300
```

In a second terminal:

```bash
npm run dummy -- --agents 12
```

Open http://localhost:4300. While the dummy runs, type `add 20`, `ask`, `fail`, `block`, `done`, `pause` or `remove 5` into its terminal to make things happen.

To try a second machine's worth of agents, start another dummy under a different source name:

```bash
npm run dummy -- --source build-box --agents 40
```

For development, `npm run dev` rebuilds the client and restarts the server when files change.

## office.yaml

The server creates `office.yaml` in the directory you run it from, with every option commented. Use `--config path/to/office.yaml` or `AGENT_OFFICE_CONFIG` to put it somewhere else. The server reloads the file when you save it, so you don't need to restart.

```yaml
office:
  name: Intera Digital
  timezone: Europe/London
server:
  host: 127.0.0.1        # 0.0.0.0 to accept remote connectors
  port: 4300
connectors:
  tokens: [s3cret]       # require "Authorization: Bearer s3cret"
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

The server also exposes `GET /api/v1/agents` (who is here right now) and `GET /api/v1/health`.

## Client controls

Drag to pan and scroll to zoom. Click an agent to see their card. Keys: `/` search, `f` fit, `n` names, `p` panel, `+`/`-` zoom, arrow keys pan, `Esc` deselect. URL options: `?tv` hides the controls (for a wall display), `?hour=22` previews night lighting, and `?server=host:4300` connects to another server.

## Layout

```
packages/
  protocol/          shared wire types
  server/src/
    main.ts          CLI entry: wires everything up
    hub.ts           connector input, auto-registration, presence, config reloads
    config/          office.yaml schema, generator, store (comment-preserving writes, hot reload)
    appearance/      palettes and personality traits
    sim/             layout (scales with agents), pathfinding, office simulation
    net/http.ts      REST + WebSocket + static hosting
    state.ts         office.state.json
  server/test/       node:test suite (npm test)
  client/src/
    gfx/             isometric primitives, furniture, characters
    world.ts         client copy of the office, kept in sync from patches
    renderer.ts      camera, depth sorting, lighting, labels
    ui.ts            side panel and agent card
  connector-sdk/     batching HTTP client for connectors
  connector-dummy/   simulated team for testing
```

`npm test` runs the tests and `npm run typecheck` runs the type checks.
