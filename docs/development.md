# Development

Building, releasing and extending Agent Office.

## Checks and versioning

`npm test` runs the tests and `npm run typecheck` runs the type checks. `npm run docs:check` verifies internal documentation links, anchors and screenshot references.

For a manual development version change, bump the version in the root `package.json` and in `packages/protocol` (`APP_VERSION`) together; `npm run package` refuses to build if they differ. Bump `PROTOCOL_VERSION` only for wire changes that older apps would misread.

For a first checkout and local run, see [Getting started](getting-started.md).

## Building the apps

```bash
npm run package
```

This produces, for each app:

- `dist/bin/agent-office-<app>`: a native single-file executable for this OS and CPU, with Node built in. Copy it anywhere and run it.
- `dist/js/agent-office-<app>.cjs`: one portable file that runs on any OS with Node 22 or later (`node agent-office-client.cjs`).

Nothing else needs to be copied. The client embeds its UI, and the server creates its `office.yaml` on first run. Native executables are built for the platform you run `npm run package` on, so build on (or in CI for) each target. `npm run package -- --js-only` skips them.

## Build & Release

In GitHub, open **Actions → Build & Release → Run workflow**, select the branch to release (normally `main`), and enter a version such as `1.2.3` or `v1.2.3`. Both produce the tag `v1.2.3`. Use three numeric components without leading zeros. Existing tags are rejected.

The workflow tests the selected commit, builds and checks the version of each executable, and verifies the Portal image. Once all builds succeed it tags that exact commit, uploads the assets to a draft GitHub Release and publishes it. It needs permission to create tags and releases with the repository's built-in GitHub token. If publishing fails after tagging, check the draft and the run's artifacts before retrying. The workflow will not move an existing tag.

| Release asset | Contents |
| --- | --- |
| `agent-office-vX.Y.Z-linux-{x64,arm64}.tar.gz` | Linux executables, one archive per architecture |
| `agent-office-vX.Y.Z-darwin-{x64,arm64}.tar.gz` | macOS executables for Intel or Apple Silicon |
| `agent-office-vX.Y.Z-win32-x64.zip` | Windows x64 executables |
| `agent-office-vX.Y.Z-node.tar.gz` | Portable JavaScript bundles for Node.js 22 or later |
| `agent-office-1.75C.bin` and `.bin.sha256` | [Waveshare 1.75C firmware](portal.md#flash-a-transferred-image-without-the-project). Flashing this merged image overwrites pairing. |
| `SHA256SUMS` | SHA-256 checksums for all archives and firmware |

Each app archive includes the server, desktop client, dummy connector and Claude Code, Paperclip and GitHub connectors. Native apps are not notarized or publisher-signed.

The input version is applied in disposable build checkouts. The tagged source keeps its development version and wire protocol. To reproduce a release locally, check out the tag in a clean working copy and run `node scripts/release-version.mjs 1.2.3 --stamp` with that release's version before installing dependencies and building. This edits the manifests, lockfile, shared app version and ESP-IDF version file. The client compares that stamped shared version with the repository's release tags and shows a small update notice in its top bar when a newer version exists.

## Connector contribution path

To add a connector:

1. Use `@agent-office/connector-sdk` from [`packages/connector-sdk`](../packages/connector-sdk/), or POST batches to `/api/v1/events` as described below.
2. Add the app under `apps/connector-<name>/` with its CLI, mapper and tests under `test/`, following the existing connectors.
3. Send `protocol: 1` in each batch and authenticate with a connector token when the server requires one.
4. Run `npm test` and `npm run typecheck`; then verify packaging with `npm run package`.
5. Document required inputs and the expected connection result in [Connectors](connectors.md).

### Writing a connector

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
| `agent.hello` | `name`, `role`, `team`, `reportsTo`, `url`, `persona`, `temporary` | Introduce an agent. Safe to repeat. |
| `agent.status` | `state`, `task`, `tool`, `activity`, `ask`, `error`, `spent`, `budget`, `with` | What it's doing now. `state` is one of `idle`, `working`, `waiting` (needs a decision; include `ask`), `blocked`, `failed` or `paused`. `with` lists agents (from the same source) it's working with right now, who meet in a meeting room. |
| `agent.say` | `text` | Speech bubble (rate-limited). |
| `task.done` | `task` | Confetti and XP. |
| `task.handoff` | `to`, `task` | Records who works with whom, and they meet briefly. |
| `agent.bye` | `gone` | Walks to the lift and leaves. Their desk is kept for them, unless `gone: true` says they've left for good. |

`present` is optional. If you send it, it is the full roster for that source, and agents missing from it leave. If a source sends nothing for `presenceTimeout` seconds, its agents leave too. They come back with the same look when the source returns.

**Desks are kept.** An agent who leaves, because its connector stopped, went quiet or dropped it from the roster, keeps its desk. The office keeps its shape, and the agent sits back down at the same desk when it returns, even after the server restarts. A desk is only freed when the connector says the agent is `gone` for good (the dummy connector's `remove`, an agent terminated or deleted in Paperclip), or when you delete the agent from `office.yaml` or set `hidden: true`.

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

## Layout

```
apps/                       deployable apps (each has src/main.ts)
  server/src/
    main.ts                 CLI entry: wires everything up
    hub.ts                  connector input, auto-registration, presence, config reloads
    config/                 office.yaml schema, generator, store (comment-preserving writes, hot reload)
    appearance/             personas and personality traits
    sim/                    layout (pods and meeting rooms, scales with agents), pathfinding, office simulation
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
  connector-claude-code/src/  Claude Code connector: hook receiver, sessions (hooks → office events), installer
  connector-github/src/       GitHub Actions connector: API client, mapper (runners and jobs → office events), CLI
packages/                   libraries shared by the apps
  protocol/                 wire types, shared appearance palettes and app versions
  connector-sdk/            batching HTTP client for writing connectors
scripts/
  package.mjs               builds dist/js/*.cjs and dist/bin/* executables
  run.mjs                   runs server + client together (npm start / npm run dev)
```

Portal-specific firmware source and troubleshooting notes are in [apps/portal/README.md](../apps/portal/README.md), and the user-facing Portal guide is in [Agent Office Portal](portal.md).
