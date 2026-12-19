import type { Sky } from "@agent-office/protocol";

export function simulated(now: number, timezone: string): Sky {
  const slot = Math.floor(now / 1800);
  const month = Number(new Intl.DateTimeFormat("en", { timeZone: timezone, month: "numeric" }).format(now * 1000));
  const winter = month === 12 || month <= 2;
  const roll = (n: number) => ((Math.imul(n ^ (n >>> 3), 0x9e3779b1) >>> 0) % 100);
  const r = roll(slot);
  if (r < 34) return roll(slot - 1) >= 75 ? "Rainbow" : "Clear";
  if (r < 57) return "Cloudy";
  if (r < 66) return "Wind";
  if (r < 75) return "Fog";
  if (winter && r >= 88) return "Snow";
  return r > 95 ? "Storm" : "Rain";
}

export function location(value = process.env.AGENT_OFFICE_WEATHER): number[] | undefined {
  const parts = value?.split(",");
  if (parts?.length !== 2 || parts.some(s => !s.trim())) return;
  const [lat, lon] = parts.map(Number);
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return [lat, lon];
}

export async function currentSky([lat, lon]: number[]): Promise<Sky> {
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=weather_code,wind_speed_10m`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Weather unavailable");
  const { weather_code: code, wind_speed_10m: wind } = (await response.json()).current;
  if (!Number.isFinite(code)) throw new Error("Missing weather code");
  if (code >= 95) return "Storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Snow";
  if (code >= 51) return "Rain";
  if (code >= 45) return "Fog";
  return wind > 35 ? "Wind" : code >= 2 ? "Cloudy" : "Clear";
}
