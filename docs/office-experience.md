# Office experience

What you'll see once the office is running.

![The office with a dummy team: agents at their desks, some queuing at your door, and the side panel listing who needs you](screenshots/office.png)

## The floor plan

The main office is a rectangle. Your office, the server room and the meeting rooms are built on outside its walls.

![Your office, with agents queuing at the red door for a decision](screenshots/your-door.png)

- **Your office** is built on outside the left wall, at the front, as far from the way in as it can be. Its red door opens into the main office, and swings open for anyone going through. The walls are cut away at about head height so you can see in. You sit at your desk facing the door, working away, with bookshelves behind you. You never chat or wander. Agents that need your decision queue outside your door and back up the walkway by the left wall. A light over the door flashes while anyone is waiting. You're written to `office.yaml` under `office.owner` the first time the server starts: change your `name` and `look` there.
- **The way in**, the lift with reception beside it, is at the right end of the back wall. The back wall always has room for both, however empty the office is.
- **The server room** is built on behind the back wall, just past the lift, with racks of blinking servers and a steel door. Its walls facing you are cut away at knee height, so you can see all the racks. Ops agents look in on the servers now and then.
- **Along the back wall** are the coffee counter and water cooler, the task board, and decoration.
- **Team pods** fill the middle, and **meeting rooms** are built on down the outside of the right wall (see below).
- **Size:** the office grows to fit and doesn't stay square. It's as small as it can be, without getting much longer one way than the other.

![The server room: one rack per monitored site, with a down site blinking red and smoking](screenshots/server-room.png)

## Kitchen and meals

The kitchen extends from the near edge of the hall. Its low divider has one swinging door, leaving the outside windows clear. Drinks cabinets, food fridges, cupboards and a microwave wrap around the corner. The kitchen has one four-seat table for every four agents present, rounded up.

Breakfast starts at 8 am, lunch at noon and dinner at 6 pm in the office time zone. Agents take the current meal when free, up to the next meal or midnight. They reserve a free fridge or microwave and a random chair, collect food, sit for 45 seconds and return to work. An agent interrupted before sitting can try again. The server remembers the last meal across restarts.

Idle agents can also get a snack and sit for 15 seconds. The timer varies between 12 and 18 minutes. Work interrupts either kind of break immediately.

## Office design and weather

Open **Office** in the bottom toolbar to change the floor, wall colours, team rugs and weather. Save changes to share the design with everyone. Reset restores the default selections when you save. The server keeps these settings in `office.state.json`.

Simulated weather changes every half hour and includes winter snow. You can also choose a fixed sky. To enable **Live**, set the server environment variable `AGENT_OFFICE_WEATHER` to a latitude and longitude, for example `51.51,-0.13`, then start the server and select Live. In this mode the server sends those coordinates to [Open-Meteo](https://open-meteo.com/en/docs) for current conditions every 15 minutes. If the request fails, the office uses simulated weather until the feed returns.

Every point agents earn also counts towards lifetime office XP. Existing offices start with the sum of their saved records. Agents leaving or being removed do not reduce the total. The Office panel shows progress towards the next unlock.

| Office XP | Kitchen upgrade |
| ---: | --- |
| 500 | Herb garden |
| 1,500 | Drinks dispenser |
| 3,000 | Espresso bar |
| 5,000 | Aquarium |
| 8,000 | Snack machine |
| 18,000 | Arcade cabinet |

Idle agents visit installed upgrades. Use the tick boxes to hide or restore them and the position selectors to swap counter spaces, from 1 beside the fridges to 6 by the door. Moving an item keeps the aisles clear and costs no XP.

## Meeting rooms

The office has one meeting room for every four agents, rounded up: 1 for up to 4 agents, 4 for 14. The rooms are built on down the outside of the right-hand wall. Each one is walled in glass, with its door onto the office and a corridor in front. A big office would get very long, so once there are many rooms some go round the corner, built on along the outside of the front wall. Each room has a table with four chairs and standing room at the ends, so it holds 8 people.

![Agents meeting in the glass-walled meeting rooms along the right wall](screenshots/meeting-rooms.png)

Agents go to a meeting room when they work together:

- **They say so.** An `agent.status` with `with: ["other-agent"]` means they're working with that agent right now. The Claude Code connector sends this for subagents, so a helper and its session meet while the helper works.
- **They're working on the same task:** two agents from the same source, both `working`, on the same task `id`.
- **One hands a task to another:** they talk it over in a room for about 25 seconds.

Groups join up: if A works with B and B with C, all three meet. A group goes to the free room nearest their desks and stays there while the group lasts. Everyone takes a chair first, then the standing places. When the work ends, or someone stops to wait for you, the meeting breaks up and everyone walks back to their desk. If every room is in use, a new group works from their own desks. The feed says "Ada and Bram are meeting in Room 2" once, rather than every time a meeting pauses and resumes. While in a meeting, an agent's activity reads "Room 2 with Bram · Fix login".

## Office life

- **The office manager** runs a reception desk by the lift. The server makes one up the first time it starts, with a name and a look, and writes them to `office.yaml` under `office.manager`. Change them there, or set `manager: false` for no reception. The manager mostly stays at the desk, but now and then gets a coffee, waters the plants or makes a fuss of the pet. They have a "Front desk" spot in the side panel.
- **Newcomers check in.** Agents arriving after the office has started, Claude Code subagents included, come up in the lift and stop at reception for two seconds. The manager greets them, and then they go to their desk or meeting. If a whole team arrives at once, three check in at a time and the rest go straight to their desks.
- **Visitors** turn up about every `visitors` minutes, picked at random around that. A courier brings a parcel, which the manager signs for and carries to someone's desk. Now and then the parcel is for you: the manager takes it up to your office, the door opens for them, and they hand it to you at your desk. Or a guest calls in to see someone, chats with the manager, and leaves by the lift. Both appear in the feed. On a separate timer with the same average interval, a cleaner vacuums the aisles and a custodian mops around the coffee machine and water cooler. They take turns and stay out of the feed. Setting `visitors` to 0 stops all visits. Visitors aren't agents, so they don't appear in the side panel or the counts.
- **Other visitors** rotate about every five minutes by default (half the `visitors` interval). A window cleaner wipes the glass from outside, a maintenance worker services the coffee machine, and pest control chases a mouse. A security guard patrols with a torch between 9 pm and 6 am in the office time zone. The manager escorts interview candidates to a free meeting room. A pizza courier and photographer invite up to four idle agents to join them. New work takes priority.
- **Pets** (`pet: cat`, `dog`, `both` or `none`): one for every 25 agents, up to 6. They nap and wander; dogs settle less and often trot over to someone. Older files with `cats: false` get no pets.
- **Idle agents** get coffee, look out of the window, read, nap, visit someone's desk, and chat by the water cooler. A cooler chat brings along another agent who's free. If an agent is given work while away from their desk, a "!" pops up over their head and they hurry back at twice the pace.
- **Bathroom breaks** are an occasional idle activity. Agents reserve a free cubicle, spend 10 seconds behind its closed door, wash their hands and return to their desk. A red latch means occupied. New work interrupts the break. The office adds one cubicle per four agents, rounding up, and remembers the highest count in `office.state.json` even if the team shrinks.
- **Seasons**, by the date in the office's time zone:
  - **December:** a tree with presents, a wreath on your office wall, garlands and Santa hats. There's snow on the window sills, and Christmas lights round the outside of the office: along the tops of the walls, round the walls of your office and the server room, round the glass of the meeting rooms, and on reception. Desk plants become mini Christmas trees with their own lights. The lights twinkle by day and glow from dusk.
  - **20–31 October:** pumpkins and Halloween bunting.
  - **7–14 February:** Valentine's bunting.

  `seasonal: false` turns these off, and `seasonal: christmas` (or `halloween`, `valentine`) forces one, for example to preview it.

![The office in December: a tree, garlands, Christmas lights and Santa hats](screenshots/christmas.png)

## Personas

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

## Experience and desk upgrades

Agents earn XP as they work, and their desks improve as they level up.

| Earned by | XP |
|---|---|
| Finishing a task (`task.done`, once per task) | 20 |
| A run that ends without failing (`working` → anything but `failed`) | 5 |
| Each minute spent `working` | 1 |
| Handing a task to someone else | 3 |

Level *n* needs 25 × (*n* − 1)² XP: level 2 at 25, 3 at 100, 5 at 400, 10 at 2,025. Failures don't cost XP. Each level-up gets confetti, a "Level 5!" speech bubble and a feed entry naming what was earned. The agent card shows progress to the next level and the next upgrade.

![An agent card: persona, personality, team, XP progress, next desk upgrade and monthly spend](screenshots/agent-card.png)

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

## Client controls

Click an agent, then click their portrait to open **Relationships**. Choose **Edit agent** next to **Back**. Choose **Desk style** to preview a workstation. Automatic follows the agent’s persona and uses General for custom personas. A manual choice changes only the equipment and keeps earned desk upgrades. Type a name or randomise it, choose Male or Female, and randomise the appearance as often as you like. Gender guides future randomisations. **Save changes** updates the office for everyone and saves the profile in `office.yaml`. Temporary agents keep edits only for their visit. **Cancel** discards the preview.

Drag to pan and scroll to zoom. Keys: `/` search, `f` fit, `n` names, `p` panel, `+`/`-` zoom, arrow keys pan, `Esc` deselect. URL options: `?tv` hides the controls (for a wall display) and `?hour=22` previews night lighting. The server is chosen when you start the client app with `--server`.

![The office at night (`?hour=22`), with lamps and screens glowing](screenshots/night.png)
