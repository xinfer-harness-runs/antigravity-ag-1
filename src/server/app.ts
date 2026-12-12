import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer } from 'ws';
import { isValidCardCode, RANKS, type CardCode, type Rank, type Seat, type Team } from '../rules/index.js';
import { MemoryTableStore, type TableStore } from './store.js';
import { TableManager } from './tableManager.js';

export interface ServerOptions {
  port?: number;
  testMode?: boolean;
  buildLabel?: string;
  store?: TableStore;
  clientDistDir?: string;
}

export interface ServerInstance {
  port: number;
  server: http.Server;
  manager: TableManager;
  close: () => Promise<void>;
}

export async function createServerInstance(options: ServerOptions = {}): Promise<ServerInstance> {
  const testMode = options.testMode ?? process.env.TEST_MODE === '1';
  const buildLabel = options.buildLabel ?? process.env.BUILD_LABEL ?? '';
  const store = options.store ?? new MemoryTableStore();
  const manager = new TableManager(store);

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/config', (_req, res) => {
    res.status(200).json({ buildLabel });
  });

  // Group 1 quick-start: human in seat 0, 3 built-in bots in seats 1..3
  app.post('/api/quick-start', async (req, res) => {
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const displayName = rawName || 'Player';
    const table = await manager.createTable({
      seats: ['open', 'bot', 'bot', 'bot'],
      displayNames: [displayName, 'Bot 2', 'Bot 3', 'Bot 4'],
      clockSeconds: 30,
      botDelayMs: 600,
      isTest: false,
    });
    await manager.startNextHand(table.tableId);
    res.status(201).json({
      tableId: table.tableId,
      matchId: table.matchId,
      seat: 0,
      seatToken: table.seats[0].token,
    });
  });

  // Test setup interface (section 4.3): only enabled when TEST_MODE=1
  app.use('/test', (req, res, next) => {
    if (!testMode) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    next();
  });

  app.post('/test/tables', async (req, res) => {
    const body = req.body ?? {};
    if (!Array.isArray(body.seats) || body.seats.length !== 4) {
      res.status(400).json({ error: 'seats must be an array of 4 entries' });
      return;
    }

    let levels: [Rank, Rank] | undefined;
    if (Array.isArray(body.levels) && body.levels.length === 2) {
      if (RANKS.includes(body.levels[0]) && RANKS.includes(body.levels[1])) {
        levels = [body.levels[0], body.levels[1]];
      }
    }

    let deck: CardCode[] | undefined;
    if (Array.isArray(body.deck)) {
      if (body.deck.length !== 108 || !body.deck.every((c: unknown) => typeof c === 'string' && isValidCardCode(c))) {
        res.status(400).json({ error: 'deck must contain 108 valid card codes' });
        return;
      }
      deck = body.deck as CardCode[];
    }

    const levelTeam: Team | undefined = body.levelTeam === 0 || body.levelTeam === 1 ? body.levelTeam : undefined;
    const firstLeader: Seat | undefined =
      typeof body.firstLeader === 'number' && body.firstLeader >= 0 && body.firstLeader <= 3
        ? (body.firstLeader as Seat)
        : undefined;

    const table = await manager.createTable({
      seats: body.seats,
      levels,
      levelTeam,
      deck,
      firstLeader,
      clockSeconds: typeof body.clockSeconds === 'number' ? body.clockSeconds : 30,
      botDelayMs: typeof body.botDelayMs === 'number' ? body.botDelayMs : 800,
      isTest: true,
    });

    res.status(200).json({
      tableId: table.tableId,
      matchId: table.matchId,
      seatTokens: table.seats.map((s) => s.token),
    });
  });

  app.post('/test/tables/:id/deck', async (req, res) => {
    const deck = req.body?.deck;
    if (!Array.isArray(deck) || deck.length !== 108 || !deck.every((c: unknown) => typeof c === 'string' && isValidCardCode(c))) {
      res.status(400).json({ error: 'deck must contain 108 valid card codes' });
      return;
    }
    const ok = await manager.setNextDeck(req.params.id, deck as CardCode[]);
    if (!ok) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    res.status(200).json({ ok: true });
  });

  app.post('/test/tables/:id/start', async (req, res) => {
    const ok = await manager.startNextHand(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Table not found or match over' });
      return;
    }
    res.status(200).json({ ok: true });
  });

  // Serve built React client if present
  const clientDir = options.clientDistDir ?? path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/test/') || req.path === '/health') {
        next();
        return;
      }
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token');
    if (!token) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.close(4000, 'Missing token');
      });
      return;
    }

    void manager.getTableByToken(token).then((found) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        if (!found) {
          ws.close(4000, 'Unknown token');
          return;
        }
        const { table, seat } = found;
        manager.registerConnection(table, seat, ws);

        ws.on('message', (data) => {
          manager.handleRawMessage(table, seat, data.toString(), ws);
        });
        ws.on('close', () => {
          manager.unregisterConnection(table.tableId, seat, ws);
        });
      });
    });
  });

  const requestedPort = options.port ?? (process.env.PORT ? Number(process.env.PORT) : 3000);
  await new Promise<void>((resolve) => {
    server.listen(requestedPort, '0.0.0.0', () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

  const close = () =>
    new Promise<void>((resolve) => {
      manager.closeAll();
      wss.close();
      server.close(() => resolve());
    });

  return { port: actualPort, server, manager, close };
}
