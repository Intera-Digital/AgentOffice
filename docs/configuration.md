# Configuration

Configuring the office server, agents, network access and secrets.

> **Secrets warning:** `office.yaml` can hold viewer passwords and connector tokens in plain text, and `office.state.json` stores runtime state next to it. Both files are listed in `.gitignore`. Never commit them, paste their contents into issues or pull requests, or include secrets in documentation examples.

## office.yaml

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

### How agents get into the file and stay consistent

- Agents are keyed by `source:agentId`, so two machines can both have an agent called `main` without clashing.
- **Auto-registration.** The first time a connector mentions an unknown agent, the server writes an entry with a generated look and two or three randomly selected personality tags. The look is generated deterministically from the key, and once written the YAML is the source of truth, so the agent looks the same on every visit and after every restart, even if the generator changes later.
- **The YAML wins.** A connector's `name`, `role` and `team` only fill in a new entry. If you edit them in the file, the connector can't change them back.
- **Partial looks are fine.** Any look field you leave out is filled from the generator. Colours accept palette names or `"#rrggbb"`.
- **Desk style.** Set `deskStyle` per agent to `auto` (the default), `coder`, `writer`, `analyst`, `tester`, `designer`, `researcher`, `ops`, `lead` or `generalist`. You can also change it in **Edit agent**. See [Office design and weather](office-experience.md#office-design-and-weather) for the shared settings and live weather configuration.
- **Teams share a pod of desks.** `team` defaults to the source. Same-named teams from different sources share a pod. Pods hold 12 desks and split as they grow.
- Click a team name on the rug or an open part of the rug to see each agent’s level, including offline agents. **Delete section** clears that rug and its desks for everyone. Agent definitions and XP stay saved. Agents return as soon as their connector reports them online again, which can be immediate. The built-in site monitoring agent returns on the next monitor heartbeat or immediately if a repair is in progress.
- `hidden: true` keeps an agent out of the office without forgetting its look.
- `lead: true` puts the agent at the head of its pod, and blocked teammates walk over to it. `reportsTo` picks someone specific instead.

Runtime history (XP, levels, desk positions, the news feed) lives in `office.state.json` next to the YAML, so the YAML stays about *who* the agents are. XP stored in `office.state.json` survives restarts and agents leaving and coming back.

On startup the server replaces old personality strings and legacy traits such as `Coffee addict` with new tags in `office.yaml`. It keeps current tags and leaves the agent’s work persona alone. The saved tags persist across restarts.

New tags are Lazy, Loud, Quiet, Friendly, Patient, Curious, Playful, Focused, Dreamy and Grumpy. The profile shows each agent’s tags and their chance of a successful chat with each colleague. Desk and water cooler chats start at 70%. Both agents’ tags adjust the odds, with a bonus of 6 percentage points per shared built-in tag and a penalty of 15 points for a Loud and Quiet pairing. Odds stay between 10% and 95%. Success adds one relationship point and failure subtracts one, with a shared score from −10 to +10.

Traits also set where an agent wanders when idle. Fine-tune it with `likes: { coffee: 5, nap: 0, … }` (desk, coffee, window, chat, read, board, cat, nap). `lines:` replaces everything the agent says in speech bubbles (persona lines included).

For personas, see [Personas](office-experience.md#personas), and for XP and upgrade rules see [Experience and desk upgrades](office-experience.md#experience-and-desk-upgrades).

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

**Security.** The password and connector tokens travel as `Authorization: Bearer` headers, and `office.yaml` holds them in plain text, so keep that file private. Across untrusted networks, use TLS: either point `server.tls` at a certificate and key, or put the server behind a reverse proxy that terminates HTTPS. Clients then use `--server https://office.example.com`, and the relay switches to `wss`. For a self-signed certificate, start the client and connectors with `NODE_EXTRA_CA_CERTS=cert.pem`. The client serves its UI on `127.0.0.1` only. If you use `--host 0.0.0.0`, then once you have logged in, anyone who can reach that port can watch the office, edit profiles and delete sections.
