import type { EditAgent, Gender, PersonView } from "@agent-office/protocol";
import { previewLook, randomAppearance, type Appearance } from "@agent-office/protocol/appearance";
import { personSprite } from "./gfx/characters.ts";

const names = {
  female: ["Ada", "Amara", "Bea", "Cleo", "Daisy", "Eve", "Freya", "Grace", "Hana", "Iris", "Jade", "Keira", "Lena", "Maya", "Nora", "Olivia", "Priya", "Rosa", "Sofia", "Tess", "Uma", "Vera", "Willow", "Zara"],
  male: ["Adam", "Ben", "Caleb", "Diego", "Eli", "Finn", "George", "Hugo", "Isaac", "Jasper", "Kai", "Leo", "Malik", "Noah", "Oscar", "Pablo", "Ravi", "Sam", "Theo", "Victor", "Will", "Xavier", "Yusuf", "Zane"],
};

export function randomName(current: string, gender?: Gender): string {
  const pool = gender ? names[gender] : [...names.female, ...names.male];
  const choices = pool.filter(name => name.toLowerCase() !== current.trim().toLowerCase());
  return choices[Math.floor(Math.random() * choices.length)];
}

/** Keep the draft outside the live world so simulation updates never reset the form. */
export function agentEditor(p: PersonView, send: (edit: EditAgent) => boolean, back: () => void) {
  const form = document.createElement("form");
  form.className = "agent-editor";
  form.innerHTML = `
    <h2>Edit agent</h2>
    <div class="preview" aria-label="Appearance preview"></div>
    <button type="button" class="shuffle-look">Randomise appearance</button>
    <label for="agent-name">Name</label>
    <div class="name-input">
      <input id="agent-name" required maxlength="60" autocomplete="off">
      <button type="button" class="shuffle-name" aria-label="Randomise name">Randomise</button>
    </div>
    <fieldset class="gender">
      <legend>Gender</legend>
      <label><input type="radio" name="gender" value="male"> Male</label>
      <label><input type="radio" name="gender" value="female"> Female</label>
    </fieldset>
    <p class="role" hidden>Temporary agent · Changes last until this agent leaves.</p>
    <p class="edit-error" role="alert"></p>
    <div class="links">
      <button type="submit">Save changes</button>
      <button type="button" class="cancel">Cancel</button>
    </div>`;
  const name = form.querySelector<HTMLInputElement>("#agent-name")!;
  name.value = p.name;
  if (p.nameLocked) {
    name.readOnly = true;
    form.querySelector("label")!.textContent = "Name · Managed by Paperclip";
    form.querySelector<HTMLButtonElement>(".shuffle-name")!.hidden = true;
  }
  form.querySelector<HTMLElement>(".role")!.hidden = !p.temporary;
  const error = form.querySelector<HTMLElement>(".edit-error")!;
  const preview = form.querySelector<HTMLElement>(".preview")!;
  let gender = p.gender;
  let appearance: Appearance | undefined;
  for (const radio of form.querySelectorAll<HTMLInputElement>("[name=gender]")) {
    radio.checked = radio.value === gender;
    radio.onchange = () => { gender = radio.value as Gender; };
  }
  const draw = () => {
    const look = appearance ? previewLook(appearance) : p.look;
    const sprite = personSprite(null, look, 0, "stand", 0, false, false);
    preview.replaceChildren(sprite);
  };
  draw();
  form.querySelector<HTMLButtonElement>(".shuffle-look")!.onclick = () => {
    const previous = appearance ? previewLook(appearance) : p.look;
    do {
      appearance = randomAppearance(Math.random, gender);
    } while (JSON.stringify(previewLook(appearance)) === JSON.stringify(previous));
    draw();
  };
  form.querySelector<HTMLButtonElement>(".shuffle-name")!.onclick = () => {
    if (!p.nameLocked) name.value = randomName(name.value, gender);
  };
  form.querySelector<HTMLButtonElement>(".cancel")!.onclick = back;
  form.onkeydown = e => {
    if (e.key === "Escape") { e.stopPropagation(); back(); }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  function finish(problem?: string) {
    clearTimeout(timer);
    timer = undefined;
    if (!problem) return back();
    error.textContent = problem;
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")) control.disabled = false;
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (!name.value.trim()) {
      error.textContent = "Enter a name or randomise one.";
      name.focus();
      return;
    }
    if (!send({ t: "editAgent", id: p.id, name: p.nameLocked ? p.name : name.value.trim(), gender, look: appearance })) {
      return finish("Offline. Reconnect and try again.");
    }
    error.textContent = "Saving…";
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")) control.disabled = true;
    timer = setTimeout(() => finish("Save not confirmed. Check your connection and try again."), 8000);
  };
  return { id: p.id, nameLocked: p.nameLocked, form, finish, get saving() { return timer !== undefined; } };
}
