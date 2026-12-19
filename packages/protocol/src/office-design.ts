export const SKIES = ["Clear", "Cloudy", "Rain", "Storm", "Snow", "Fog", "Wind", "Rainbow"] as const;
export type Sky = typeof SKIES[number];
export const MODES = ["Simulated", "Live", ...SKIES] as const;
export const FLOORS = ["Oak", "Birch", "Walnut", "Slate", "Carpet"] as const;
export const WALLS = ["Classic", "Sage", "Coastal", "Rose", "Midnight"] as const;
export const RUGS = ["Team colours", "Forest", "Ocean", "Berry", "Gold"] as const;
export const UPGRADES = [
  { xp: 500, name: "Kitchen herb garden" },
  { xp: 1500, name: "Drinks dispenser" },
  { xp: 3000, name: "Espresso bar" },
  { xp: 5000, name: "Aquarium" },
  { xp: 8000, name: "Snack machine" },
  { xp: 18000, name: "Arcade cabinet" },
] as const;
export interface Design {
  weather: typeof MODES[number];
  floor: typeof FLOORS[number];
  walls: typeof WALLS[number];
  rugs: typeof RUGS[number];
  hidden: number[];
  /** Upgrade index at each counter position, starting by the fridges. */
  order?: number[];
}
export interface Environment {
  design: Design;
  xp: number;
  sky: Sky;
  liveAvailable: boolean;
  liveOffline: boolean;
}
export const standard: Design = { weather: "Simulated", floor: "Oak", walls: "Classic", rugs: "Team colours", hidden: [] };
export function validDesign(d: Design): boolean {
  if (d?.order !== undefined && (!Array.isArray(d.order) || d.order.length !== UPGRADES.length ||
      !UPGRADES.every((_, i) => d.order!.includes(i)))) return false;
  return !!d && MODES.includes(d.weather) && FLOORS.includes(d.floor) && WALLS.includes(d.walls) &&
    RUGS.includes(d.rugs) && Array.isArray(d.hidden) && d.hidden.length <= UPGRADES.length &&
    d.hidden.every(i => Number.isInteger(i) && i >= 0 && i < UPGRADES.length);
}
export function installed(env: Environment, slot: number): number {
  const index = env.design.order?.[slot] ?? slot;
  return env.xp >= UPGRADES[index].xp && !env.design.hidden.includes(index) ? index : -1;
}
export type EditOffice = { t: "editOffice"; design: Design };
