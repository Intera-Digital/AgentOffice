<h1><img src="assets/logo.svg" alt="Agent Office" width="600"></h1>

An interactive pixel-art office for your AI agents. Agents sit at desks while they work, queue at the door when they need a decision, go to ask their lead when they get stuck, meet in meeting rooms when they work together, and wander off for coffee or a nap when idle. The office grows as more agents arrive.

![The office with a dummy team: agents at their desks, some queuing at your door, and the side panel listing who needs you](docs/screenshots/office.png)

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
| `agent-office-claude` | Puts every Claude Code session on a machine in the office: prompts as tasks, tool use, permission requests, subagents. | Claude Code's hooks, and the server's `/api/v1/events` |
| `agent-office-paperclip` | Puts the agents of a [Paperclip](https://github.com/paperclipai/paperclip) instance in the office, with their tasks, approvals and spend. | Paperclip's REST API, and the server's `/api/v1/events` |
| `agent-office-github` | Puts GitHub Actions runners in the office: when a runner picks up a job, its agent works on it, step by step. | GitHub's REST API, and the server's `/api/v1/events` |
| `agent-office-dummy` | A pretend team for testing. Other connectors use the same HTTP API, or `packages/connector-sdk`. | The server's `/api/v1/events` |

Running all three on one machine is just the case where every address is `localhost`.

## Documentation

Start at the [documentation home](docs/README.md), organized by audience:

- **Users:** [Getting started](docs/getting-started.md), [Configuration](docs/configuration.md), [Connectors](docs/connectors.md)
- **Readers:** [Office experience](docs/office-experience.md)
- **Hardware:** [Agent Office Portal](docs/portal.md)
- **Contributors:** [Development](docs/development.md)

## Quick start

Requires Node 23.6 or later. The TypeScript runs directly, with no compile step.

```bash
npm install
npm start                     # server on :4300, plus the client, which opens http://localhost:4400
```

In a second terminal:

```bash
npm run dummy -- --agents 12
```

See [Getting started](docs/getting-started.md) for server configuration, the smoke check and next steps.
