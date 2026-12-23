import { readFileSync } from 'fs';
import { join } from 'path';

function readVersion() {
  for (const p of [join(__dirname, '../../package.json'), join(process.cwd(), 'package.json')]) {
    try {
      return JSON.parse(readFileSync(p, 'utf8')).version as string;
    } catch {
      // try next
    }
  }
  return 'unknown';
}

export const SERVER_VERSION = readVersion();
