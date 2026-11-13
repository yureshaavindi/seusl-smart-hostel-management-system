import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../.env') });

const [{ createApp }, { connectDatabase, disconnectDatabase }] = await Promise.all([
  import('./app.js'),
  import('./config/database.js')
]);

const port = Number(process.env.PORT) || 4000;
const app = createApp();
const server = app.listen(port, () => {
  console.info(`[api] SEUSL Smart Hostel API listening on port ${port}.`);
});

void connectDatabase();

async function shutdown(signal) {
  console.info(`[api] ${signal} received; shutting down.`);
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
