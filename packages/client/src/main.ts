/**
 * Browser client entry point: connect to the server, keep a World in sync,
 * draw it, and wire up the controls.
 *
 * URL options: ?server=host:port (another server), ?tv (no chrome), ?hour=22 (preview lighting).
 */
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./styles.css";
import { connect, serverUrl } from "./connection.ts";
import { Renderer } from "./renderer.ts";
import { Panel } from "./ui.ts";
import { World } from "./world.ts";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const params = new URLSearchParams(location.search);

let panel: Panel | undefined;
let renderer: Renderer | undefined;

const world = new World({
  layout: (layout, first) => renderer?.setLayout(layout, first),
  celebrate: (p, n) => renderer?.celebrate(p, n),
  changed: () => panel?.invalidate(),
});
renderer = new Renderer(world, $<HTMLCanvasElement>("#office"), {
  onSelect: () => panel?.refresh(),
});
panel = new Panel(world, renderer);
if (params.has("hour")) renderer.hourOverride = Number(params.get("hour"));

connect(serverUrl(), {
  message(m) {
    if (m.t === "init") world.init(m);
    else if (m.t === "patch") world.patch(m);
    else if (m.t === "sources") world.setSources(m.sources);
  },
  online: (up) => panel!.setOnline(up),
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
