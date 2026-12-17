export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

const stamp = () => new Date().toISOString().slice(11, 19);

export const consoleLogger: Logger = {
  info: (msg) => console.log(`${stamp()}  ${msg}`),
  warn: (msg) => console.warn(`${stamp()}  ⚠ ${msg}`),
  error: (msg) => console.error(`${stamp()}  ✖ ${msg}`),
};
