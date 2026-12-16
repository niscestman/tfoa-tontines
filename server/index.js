import { createApp } from './app.js';
import { config } from './config.js';
import { initDb } from './db.js';

async function main() {
  await initDb();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.info(`[T.FOA] Serveur prêt sur ${config.appUrl}`);
    console.info(`[T.FOA] Mode paiement : ${config.paymentMode}`);
  });

  const shutdown = (signal) => {
    console.info(`[T.FOA] Arrêt (${signal})...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[T.FOA] Démarrage impossible', error);
  process.exit(1);
});
