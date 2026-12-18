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

## Contents

- [About the office](#about-the-office)
  - [The floor plan](#the-floor-plan)
  - [Meeting rooms](#meeting-rooms)
  - [Office life](#office-life)
  - [Personas](#personas)
  - [Experience and desk upgrades](#experience-and-desk-upgrades)
  - [Client controls](#client-controls)
- [Installation](#installation)
  - [Quick start (one machine, from source)](#quick-start-one-machine-from-source)
  - [Install the server and connectors](#install-the-server-and-connectors)
  - [Running across machines](#running-across-machines)
  - [office.yaml](#officeyaml)
  - [Claude Code](#claude-code)
  - [Paperclip](#paperclip)
  - [GitHub Actions](#github-actions)
  - [Uptime Kuma](#uptime-kuma)
  - [Agent Office Portal](#agent-office-portal)
- [Development](#development)
  - [Building the apps](#building-the-apps)
  - [Build & Release](#build--release)
  - [Writing a connector](#writing-a-connector)
  - [Layout](#layout)

## About the office

What you'll see once the office is running.

### The floor plan

The main office is a rectangle. Your office, the server room and the meeting rooms are built on outside its walls.

![Your office, with agents queuing at the red door for a decision](docs/screenshots/your-door.png)

- **Your office** is built on outside the left wall, at the front, as far from the way in as it can be. Its red door opens into the main office, and swings open for anyone going through. The walls are cut away at about head height so you can see in. You sit at your desk facing the door, working away, with bookshelves behind you. You never chat or wander. Agents that need your decision queue outside your door and back up the walkway by the left wall. A light over the door flashes while anyone is waiting. You're written to `office.yaml` under `office.owner` the first time the server starts: change your `name` and `look` there.
- **The way in**, the lift with reception beside it, is at the right end of the back wall. The back wall always has room for both, however empty the office is.
- **The server room** is built on behind the back wall, just past the lift, with racks of blinking servers and a steel door. Its walls facing you are cut away at knee height, so you can see all the racks. Ops agents look in on the servers now and then.
- **Along the back wall** are the kitchen (water cooler and coffee), the task board, and decoration.
- **Team pods** fill the middle, and **meeting rooms** are built on down the outside of the right wall (see below).
- **Size:** the office grows to fit and doesn't stay square. It's as small as it can be, without getting much longer one way than the other.

![The server room: one rack per monitored site, with a down site blinking red and smoking](docs/screenshots/server-room.png)

### Meeting rooms

The office has one meeting room for every four agents, rounded up: 1 for up to 4 agents, 4 for 14. The rooms are built on down the outside of the right-hand wall. Each one is walled in glass, with its door onto the office and a corridor in front. A big office would get very long, so once there are many rooms some go round the corner, built on along the outside of the front wall. Each room has a table with four chairs and standing room at the ends, so it holds 8 people.

![Agents meeting in the glass-walled meeting rooms along the right wall](docs/screenshots/meeting-rooms.png)

Agents go to a meeting room when they work together:

- **They say so.** An `agent.status` with `with: ["other-agent"]` means they're working with that agent right now. The Claude Code connector sends this for subagents, so a helper and its session meet while the helper works.
- **They're working on the same task:** two agents from the same source, both `working`, on the same task `id`.
- **One hands a task to another:** they talk it over in a room for about 25 seconds.

Groups join up: if A works with B and B with C, all three meet. A group goes to the free room nearest their desks and stays there while the group lasts. Everyone takes a chair first, then the standing places. When the work ends, or someone stops to wait for you, the meeting breaks up and everyone walks back to their desk. If every room is in use, a new group works from their own desks. The feed says "Ada and Bram are meeting in Room 2" once, rather than every time a meeting pauses and resumes. While in a meeting, an agent's activity reads "Room 2 with Bram · Fix login".

### Office life

- **The office manager** runs a reception desk by the lift. The server makes one up the first time it starts, with a name and a look, and writes them to `office.yaml` under `office.manager`. Change them there, or set `manager: false` for no reception. The manager mostly stays at the desk, but now and then gets a coffee, waters the plants or makes a fuss of the pet. They have a "Front desk" spot in the side panel.
- **Newcomers check in.** Agents arriving after the office has started, Claude Code subagents included, come up in the lift and stop at reception for two seconds. The manager greets them, and then they go to their desk or meeting. If a whole team arrives at once, three check in at a time and the rest go straight to their desks.
- **Visitors** turn up about every `visitors` minutes, picked at random around that. A courier brings a parcel, which the manager signs for and carries to someone's desk. Now and then the parcel is for you: the manager takes it up to your office, the door opens for them, and they hand it to you at your desk. Or a guest calls in to see someone, chats with the manager, and leaves by the lift. Both appear in the feed. Visitors aren't agents, so they don't appear in the side panel or the counts.
- **Pets** (`pet: cat`, `dog`, `both` or `none`): one for every 25 agents, up to 6. They nap and wander; dogs settle less and often trot over to someone. Older files with `cats: false` get no pets.
- **Idle agents** get coffee, look out of the window, read, nap, visit someone's desk, and chat by the water cooler. A cooler chat brings along another agent who's free. If an agent is given work while away from their desk, a "!" pops up over their head and they hurry back at twice the pace.
- **Seasons**, by the date in the office's time zone:
  - **December:** a tree with presents, a wreath on your office wall, garlands and Santa hats. There's snow on the window sills, and Christmas lights round the outside of the office: along the tops of the walls, round the walls of your office and the server room, round the glass of the meeting rooms, and on reception. Desk plants become mini Christmas trees with their own lights. The lights twinkle by day and glow from dusk.
  - **20–31 October:** pumpkins and Halloween bunting.
  - **7–14 February:** Valentine's bunting.

  `seasonal: false` turns these off, and `seasonal: christmas` (or `halloween`, `valentine`) forces one, for example to preview it.

![The office in December: a tree, garlands, Christmas lights and Santa hats](docs/screenshots/christmas.png)

### Personas

Every agent has a persona: what kind of worker they are. It sets what they say around the office and the little pictures (emotes) that pop up over their heads while they work. Connectors rarely send short, readable lines of their own, so the office makes up its chatter, and the persona keeps it on brand. A writer talks about drafts and headlines, never linting.

| Persona | Says things like | Emotes |
|---|---|---|
| `coder` | "Refactoring while I'm here." "Merged!" | idea bulb, `</>`, coffee |
| `writer` | "That headline needs work." "Draft's done." | pen, book, idea |
| `analyst` | "Pivot table time." "Report's out." | chart, clipboard, idea |
| `tester` | "Can't reproduce. Yet." "All passing." | bug, flask, clipboard |
| `designer` | "More whitespace." "Mockups are up." | palette, pen, idea |
| `researcher` | "Citation needed." "Findings are in." | magnifier, flask, book |
| `ops` | "It's always DNS." "Back to green." | gear, chart, `</>` |
| `lead` | "Who owns this?" "Roadmap's updated." | clipboard, chart, note |
| `generalist` | "Making progress." "Done!" | idea, note, star |

- **What they say:**
  - While working, about every 20 to 60 seconds, they either show an emote or say a work line.
  - On finishing a task, they sometimes say a "done" line.
  - When stuck, they take a "stuck" line to their lead.
  - When chatting at the cooler or someone's desk, they mix chat lines with their personality's lines.
- **Where it comes from:** a new agent gets its persona from its role ("Copywriter" → writer, "QA engineer" → tester, "Tech lead" → lead), and it's written to `office.yaml` as `persona:`. A connector can name one in `agent.hello` (`persona: "researcher"`). The Claude Code connector makes sessions coders, Explore helpers researchers and Plan helpers leads.
- **Your own:** change a built-in, or add your own under `personas:` in `office.yaml`: `label`, `work`, `chat`, `done`, `stuck`, `emotes`, and `match` (a regular expression for roles that should get it). New personas are matched before the built-in ones. An agent's own `lines:` replace everything it says.

### Experience and desk upgrades

Agents earn XP as they work, and their desks improve as they level up.

| Earned by | XP |
|---|---|
| Finishing a task (`task.done`, once per task) | 20 |
| A run that ends without failing (`working` → anything but `failed`) | 5 |
| Each minute spent `working` | 1 |
| Handing a task to someone else | 3 |

Level *n* needs 25 × (*n* − 1)² XP: level 2 at 25, 3 at 100, 5 at 400, 10 at 2,025. Failures don't cost XP. Each level-up gets confetti, a "Level 5!" speech bubble and a feed entry naming what was earned. The agent card shows progress to the next level and the next upgrade.

![An agent card: persona, personality, team, XP progress, next desk upgrade and monthly spend](docs/screenshots/agent-card.png)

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

### Client controls

Click an agent, then click their portrait to open **Relationships**. Choose **Edit agent** next to **Back**. Type a name or randomise it, choose Male or Female, and randomise the appearance as often as you like. Gender guides future randomisations. **Save changes** updates the office for everyone and saves the profile in `office.yaml`. Temporary agents keep edits only for their visit. **Cancel** discards the preview.

Drag to pan and scroll to zoom. Keys: `/` search, `f` fit, `n` names, `p` panel, `+`/`-` zoom, arrow keys pan, `Esc` deselect. URL options: `?tv` hides the controls (for a wall display) and `?hour=22` previews night lighting. The server is chosen when you start the client app with `--server`.

![The office at night (`?hour=22`), with lamps and screens glowing](docs/screenshots/night.png)

## Installation

Getting the server, a client and your connectors running.

### Quick start (one machine, from source)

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

### Install the server and connectors

Start with the server, then set up whichever connectors you use. These commands run from a checkout of this repository. On each machine that will run an Agent Office process, install Node.js 23.6 or later and run `npm ci` from the repository root. For machines without a source checkout, see [Building the apps](#building-the-apps) for the single-file executables.

#### 1. Office server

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

Start `npm run server` again and leave it running. From a machine on the same LAN, run `curl http://192.168.1.50:4300/api/v1/info` using the server's IP. The JSON response should identify `agent-office-server`. If it is unreachable, check the listening address and firewall access to port 4300. Use HTTPS when crossing untrusted networks as described under [Running across machines](#running-across-machines).

#### 2. Uptime Kuma on your NAS

The webhook receiver runs inside the office server. Setting the top-level `uptimeKumaToken` above enables it. In Kuma, open **Settings → Notifications → Setup Notification**, select **Webhook**, and enter:

| Setting | Value |
|---|---|
| URL | `http://192.168.1.50:4300/api/v1/uptime-kuma` (use the office server's LAN address or HTTPS endpoint) |
| Method and body | POST, default JSON |
| Additional Headers | `{"Authorization":"Bearer YOUR-KUMA-TOKEN"}` |

Click **Test** to verify delivery, save the notification, then enable it on each website monitor. Empty racks stay dark after a test. A site's first real up or down notification assigns it a rack and lights it green or red.

#### 3. GitHub Actions connector

Use a machine that can reach both GitHub and the office server. Set `AGENT_OFFICE_TOKEN` to a value from `connectors.tokens`. For GitHub access, sign in with `gh auth login` or set `GITHUB_TOKEN` to a token with Actions read access to the repositories you want to watch.

```bash
export AGENT_OFFICE_URL=http://192.168.1.50:4300
export AGENT_OFFICE_TOKEN='YOUR-CONNECTOR-TOKEN'
npm run github -- --once
npm run github
```

The first command previews discovery. Leave the second running to send updates. On startup the connector checks visible organisations and accessible, non-archived repositories, including quiet personal repos. It combines runners by GitHub ID and watches the discovered repos for jobs. Restart to discover new repositories or newly populated runner scopes. For idle runners, the GitHub credential needs runner-list access (organisation Self-hosted runners: read or repository Administration: read). Use `--org` or `--repo` to limit monitoring to explicit scopes. See [GitHub Actions](#github-actions).

#### 4. Paperclip connector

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

The preview shows what the connector reads. Leave the final command running to see Paperclip agents and their activities in the office. See [Paperclip](#paperclip) for board key creation and company filtering.

### Running across machines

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

**Security.** The password and connector tokens travel as `Authorization: Bearer` headers, and `office.yaml` holds them in plain text, so keep that file private. Across untrusted networks, use TLS: either point `server.tls` at a certificate and key, or put the server behind a reverse proxy that terminates HTTPS. Clients then use `--server https://office.example.com`, and the relay switches to `wss`. For a self-signed certificate, start the client and connectors with `NODE_EXTRA_CA_CERTS=cert.pem`. The client serves its UI on `127.0.0.1` only. If you use `--host 0.0.0.0`, then once you have logged in, anyone who can reach that port can watch the office, edit profiles and delete sections.

### office.yaml

The server creates `office.yaml` in the directory you run it from, with every option commented. Use `--config path/to/office.yaml` or `AGENT_OFFICE_CONFIG` to put it somewhere else. The server reloads the file when you save it, so you don't need to restart.

```yaml
office:
  name: Intera Digital
  timezone: Europe/London
  pet: dog               # cat, dog, both or none
  visitors: 10           # a courier or guest about every 10 minutes; 0 for none
  seasonal: true         # decorations by the calendar; false, or force christmas / halloween / valentine
  manager:               # generated on first start; false for no reception
    name: Pat
    look: { skin: 2, hair: grey, hairStyle: bob, shirt: cream, pants: navy, glasses: true }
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
    traits: [Quiet, Curious]
    look: { skin: 3, hair: auburn, hairStyle: bun, shirt: teal, pants: navy, hat: red, glasses: true, beard: false }
```

How agents get into the file and stay consistent:

- Agents are keyed by `source:agentId`, so two machines can both have an agent called `main` without clashing.
- **Auto-registration.** The first time a connector mentions an unknown agent, the server writes an entry with a generated look and two or three randomly selected personality tags. The look is generated deterministically from the key, and once written the YAML is the source of truth, so the agent looks the same on every visit and after every restart, even if the generator changes later.
- **The YAML wins.** A connector's `name`, `role` and `team` only fill in a new entry. If you edit them in the file, the connector can't change them back.
- **Partial looks are fine.** Any look field you leave out is filled from the generator. Colours accept palette names or `"#rrggbb"`.
- **Teams share a pod of desks.** `team` defaults to the source. Same-named teams from different sources share a pod. Pods hold 12 desks and split as they grow.
- Click a team name on the rug or an open part of the rug to see each agent’s level, including offline agents. **Delete section** clears that rug and its desks for everyone. Agent definitions and XP stay saved. Agents return as soon as their connector reports them online again, which can be immediate. The built-in site monitoring agent returns on the next monitor heartbeat or immediately if a repair is in progress.
- `hidden: true` keeps an agent out of the office without forgetting its look.
- `lead: true` puts the agent at the head of its pod, and blocked teammates walk over to it. `reportsTo` picks someone specific instead.

Runtime history (XP, levels, desk positions, the news feed) lives in `office.state.json` next to the YAML, so the YAML stays about *who* the agents are.

On startup the server replaces old personality strings and legacy traits such as `Coffee addict` with new tags in `office.yaml`. It keeps current tags and leaves the agent’s work persona alone. The saved tags persist across restarts.

New tags are Lazy, Loud, Quiet, Friendly, Patient, Curious, Playful, Focused, Dreamy and Grumpy. The profile shows each agent’s tags and their chance of a successful chat with each colleague. Desk and water cooler chats start with a 50% chance of success. Both agents’ tags adjust the odds, with a bonus of 6 percentage points per shared built-in tag and a penalty of 15 points for a Loud and Quiet pairing. The combined adjustment is capped at ±25 percentage points, so success chances range from 25% to 75%. Success adds one relationship point and failure subtracts one, with a shared score from −10 to +10.

Traits also set where an agent wanders when idle. Fine-tune it with `likes: { coffee: 5, nap: 0, … }` (desk, coffee, window, chat, read, board, cat, nap). `lines:` replaces everything the agent says in speech bubbles (persona lines included).

### Claude Code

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

### Paperclip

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

### GitHub Actions

`agent-office-github` polls GitHub (every 10 seconds by default) and makes each Actions runner an agent. When a runner picks up a job, its agent sits down and works on it. It only reads from GitHub and never changes anything there.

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

### Uptime Kuma

Set a dedicated top-level secret in `office.yaml` to enable the receiver and seat Sam, the permanent Ops agent, in Operations.

```yaml
uptimeKumaToken: replace-with-a-long-random-secret
```

On the NAS, add a Webhook notification in Uptime Kuma. Use POST with the default JSON body, set the URL to `https://YOUR-OFFICE-HOST/api/v1/uptime-kuma` (include the office server port if needed), and enter `{"Authorization":"Bearer replace-with-a-long-random-secret"}` in Additional Headers. Test the notification, then enable it on the site monitors. The test acknowledges delivery. Each site's first real notification assigns it a whole rack. For a custom JSON body use `monitorId`, `name`, `status` (up/down), and an optional ISO timestamp in `time`.

The room has ten racks in two rows, with aisles between cabinets and a service position in front of each rack. Each site keeps its rack across restarts. Older saves with more than ten sites get enough racks to retain every site. A down event makes Sam panic and the whole rack blink red and smoke. On recovery Sam walks to the rack and works for five seconds before it blinks green. He handles one repair at a time and returns to his desk afterward.

### Agent Office Portal

The Portal runs on the 32 MB Waveshare ESP32-S3-Touch-AMOLED-1.75C. Run `npm run portal:sim` to preview it on a desktop or `npm run portal:setup` to try phone pairing with simulated credentials.

For hardware, follow the [build and flashing guide](apps/portal/README.md#build-and-flash-from-source). Run `npm run portal:build` to package firmware without touching USB, then `npm run portal:ports` to identify the board. Use `npm run portal:flash -- PORT` with the actual serial port for updates that preserve pairing.

## Development

Building, releasing and extending Agent Office.

### Building the apps

```bash
npm run package
```

This produces, for each app:

- `dist/bin/agent-office-<app>`: a native single-file executable for this OS and CPU, with Node built in. Copy it anywhere and run it.
- `dist/js/agent-office-<app>.cjs`: one portable file that runs on any OS with Node 22 or later (`node agent-office-client.cjs`).

Nothing else needs to be copied. The client embeds its UI, and the server creates its `office.yaml` on first run. Native executables are built for the platform you run `npm run package` on, so build on (or in CI for) each target. `npm run package -- --js-only` skips them.

### Build & Release

In GitHub, open **Actions → Build & Release → Run workflow**, select the branch to release (normally `main`), and enter a version such as `1.2.3` or `v1.2.3`. Both produce the tag `v1.2.3`. Use three numeric components without leading zeros. Existing tags are rejected.

The workflow tests the selected commit, builds and checks the version of each executable, and verifies the Portal image. Once all builds succeed it tags that exact commit, uploads the assets to a draft GitHub Release and publishes it. It needs permission to create tags and releases with the repository's built-in GitHub token. If publishing fails after tagging, check the draft and the run's artifacts before retrying. The workflow will not move an existing tag.

| Release asset | Contents |
| --- | --- |
| `agent-office-vX.Y.Z-linux-{x64,arm64}.tar.gz` | Linux executables, one archive per architecture |
| `agent-office-vX.Y.Z-darwin-{x64,arm64}.tar.gz` | macOS executables for Intel or Apple Silicon |
| `agent-office-vX.Y.Z-win32-x64.zip` | Windows x64 executables |
| `agent-office-vX.Y.Z-node.tar.gz` | Portable JavaScript bundles for Node.js 22 or later |
| `agent-office-1.75C.bin` and `.bin.sha256` | [Waveshare 1.75C firmware](apps/portal/README.md#flash-a-transferred-image-without-the-project). Flashing this merged image overwrites pairing. |
| `SHA256SUMS` | SHA-256 checksums for all archives and firmware |

Each app archive includes the server, desktop client, dummy connector and Claude Code, Paperclip and GitHub connectors. Native apps are not notarized or publisher-signed.

The input version is applied in disposable build checkouts. The tagged source keeps its development version and wire protocol. To reproduce a release locally, check out the tag in a clean working copy and run `node scripts/release-version.mjs 1.2.3 --stamp` with that release's version before installing dependencies and building. This edits the manifests, lockfile, shared app version and ESP-IDF version file. The client compares that stamped shared version with the repository's release tags and shows a small update notice in its top bar when a newer version exists.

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

### Layout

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

`npm test` runs the tests and `npm run typecheck` runs the type checks. For a manual development version change, bump the version in the root `package.json` and in `packages/protocol` (`APP_VERSION`) together; `npm run package` refuses to build if they differ. Bump `PROTOCOL_VERSION` only for wire changes that older apps would misread.
