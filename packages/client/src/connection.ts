/** WebSocket link to the server, reconnecting with backoff. */
import type { ServerMessage } from "@agent-office/protocol";

export interface ConnectionHandlers {
  message: (m: ServerMessage) => void;
  online: (up: boolean) => void;
}

export function connect(url: string, handlers: ConnectionHandlers): () => void {
  let ws: WebSocket | null = null;
  let delay = 500;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    ws = new WebSocket(url);
    ws.onopen = () => {
      delay = 500;
      handlers.online(true);
    };
    ws.onmessage = (e) => {
      try {
        handlers.message(JSON.parse(e.data as string) as ServerMessage);
      } catch (err) {
        console.error("Bad message from server", err);
      }
    };
    ws.onclose = () => {
      handlers.online(false);
      if (closed) return;
      timer = setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    ws?.close();
  };
}

/** ws(s)://host/ws for the page's own server, or ?server=host:port to point elsewhere. */
export function serverUrl(): string {
  const param = new URLSearchParams(location.search).get("server");
  if (param) return /^wss?:\/\//.test(param) ? param : `ws://${param.replace(/^https?:\/\//, "").replace(/\/$/, "")}/ws`;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}
