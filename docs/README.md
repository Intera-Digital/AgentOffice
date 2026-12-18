# Agent Office documentation

Agent Office is an interactive pixel-art office for your AI agents: they sit at desks while they work, queue at your door when they need a decision, meet in meeting rooms when they work together, and wander off when idle. The office grows as more agents arrive.

Use this page to find the right guide. Screenshots referenced by the guides live under [`docs/screenshots/`](screenshots/).

## Start by audience

| If you are... | Start with | Then read |
|---|---|---|
| **A user** installing or running the office | [Getting started](getting-started.md) | [Configuration](configuration.md), [Connectors](connectors.md) |
| **A reader** learning what the office shows | [Office experience](office-experience.md) | [Configuration](configuration.md) for agents and personas |
| **A Portal owner** building or flashing the display | [Agent Office Portal](portal.md) | [Portal source notes](../apps/portal/README.md) |
| **A contributor** building, releasing or extending Agent Office | [Development](development.md) | [Connectors](connectors.md) for the event API and SDK |

## All documents

| Document | Audience | What it covers |
|---|---|---|
| [Getting started](getting-started.md) | Users | Prerequisites, a source checkout quick start, first server run, smoke check and next steps. |
| [Configuration](configuration.md) | Users, readers | `office.yaml` and `office.state.json`, agents, personas, network binding, passwords, tokens and security. |
| [Connectors](connectors.md) | Users, contributors | Connector comparison, shared setup, and per-connector setup for Claude Code, Paperclip, GitHub Actions, Uptime Kuma, Dummy and custom/SDK connectors. |
| [Office experience](office-experience.md) | Readers | The floor plan, meeting rooms, office life, personas, experience and desk upgrades, and client controls. |
| [Agent Office Portal](portal.md) | Portal owners | ESP32-S3 hardware, simulator, build, flash, monitor, verify, phone pairing, settings and transferred images. |
| [Development](development.md) | Contributors | Workspace layout, tests and typechecks, packaging, build and release, and the connector contribution path. |

Return to the [root README](../README.md).
