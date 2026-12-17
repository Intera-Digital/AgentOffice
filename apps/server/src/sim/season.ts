/** Which seasonal decorations are up, from the date in the office's time zone. */
import type { Season } from "@agent-office/protocol";

export function seasonFor(date: Date, timezone: string): Season | null {
  let month: number;
  let day: number;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "numeric", day: "numeric" }).formatToParts(date);
    month = Number(parts.find((p) => p.type === "month")!.value);
    day = Number(parts.find((p) => p.type === "day")!.value);
  } catch {
    month = date.getMonth() + 1;
    day = date.getDate();
  }
  if (month === 12) return "christmas";
  if (month === 10 && day >= 20) return "halloween";
  if (month === 2 && day >= 7 && day <= 14) return "valentine";
  return null;
}
