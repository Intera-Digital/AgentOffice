import { FLOORS, MODES, RUGS, UPGRADES, WALLS, standard, type Design } from "@agent-office/protocol";
import type { Connection } from "./connection.ts";
import type { World } from "./world.ts";

export function officePanel(world: World, send: Connection["send"]) {
  const open = document.querySelector<HTMLButtonElement>("#design")!;
  const dialog = document.createElement("dialog");
  dialog.id = "customise";
  dialog.setAttribute("aria-labelledby", "design-heading");
  document.body.append(dialog);
  const number = (n: number) => n.toLocaleString("en-GB");
  function refresh() {
    const env = world.environment;
    open.hidden = !env;
    if (!env) return;
    const level = 1 + UPGRADES.filter(u => env.xp >= u.xp).length;
    open.textContent = `Office · Lv ${level} · ${env.sky}`;
    if (!dialog.open) return;
    const next = UPGRADES[level - 1];
    dialog.querySelector("h2")!.textContent = `Office level ${level} · ${number(env.xp)} XP`;
    const bar = dialog.querySelector("progress")!;
    const start = UPGRADES[level - 2]?.xp ?? 0;
    bar.max = next ? next.xp - start : 1;
    bar.value = next ? env.xp - start : 1;
    dialog.querySelector(".next")!.textContent = next ? `${number(next.xp - env.xp)} XP until ${next.name.toLowerCase()}` : "All upgrades unlocked";
    dialog.querySelector(".sky")!.textContent = env.liveOffline ? "Live weather unavailable. Showing simulated weather." : `Outside · ${env.sky}`;
    dialog.querySelectorAll<HTMLInputElement>("input").forEach((box,i) => {
      box.disabled = env.xp < UPGRADES[i].xp;
      box.closest("div")!.querySelector("select")!.disabled = box.disabled;
    });
  }
  open.onclick = () => {
    const env = world.environment;
    if (!env) return;
    const draft = structuredClone(env.design);
    const order = draft.order ?? UPGRADES.map((_,i) => i);
    if (!env.liveAvailable && draft.weather === "Live") draft.weather = "Simulated";
    dialog.innerHTML = `<form>
      <h2 id="design-heading"></h2><progress aria-label="Office level progress"></progress><p class="next"></p>
      <h3>Customise office</h3><div class="styles"></div>
      <p class="sky"></p><small></small>
      <h3>Kitchen upgrades</h3><small>Choose a position from 1 by the fridges to 6 by the door. Items swap places.</small><div class="perks"></div>
      <p role="status">Changes apply to everyone in the office.</p>
      <footer><button type="button">Reset</button><button type="button">Cancel</button><button>Save changes</button></footer>
    </form>`;
    const form = dialog.querySelector("form")!;
    const select = <K extends Exclude<keyof Design, "hidden" | "order">>(key: K, name: string, values: readonly Design[K][]) => {
      const label = document.createElement("label");
      label.textContent = name;
      const menu = document.createElement("select");
      values.forEach(v => {
        const option = new Option(v,v);
        option.disabled = v === "Live" && !env.liveAvailable;
        menu.add(option);
      });
      menu.value = draft[key];
      menu.onchange = () => draft[key] = values[menu.selectedIndex];
      label.append(menu);
      form.querySelector(".styles")!.append(label);
    };
    select("floor","Floor",FLOORS);
    select("walls","Walls",WALLS);
    select("rugs","Pod rugs",RUGS);
    select("weather","Weather",MODES);
    form.querySelector("small")!.innerHTML = env.liveAvailable
      ? 'Live data from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>'
      : 'For live weather, set AGENT_OFFICE_WEATHER to latitude,longitude on the server.';
    UPGRADES.forEach((u,i) => {
      const row = document.createElement("div");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = !draft.hidden.includes(i);
      const cost = document.createElement("span");
      cost.textContent = number(u.xp) + " XP";
      const slot = document.createElement("select");
      slot.setAttribute("aria-label", u.name + " position");
      UPGRADES.forEach((_,j) => slot.add(new Option(String(j+1))));
      slot.selectedIndex = order.indexOf(i);
      slot.onchange = () => {
        const from = order.indexOf(i);
        const to = slot.selectedIndex;
        const other = order[to];
        order[from] = other;
        order[to] = i;
        form.querySelectorAll<HTMLSelectElement>(".perks select")[other].selectedIndex = from;
      };
      const toggle = document.createElement("label");
      toggle.append(box, u.name);
      row.append(toggle, cost, slot);
      form.querySelector(".perks")!.append(row);
    });
    const [reset, cancel] = form.querySelectorAll("button");
    reset.onclick = () => {
      Object.assign(draft, standard);
      form.querySelectorAll<HTMLSelectElement>(".styles select").forEach(menu => menu.selectedIndex = 0);
      form.querySelectorAll<HTMLSelectElement>(".perks select").forEach((menu,i) => menu.selectedIndex = order[i] = i);
      form.querySelectorAll("input").forEach(box => box.checked = true);
    };
    cancel.onclick = () => dialog.close();
    form.onsubmit = e => {
      e.preventDefault();
      draft.order = order;
      draft.hidden = [...form.querySelectorAll("input")].flatMap((b,i) => b.checked ? [] : [i]);
      if (send({ t: "editOffice", design: draft })) dialog.close();
      else form.querySelector('[role="status"]')!.textContent = "Offline. Reconnect and try again.";
    };
    dialog.showModal();
    refresh();
  };
  return refresh;
}
