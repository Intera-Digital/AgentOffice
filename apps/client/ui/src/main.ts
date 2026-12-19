/**
 * Browser client entry point: connect to the server, keep a World in sync,
 * draw it, and wire up the controls.
 *
 * URL options: ?tv (no chrome), ?hour=22 (preview lighting). The server is
 * chosen when starting the client app; this page talks only to that app.
 */
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./styles.css";
import { PROTOCOL_VERSION } from "@agent-office/protocol";
import { connect, relayUrl } from "./connection.ts";
import { askPassword } from "./login.ts";
import { Renderer } from "./renderer.ts";
import { Metrics } from "./metrics.ts";
import { Panel } from "./ui.ts";
import { officePanel } from "./design.ts";
import { World } from "./world.ts";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const params = new URLSearchParams(location.search);

interface UpdateInfo { current: string; latest: string; available: boolean; url: string }

async function showAvailableUpdate(): Promise<void> {
  try {
    const response = await fetch("/update.json");
    if (!response.ok) return;
    const update = await response.json() as UpdateInfo;
    if (!update.available) return;
    const notice = $<HTMLAnchorElement>("#update");
    notice.href = update.url;
    notice.dataset.tip = `Update available: v${update.latest} (you have v${update.current})`;
    notice.setAttribute("aria-label", notice.dataset.tip);
    notice.hidden = false;
  } catch {
    // Being offline or rate-limited should leave the optional notice hidden.
  }
}

let panel: Panel | undefined;
let renderer: Renderer | undefined;

const world = new World({
  layout: (layout, first) => renderer?.setLayout(layout, first),
  celebrate: (p, n) => renderer?.celebrate(p, n),
  changed: () => panel?.invalidate(),
});
const refreshDesign = officePanel(world, message => connection.send(message));
const metrics = new Metrics(world);
renderer = new Renderer(world, $<HTMLCanvasElement>("#office"), {
  onBoard: () => metrics.open(),
  onSelect: () => panel?.refresh(),
});
panel = new Panel(world, renderer, message => connection.send(message));
if (params.has("hour")) renderer.hourOverride = Number(params.get("hour"));

let incompatible = false;
const connection = connect(relayUrl(), {
  message(m) {
    if (m.t === "init") {
      incompatible = m.protocol !== PROTOCOL_VERSION;
      if (incompatible) {
        panel!.setProblem(`The office server speaks protocol ${m.protocol}; this client speaks ${PROTOCOL_VERSION}. Upgrade the older one.`);
        return;
      }
      panel!.setProblem(null);
      panel!.setOnline(true);
    }
    if (incompatible) return;
    if (m.t === "init") {
      world.init(m);
      metrics.reset(m.work ?? []);
    } else if (m.t === "patch") {
      world.patch(m);
      if (m.work) metrics.update(m.work);
    } else if (m.t === "agentEditResult") panel!.editResult(m);
    else if (m.t === "sources") world.setSources(m.sources);
    if ((m.t === "patch" || m.t === "init") && m.environment) refreshDesign();
  },
  online: (up, reason) => {
    if (!up) panel!.setOnline(false, reason); // up is reported when init arrives
  },
  refused: (reason) => askPassword(reason, () => connection.retry()),
});

// ─── Controls ────────────────────────────────────────────────────────────────

const toggleNames = () => {
  renderer!.showNames = !renderer!.showNames;
  $("#names").setAttribute("aria-pressed", String(renderer!.showNames));
};
const setWide = (wide: boolean) => {
  document.body.classList.toggle("wide", wide);
  $("#hide").textContent = wide ? "Show panel" : "Hide panel";
};
$("#in").onclick = () => renderer!.zoomBy(1);
$("#out").onclick = () => renderer!.zoomBy(-1);
$("#fit").onclick = () => renderer!.fit();
$("#names").onclick = toggleNames;
$("#hide").onclick = () => setWide(!document.body.classList.contains("wide"));
$<HTMLSelectElement>("#light").onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value;
  renderer!.hourOverride = v ? Number(v) : null;
  renderer!.resetDaylight();
};

if (params.has("tv")) document.body.classList.add("wide", "tv");
else if (innerWidth < 760) setWide(true);

addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest(".agent-editor, #metrics, #customise")) return;
  if (target.matches("input, select")) {
    if (e.key === "Escape") {
      panel!.clearSearch();
      target.blur();
    }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  switch (e.key) {
    case "/":
      e.preventDefault();
      setWide(false);
      $("#find").focus();
      break;
    case "f": renderer!.fit(); break;
    case "n": toggleNames(); break;
    case "p": setWide(!document.body.classList.contains("wide")); break;
    case "+": case "=": renderer!.zoomBy(1); break;
    case "-": renderer!.zoomBy(-1); break;
    case "Escape": renderer!.select(null); break;
    default:
      if (arrows[e.key] && !target.closest("#side")) {
        e.preventDefault();
        renderer!.pan(...arrows[e.key]);
      }
  }
});

document.fonts?.ready.then(() => panel?.invalidate());
if (!params.has("tv")) void showAvailableUpdate();
