/**
 * WebSocket to the local client app, which relays the office server's stream.
 * Reconnects with backoff, and passes on why it dropped.
 */
import { CLOSE_CODES, type EditOffice, type DeletePod, type EditAgent, type ServerMessage } from "@agent-office/protocol";

export interface ConnectionHandlers {
  message: (m: ServerMessage) => void;
  /** up = connected; otherwise reason says why not, if known. */
  online: (up: boolean, reason?: string) => void;
  /** The server wants a (different) password. Reconnecting waits for retry(). */
  refused: (reason: string) => void;
}

export interface Connection {
  send: (message: DeletePod | EditAgent | EditOffice) => boolean;
  /** Try again now, e.g. after logging in. */
  retry: () => void;
  close: () => void;
}

export function connect(url: string, handlers: ConnectionHandlers): Connection {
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
    ws.onclose = (e) => {
      if (e.code === CLOSE_CODES.refused) return handlers.refused(e.reason);
      // 4000+ codes come from the relay with a reason; anything else means the client app itself is gone.
      handlers.online(false, e.code >= 4000 ? e.reason : "The Agent Office client app isn’t running");
      if (closed) return;
      timer = setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return {
    send(message) {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(message));
      return true;
    },
    retry() {
      clearTimeout(timer);
      delay = 500;
      if (!ws || ws.readyState === WebSocket.CLOSED) open();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}

/** The relay always lives on the page's own origin. */
export const relayUrl = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
