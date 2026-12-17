/** Accepts "host:port", "http(s)://host:port[/prefix]" and works out the endpoints. */
export interface ServerEndpoints {
  /** For display: https://office.example.com:4300 */
  base: string;
  ws: string;
  info: string;
  login: string;
  agents: string;
}

export function endpoints(input: string): ServerEndpoints {
  let s = input.trim();
  if (!/^[a-z]+:\/\//i.test(s)) s = `http://${s}`;
  const url = new URL(s.replace(/^ws(s?):/i, "http$1:"));
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`Unsupported server URL: ${input}`);
  if (!url.port && url.protocol === "http:" && !input.includes("://")) url.port = "4300";
  const prefix = url.pathname.replace(/\/+$/, "");
  const base = `${url.protocol}//${url.host}${prefix}`;
  return {
    base,
    ws: `${url.protocol === "https:" ? "wss" : "ws"}://${url.host}${prefix}/ws`,
    info: `${base}/api/v1/info`,
    login: `${base}/api/v1/login`,
    agents: `${base}/api/v1/agents`,
  };
}
