/**
 * The password box. The password goes to the local client app, which checks
 * it with the office server and keeps it in memory; the page never stores it.
 */
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export function askPassword(reason: string, done: () => void): void {
  const dialog = $<HTMLDialogElement>("#login");
  const form = $<HTMLFormElement>("#login form");
  const input = $<HTMLInputElement>("#password");
  const message = $("#login-message");
  const button = $<HTMLButtonElement>("#login button");
  message.textContent = reason;
  if (!dialog.open) dialog.showModal();
  input.value = "";
  input.focus();

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!input.value) return;
    button.disabled = true;
    message.textContent = "Checking…";
    try {
      const res = await fetch("/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: input.value }),
      });
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (body.ok) {
        dialog.close();
        done();
        return;
      }
      message.textContent = body.error ?? "That didn’t work";
      input.select();
    } catch {
      message.textContent = "The Agent Office client app isn’t running";
    } finally {
      button.disabled = false;
    }
  };
  // The office isn't usable without logging in, so Esc doesn't dismiss it.
  dialog.oncancel = (e) => e.preventDefault();
}
