const REPOSITORY = "Intera-Digital/AgentOffice";
const TAGS_URL = `https://api.github.com/repos/${REPOSITORY}/tags?per_page=100`;
const RELEASE_URL = `https://github.com/${REPOSITORY}/releases`;

type Version = readonly [number, number, number];

/** Release tags are deliberately limited to vX.Y.Z by the release workflow. */
export function parseVersion(value: string): Version | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function newerThan(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  available: boolean;
  url: string;
}

/** Ask GitHub for release tags and select the greatest semantic version. */
export async function fetchUpdate(current: string, fetcher: typeof fetch = fetch): Promise<UpdateInfo> {
  const response = await fetcher(TAGS_URL, {
    headers: { accept: "application/vnd.github+json", "user-agent": `agent-office-client/${current}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const tags = await response.json() as Array<{ name?: unknown }>;
  const latest = tags
    .map((tag) => typeof tag.name === "string" ? tag.name : "")
    .filter((tag) => parseVersion(tag))
    .sort((a, b) => newerThan(a, b) ? -1 : newerThan(b, a) ? 1 : 0)[0];
  if (!latest) throw new Error("GitHub returned no release tags");
  return { current, latest: latest.replace(/^v/, ""), available: newerThan(latest, current), url: `${RELEASE_URL}/tag/${latest}` };
}
