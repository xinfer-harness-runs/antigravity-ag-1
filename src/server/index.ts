import { createServerInstance } from './app.js';

const port = process.env.PORT ? Number(process.env.PORT) : 3000;

createServerInstance({ port })
  .then((srv) => {
    console.log(`Guandan server listening on port ${srv.port}`);
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      srv.markStopping();
      const forceTimer = setTimeout(() => process.exit(0), 8000);
      forceTimer.unref();
      void srv.close().then(() => process.exit(0));
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
