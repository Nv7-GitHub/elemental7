// Minimal levelled logger (no dependencies).
const colors = { debug: 32, info: 34, db: 35, warn: 33, error: 31 } as const;
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

function write(level: keyof typeof colors, args: any[]) {
  const label = level.toUpperCase().padEnd(5);
  const prefix = useColor ? `\x1b[${colors[level]}m${label}\x1b[0m` : label;
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`${new Date().toISOString()} ${prefix}`, ...args);
}

export const debug = (...a: any[]) => process.env.DEBUG && write('debug', a);
export const info = (...a: any[]) => write('info', a);
export const db = (...a: any[]) => write('db', a);
export const warn = (...a: any[]) => write('warn', a);
export const error = (...a: any[]) => write('error', a);
export function fatal(...a: any[]): never {
  write('error', a);
  process.exit(1);
}
