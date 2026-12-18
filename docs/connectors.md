# Connectors

Connectors bring agents, jobs and monitoring events into the office. Each connector runs on its own and talks to the office server over the network, so it can live on a different machine from the server and the client.

## Connector comparison

| Connector | What it puts in the office | Required inputs | Expected result |
|---|---|---|---|
| [Claude Code](#claude-code) | Every Claude Code session as an agent, with prompts, tool use, permission requests and subagents. | A machine running Claude Code, `agent-office-claude`, the office server URL and a connector token. | Each project folder appears as an agent; prompts, tools and permission requests update live and helpers meet in meeting rooms. |
| [Paperclip](#paperclip) | Paperclip agents with their tasks, approvals, spend, blockers and errors. | Paperclip URL, a board API key for an authenticated instance (optional in local trusted mode), optional viewer UI URL, office server URL and connector token. | `--once` prints one poll's events; the running connector shows Paperclip agents at desks, active tasks and approvals at your door. |
| [GitHub Actions](#github-actions) | GitHub Actions runners and the jobs they pick up. | A GitHub token with Actions read access (admin for runner listing), `--repo` or `--org` scope, office server URL and connector token. | `--once` previews discovered runners and repos; self-hosted runners stay at desks and job runners work through steps before leaving. |
| [Uptime Kuma](#uptime-kuma) | Website up/down events as racks in the server room, monitored by Sam. | A top-level `uptimeKumaToken` in `office.yaml`, plus the Kuma webhook URL and Authorization header. | The test succeeds; Sam joins Operations and each site's first real notification assigns a rack that blinks green or red. |
| [Dummy](#dummy) | A pretend team for testing and demos. | A checkout or executable; the office server URL and connector token when not running locally. | Dummy agents appear and react to `add`, `ask`, `fail`, `block`, `done`, `pause`, `meet` and `remove` commands. |
| [Custom / SDK](#custom-connectors-and-the-sdk) | Any other tool or workflow wired to the office. | Event batches or `@agent-office/connector-sdk`, a source name, `protocol: 1`, office server URL and connector token. | Agents arrive with `agent.hello`, update with `agent.status` and `agent.say`, and leave with `agent.bye`. |

## Shared connector setup

Connectors need the office server's URL and a connector token. Set `AGENT_OFFICE_URL` and `AGENT_OFFICE_TOKEN` (or pass `--url` and `--token`), and use a token from `connectors.tokens` in `office.yaml` unless the server is open. See [Configuration](configuration.md) for tokens, TLS and what connectors do when the server drops or versions differ.

## Claude Code

**Required inputs:** a machine with Claude Code, the `agent-office-claude` app, the server URL and a connector token.

**Expected result:** the hooks report each session to the connector, and each project folder appears in the office as an agent with its prompts, tool activity, permission requests and helpers.

`agent-office-claude` runs on each machine where you use Claude Code. Claude Code reports each hook event to it, and it tells the office server what every session is doing.

```bash
./agent-office-claude install                           # once: adds the hooks to ~/.claude/settings.json
./agent-office-claude --url office.lan:4300 --token <connector-token>   # keep this running
```

From source: `npm run claude -- install`, then `npm run claude -- --url localhost:4300`. `agent-office-claude uninstall` removes the hooks again. Both commands only touch their own entries, and `install` keeps a copy of the original file as `settings.json.before-agent-office`.

- **Each project folder is one agent.** Sessions in the same folder are the same person, so they keep their XP and desk. A second session open at the same time gets a seat of its own. Each machine's agents share a team pod (`--team` to change it), and agents get a friendly name you can change in `office.yaml`.
- **Subagents are helpers** who report to the session's agent and leave when they finish. While a helper works, it and the session's agent meet in a meeting room, and the agent goes back to their desk when the helper is done. Turn helpers off with `--no-subagents`.
- **The hooks never get in Claude Code's way.** Each hook is a `curl` that gives up after a second and never fails or prints, so Claude Code works the same whether or not the connector is running. `install --http` uses Claude Code's built-in HTTP hooks instead, which avoids `curl` but logs an error for each event while the connector is off. HTTP hooks are the default on Windows.
- **Privacy.** Prompts become task titles, and commands and file names show as activity, for anyone watching the office to see. With `--private`, the office shows only "Prompt 3", "Running a command", "Editing a file" and so on. The connector only listens on `127.0.0.1`.
- **`--idle 60`** sets how many minutes a quiet session stays before it leaves. A closed terminal doesn't always say goodbye.
- **Trying it without installing:** `agent-office-claude hooks > hooks.json` prints the hooks, and `claude --settings hooks.json` uses them for that session only.

| In Claude Code | In the office |
|---|---|
| Session starts | Arrives (or comes back) and settles in |
| Prompt submitted | Working, on a task titled from the prompt |
| Tool use | The tool and what it's doing: "Editing login.ts", "Run the tests" |
| Permission request, or needs input | Queues at your door: "Allow Bash?" |
| Turn finishes (`Stop`) | Task done: XP, confetti, then idle |
| API error (`StopFailure`) | Failed: "Rate limited" |
| Interrupted | Idle; the task isn't counted as done |
| Subagent | A helper ("Explore helper") working on what it was given, in a meeting room with the session's agent |
| Session ends, or idle too long | Leaves |

## Paperclip

**Required inputs:** Paperclip's URL as seen from the connector machine, a Paperclip board API key for an authenticated instance, the office server URL and a connector token. Optionally set a viewer UI URL and company filters.

**Expected result:** `--once` prints the events from one poll; keeping the connector running shows Paperclip agents in the office with their tasks, approvals, spend, blockers and errors. It only reads from Paperclip and never changes anything there.

`agent-office-paperclip` polls a Paperclip instance (every 5 seconds by default) and sends what its agents are doing to the office.

Run this on the Paperclip host or another machine that can reach its API and the office server. Set `PAPERCLIP_URL` to the Paperclip instance as seen from that machine. For an authenticated instance, set `PAPERCLIP_API_KEY` to a Paperclip board API key. You can omit this key for a local trusted instance.

```bash
export PAPERCLIP_URL=http://localhost:3100
# Optional: address viewers use to open approvals, issues and agent profiles.
export PAPERCLIP_UI_URL=https://paperclip.example.com
export PAPERCLIP_API_KEY='YOUR-PAPERCLIP-BOARD-KEY'
export AGENT_OFFICE_URL=http://192.168.1.50:4300
export AGENT_OFFICE_TOKEN='YOUR-CONNECTOR-TOKEN'
npm run paperclip -- --once
npm run paperclip
```

The preview shows what the connector reads. Leave the final command running to see Paperclip agents and their activities in the office.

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
| Idle agent assigned a blocked task | Idle, with a link to the blocked issue |
| Active agent assigned a blocked task | Blocked |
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

Agent cards link back to the agent in Paperclip, and tasks link to the issue. Agent keys in `office.yaml` are Paperclip's agent ids (`paperclip:<uuid>`), so renaming an agent in Paperclip keeps its look. Names supplied by Paperclip are read-only in the agent editor. You can still edit gender and randomise appearance.

## GitHub Actions

**Required inputs:** a GitHub token with Actions read access (admin for listing self-hosted runners), an explicit `--repo` or `--org` scope or credentials that can discover repositories, the office server URL and a connector token.

**Expected result:** `--once` previews discovery; the running connector makes each Actions runner an agent, shows running jobs step by step and records successes, failures and cancellations. It only reads from GitHub and never changes anything there.

`agent-office-github` polls GitHub (every 10 seconds by default) and makes each Actions runner an agent. When a runner picks up a job, its agent sits down and works on it.

Use a machine that can reach both GitHub and the office server. Set `AGENT_OFFICE_TOKEN` to a value from `connectors.tokens`. For GitHub access, sign in with `gh auth login` or set `GITHUB_TOKEN` to a token with Actions read access to the repositories you want to watch.

```bash
export AGENT_OFFICE_URL=http://192.168.1.50:4300
export AGENT_OFFICE_TOKEN='YOUR-CONNECTOR-TOKEN'
npm run github -- --once
npm run github
```

The first command previews discovery. Leave the second running to send updates. On startup the connector checks visible organisations and accessible, non-archived repositories, including quiet personal repos. It combines runners by GitHub ID and watches the discovered repos for jobs. Restart to discover new repositories or newly populated runner scopes. For idle runners, the GitHub credential needs runner-list access (organisation Self-hosted runners: read or repository Administration: read). Use `--org` or `--repo` to limit monitoring to explicit scopes.

```bash
./agent-office-github --repo acme/web --repo acme/api --url office.lan:4300 --token <connector-token>
./agent-office-github --org acme --url office.lan:4300
```

From source: `npm run github -- --repo acme/web`.

- **`--repo owner/name`** watches a repository; repeat it for more.
- **`--org`** watches every repository in the organisation pushed to in the last day (rechecked every 10 minutes), plus the organisation's self-hosted runners.
- **The GitHub token** comes from `--github-token`, `GITHUB_TOKEN` or `GH_TOKEN`, or else from the GitHub CLI if you're signed in (`gh auth token`). It needs read access to Actions. Listing self-hosted runners needs an admin token. Without one, self-hosted runners still appear when they pick up a job.
- **API use is low.** Requests are conditional, so polls where nothing changed don't count against GitHub's limit (5,000 calls an hour). Watching a repository as busy as Node.js's, with 70 jobs running, barely uses any. `--api` points it at GitHub Enterprise Server.
- **`--linger`** sets how long a self-hosted runner with no jobs stays before going home: 600 seconds by default. Its desk is kept for when there's work again. A single-use runner whose job failed also stays this long, so you see the failure.
- **`--once`** prints the events from one poll instead of sending them.

How GitHub Actions shows up in the office:

| In GitHub Actions | In the office |
|---|---|
| Self-hosted runner online | In the office, idle ("Waiting for a job"), in the "Self-hosted runners" pod. It's in `office.yaml` and keeps its desk. |
| Self-hosted runner offline | Leaves; its desk is kept |
| GitHub-hosted runner picks up a job | GitHub makes a fresh runner for every job, so a new agent arrives for the job, in a pod named after the repository ("GitHub-hosted runner · ubuntu-latest"). It leaves for good about 20 seconds after the job ends. It's a temporary agent: it isn't written to `office.yaml`, and its desk is freed. |
| Larger or autoscaled runner (made for one job; its name ends in a long number) picks up a job | The same, in a pod named after the runner group |
| Job running | Working on "Workflow · job" (linked to the job's log), using the step it's on, with the repository and branch |
| Job succeeded | Task done: XP and a feed entry |
| Job failed or timed out | Failed, with the step that failed |
| Job cancelled | Idle |
| No jobs for `--linger` seconds | Leaves until there's work again |

Each runner is one agent: its key is the runner's id (`github:runner-<id>`). Runners get people's names, all different among those in the office, and the Ops persona. Change a self-hosted runner's name in `office.yaml` if you like.

Other connectors can bring in one-off agents the same way, with `temporary: true` in `agent.hello`.

## Uptime Kuma

**Required inputs:** a top-level `uptimeKumaToken` in `office.yaml`, and a Webhook notification in Uptime Kuma with the receiver URL and Bearer header.

**Expected result:** the test notification is acknowledged; Sam the permanent Ops agent appears in Operations, and each site's first real up/down notification assigns it a rack that lights green or red and smokes when down.

Set a dedicated top-level secret in `office.yaml` to enable the receiver and seat Sam, the permanent Ops agent, in Operations.

```yaml
uptimeKumaToken: replace-with-a-long-random-secret
```

The webhook receiver runs inside the office server. Setting the top-level `uptimeKumaToken` above enables it. In Kuma, open **Settings → Notifications → Setup Notification**, select **Webhook**, and enter:

| Setting | Value |
|---|---|
| URL | `http://192.168.1.50:4300/api/v1/uptime-kuma` (use the office server's LAN address or HTTPS endpoint) |
| Method and body | POST, default JSON |
| Additional Headers | `{"Authorization":"Bearer YOUR-KUMA-TOKEN"}` |

Click **Test** to verify delivery, save the notification, then enable it on each website monitor. Empty racks stay dark after a test. A site's first real up or down notification assigns it a rack and lights it green or red. For a custom JSON body use `monitorId`, `name`, `status` (up/down), and an optional ISO timestamp in `time`.

The room has ten racks in two rows, with aisles between cabinets and a service position in front of each rack. Each site keeps its rack across restarts. Older saves with more than ten sites get enough racks to retain every site. A down event makes Sam panic and the whole rack blink red and smoke. On recovery Sam walks to the rack and works for five seconds before it blinks green. He handles one repair at a time and returns to his desk afterward.

## Dummy

**Required inputs:** a repository checkout or built executable; the office server URL, connector token and an optional source name when running against a remote or authenticated server.

**Expected result:** the fake team appears in the office and responds to terminal commands for adding, asking, failing, blocking, completing, pausing, meeting and removing agents.

A pretend team for testing. Other connectors use the same HTTP API, or `packages/connector-sdk`.

```bash
npm run dummy -- --agents 12
```

While the dummy runs, type `add 20`, `ask`, `fail`, `block`, `done`, `pause`, `meet` or `remove 5` into its terminal to make things happen.

From another machine:

```bash
./agent-office-dummy --url office.lan:4300 --token a-long-connector-secret --source build-box
```

## Custom connectors and the SDK

**Required inputs:** event batches or the `@agent-office/connector-sdk` package, a source name, `protocol: 1` (the SDK includes it), the office server URL and a connector token.

**Expected result:** agents appear with `agent.hello`, update with `agent.status` and `agent.say`, earn XP on `task.done`, and leave with `agent.bye`; agents missing from `present` or silent past `presenceTimeout` leave too, keeping their desks until they return.

For the event schema, batch format, SDK example and HTTP endpoints, see [Writing a connector](development.md#writing-a-connector) in Development.
