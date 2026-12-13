import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/postgres';

function connectSeat(baseUrl: string, token: string): Promise<{
  ws: WebSocket;
  waitForState: (pred: (s: any) => boolean, timeoutMs?: number) => Promise<any>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(baseUrl.replace(/^http/, 'ws') + `/ws?token=${encodeURIComponent(token)}`);
    const queue: any[] = [];
    const waiters: ((msg: any) => void)[] = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length > 0) waiters.shift()!(msg);
      else queue.push(msg);
    });
    const nextMsg = (timeoutMs = 5000) =>
      new Promise<any>((res, rej) => {
        if (queue.length > 0) return res(queue.shift());
        const timer = setTimeout(() => rej(new Error('WS timeout')), timeoutMs);
        waiters.push((m) => {
          clearTimeout(timer);
          res(m);
        });
      });
    const waitForState = async (pred: (s: any) => boolean, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const msg = await nextMsg(Math.max(100, deadline - Date.now()));
        if (msg.type === 'state' && pred(msg)) return msg;
      }
      throw new Error('Timed out waiting for state');
    };
    ws.on('open', () => resolve({ ws, waitForState }));
    ws.on('error', reject);
  });
}

describe('AI players, server restart recovery, and WS pings (Postgres)', () => {
  const servers: ServerInstance[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.close();
    for (const srv of servers.splice(0)) await srv.close();
  });

  it('plays hands with fake and fake-illegal AI players without stalling (R41, R42)', async () => {
    const srv = await createServerInstance({ port: 0, testMode: true, databaseUrl: DATABASE_URL });
    servers.push(srv);
    const url = `http://127.0.0.1:${srv.port}`;

    for (const aiModel of ['fake', 'fake-illegal']) {
      const res = await fetch(`${url}/test/tables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seats: ['open', 'model', 'model', 'model'],
          firstLeader: 1,
          botDelayMs: 10,
          clockSeconds: 30,
          aiModel,
        }),
      });
      const { tableId, seatTokens } = await res.json();
      const conn = await connectSeat(url, seatTokens[0]);
      sockets.push(conn.ws);

      await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });

      while (true) {
        const st = await conn.waitForState((s) => s.phase === 'handOver' || s.phase === 'matchOver' || s.turn === 0);
        if (st.phase === 'handOver' || st.phase === 'matchOver') {
          expect(st.finished).toHaveLength(4);
          break;
        }
        if (st.trick.top === null) {
          conn.ws.send(JSON.stringify({ type: 'play', cards: [st.hand[st.hand.length - 1]] }));
        } else {
          conn.ws.send(JSON.stringify({ type: 'pass' }));
        }
      }
    }
  });

  it('recovers tables, hands, levels, and turn clock after a server restart in the middle of a hand (R46)', async () => {
    const srv1 = await createServerInstance({ port: 0, testMode: true, databaseUrl: DATABASE_URL });
    const url1 = `http://127.0.0.1:${srv1.port}`;

    const createRes = await fetch(`${url1}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: ['open', 'open', 'open', 'open'],
        firstLeader: 0,
        clockSeconds: 30,
      }),
    });
    const { tableId, seatTokens } = await createRes.json();
    await fetch(`${url1}/test/tables/${tableId}/start`, { method: 'POST' });

    const c0 = await connectSeat(url1, seatTokens[0]);
    const st0 = await c0.waitForState((s) => s.phase === 'play' && s.turn === 0);
    const playedCard = st0.hand[st0.hand.length - 1];
    c0.ws.send(JSON.stringify({ type: 'play', cards: [playedCard] }));
    const afterPlay = await c0.waitForState((s) => s.turn === 1);
    const handBeforeRestart = afterPlay.hand;
    c0.ws.close();

    // Stopping server answers 503 at /health (R46)
    srv1.markStopping();
    const healthStopping = await fetch(`${url1}/health`);
    expect(healthStopping.status).toBe(503);

    // Stop server 1
    await srv1.close();

    // Start server 2 on the same Postgres database
    const srv2 = await createServerInstance({ port: 0, testMode: true, databaseUrl: DATABASE_URL });
    servers.push(srv2);
    const url2 = `http://127.0.0.1:${srv2.port}`;

    // Reconnect seat 0 and seat 1 with the exact same seat tokens
    const c0After = await connectSeat(url2, seatTokens[0]);
    const c1After = await connectSeat(url2, seatTokens[1]);
    sockets.push(c0After.ws, c1After.ws);

    const recovered0 = await c0After.waitForState((s) => s.phase === 'play');
    expect(recovered0.tableId).toBe(tableId);
    expect(recovered0.turn).toBe(1);
    expect(recovered0.hand).toEqual(handBeforeRestart);
    expect(recovered0.trick.top).toEqual({ seat: 0, cards: [playedCard] });
    // Full turn clock granted on restart
    expect(recovered0.turnDeadline).toBeGreaterThan(Date.now() + 20_000);

    // Seat 1 can continue playing
    c1After.ws.send(JSON.stringify({ type: 'pass' }));
    const nextState = await c0After.waitForState((s) => s.turn === 2);
    expect(nextState.lastPlays[1]).toBe('pass');
  });

  it('pings seat connections and closes ones that stop answering pongs (R48)', async () => {
    const srv = await createServerInstance({
      port: 0,
      testMode: true,
      databaseUrl: DATABASE_URL,
      pingIntervalMs: 100,
      pongTimeoutMs: 300,
    });
    servers.push(srv);
    const url = `http://127.0.0.1:${srv.port}`;

    const res = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'] }),
    });
    const { seatTokens } = await res.json();

    // Connect with autoPong disabled so the client never answers pings
    const deadWs = new WebSocket(url.replace(/^http/, 'ws') + `/ws?token=${seatTokens[0]}`, {
      autoPong: false,
    });
    sockets.push(deadWs);

    let gotPing = false;
    deadWs.on('ping', () => {
      gotPing = true;
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Dead WS was not closed')), 2000);
      deadWs.on('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    expect(gotPing).toBe(true);
  });
});
