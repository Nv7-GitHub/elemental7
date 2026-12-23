// Elemental 12 game server entry point.
//   node dist_server/server/index.js [--env path/to/server.env]
import { ENV_FILE_USED, SERVER_ID, ADMIN_TOKEN } from './config';
import { dbClose, dbConnect } from './db';
import { storageLoad } from './storage';
import { startHttp } from './app';
import { SERVER_VERSION } from './version';
import * as log from './log';

async function main() {
  log.info(`Elemental 12 server ${SERVER_VERSION} — server id "${SERVER_ID}"${ENV_FILE_USED ? ` (config: ${ENV_FILE_USED})` : ''}`);
  if (!ADMIN_TOKEN) log.warn('ADMIN_TOKEN is not set; the admin API is disabled for this server.');
  await dbConnect();
  await storageLoad();
  const server = await startHttp();

  let exiting = false;
  const shutdown = async (signal: string) => {
    if (exiting) return;
    exiting = true;
    log.info(`${signal} received, shutting down`);
    server.close();
    try {
      await dbClose();
    } catch (e) {
      log.error('Error closing database', e);
    }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((e) => log.fatal('Failed to start:', e?.stack || e));
