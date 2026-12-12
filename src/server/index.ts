import { createServerInstance } from './app.js';

const port = process.env.PORT ? Number(process.env.PORT) : 3000;

createServerInstance({ port })
  .then((srv) => {
    console.log(`Guandan server listening on port ${srv.port}`);
    const shutdown = () => {
      void srv.close().then(() => process.exit(0));
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
