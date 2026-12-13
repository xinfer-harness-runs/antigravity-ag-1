import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';
import { createDeck } from '../../src/rules/index.js';

const DATABASE_URL = process.env.DATABASE_URL;

interface WsClient {
  ws: WebSocket;
  messages: any[];
  waitFor: (predicate: (msg: any) => boolean, timeoutMs?: number) => Promise<any>;
  waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}

function connectWs(url: string): Promise<WsClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: any[] = [];
    const waiters: { predicate: (m: any) => boolean; resolve: (m: any) => void; timer: NodeJS.Timeout }[] = [];
    let closedInfo: { code: number; reason: string } | null = null;
    const closeWaiters: { resolve: (info: { code: number; reason: string }) => void; timer: NodeJS.Timeout }[] = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(msg)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(msg);
        }
      }
    });

    ws.on('close', (code, reasonBuf) => {
      closedInfo = { code, reason: reasonBuf.toString() };
      while (closeWaiters.length > 0) {
        const w = closeWaiters.shift()!;
        clearTimeout(w.timer);
        w.resolve(closedInfo);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        messages,
        waitFor(predicate, timeoutMs = 5000) {
          const existing = messages.find(predicate);
          if (existing) return Promise.resolve(existing);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
            waiters.push({ predicate, resolve: res, timer });
          });
        },
        waitForClose(timeoutMs = 5000) {
          if (closedInfo) return Promise.resolve(closedInfo);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('Timed out waiting for WS close')), timeoutMs);
            closeWaiters.push({ resolve: res, timer });
          });
        },
      });
    });

    ws.on('error', reject);
  });
}

describe.skipIf(!DATABASE_URL)('Multi-copy server coordination (R50, R64-R72)', () => {
  const servers: ServerInstance[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  async function startCopy(name: string, extra: Partial<Parameters<typeof createServerInstance>[0]> = {}) {
    const srv = await createServerInstance({
      port: 0,
      copyName: name,
      databaseUrl: DATABASE_URL!,
      testMode: true,
      emailProvider: 'test',
      heartbeatIntervalMs: 300,
      leaseTimeoutMs: 1200,
      ...extra,
    });
    servers.push(srv);
    return { srv, url: `http://127.0.0.1:${srv.port}`, wsUrl: `ws://127.0.0.1:${srv.port}` };
  }

  it('supports GET /test/tables/:id, GET /test/emails across copies, moved(4002), and duplicate seat close(4001) (R50, R70, R71)', async () => {
    const suffix = String(Date.now());
    const a = await startCopy(`mc-a-${suffix}`);
    const b = await startCopy(`mc-b-${suffix}`);

    // Sign up through copy A (sends verification email), read email from copy B (R71)
    const email = `mc_${suffix}@example.com`;
    const suRes = await fetch(`${a.url}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', displayName: 'Alice' }),
    });
    expect(suRes.status).toBe(201);

    const emailsFromB = await fetch(`${b.url}/test/emails?to=${encodeURIComponent(email)}`);
    expect(emailsFromB.status).toBe(200);
    const list = await emailsFromB.json();
    expect(list.length).toBe(1);
    expect(list[0].to).toBe(email);

    // Create a test table through copy A
    const createRes = await fetch(`${a.url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'], deck: createDeck(), firstLeader: 0 }),
    });
    expect(createRes.status).toBe(200);
    const created = await createRes.json();

    // GET /test/tables/:id on BOTH copies names the same owner copy (R71)
    const ownerA = await (await fetch(`${a.url}/test/tables/${created.tableId}`)).json();
    const ownerB = await (await fetch(`${b.url}/test/tables/${created.tableId}`)).json();
    expect(ownerA.copy).toBeTruthy();
    expect(ownerA.copy).toBe(ownerB.copy);

    const owner = ownerA.copy === a.srv.copyName ? a : b;
    const other = owner === a ? b : a;

    // Deal through the NON-owner copy -> forwarded to owner!
    const startRes = await fetch(`${other.url}/test/tables/${created.tableId}/start`, { method: 'POST' });
    expect(startRes.status).toBe(200);

    // Connecting WS to the NON-owner copy sends {"type":"moved","copy":"<owner>"} and closes with 4002
    const wrongClient = await connectWs(`${other.wsUrl}/ws?token=${created.seatTokens[0]}`);
    sockets.push(wrongClient.ws);
    const movedMsg = await wrongClient.waitFor((m) => m.type === 'moved');
    expect(movedMsg).toEqual({ type: 'moved', copy: owner.srv.copyName });
    const closeInfo = await wrongClient.waitForClose();
    expect(closeInfo.code).toBe(4002);

    // Connect to the owner copy -> receives state
    const c1 = await connectWs(`${owner.wsUrl}/ws?token=${created.seatTokens[0]}`);
    sockets.push(c1.ws);
    const s1 = await c1.waitFor((m) => m.type === 'state' && m.phase === 'play');
    expect(s1.seat).toBe(0);

    // Second connection with same seat token closes the older connection with 4001 (R70)
    const c2 = await connectWs(`${owner.wsUrl}/ws?token=${created.seatTokens[0]}`);
    sockets.push(c2.ws);
    const s2 = await c2.waitFor((m) => m.type === 'state' && m.phase === 'play');
    expect(s2.seat).toBe(0);
    const oldClose = await c1.waitForClose();
    expect(oldClose.code).toBe(4001);
  });

  it('places new tables on non-busy copies and returns 503 when all copies are busy (R64, R65)', async () => {
    const suffix = String(Date.now());
    const busy = await startCopy(`mc-busy-${suffix}`, { loadOverride: { cpu: 0.92, memory: 0.2 } });
    const idle = await startCopy(`mc-idle-${suffix}`, { loadOverride: { cpu: 0.15, memory: 0.2 } });

    // Request sent to busy copy places the new table on idle copy!
    const createRes = await fetch(`${busy.url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'], deck: createDeck(), firstLeader: 0 }),
    });
    expect(createRes.status).toBe(200);
    const created = await createRes.json();
    const owner = await (await fetch(`${busy.url}/test/tables/${created.tableId}`)).json();
    expect(owner.copy).toBe(idle.srv.copyName);

    // Make idle copy busy too, wait one heartbeat, then create returns 503 busy (R65)
    idle.srv.resourceMonitor.setOverride({ cpu: 0.2, memory: 0.9 });
    await new Promise((r) => setTimeout(r, 500));

    const busyRes = await fetch(`${busy.url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'] }),
    });
    expect(busyRes.status).toBe(503);
    const body = await busyRes.json();
    expect(body.error).toBe('busy');
    expect(typeof body.message).toBe('string');
  });

  it('hands off tables to another copy when owner stops, with a full turn (R67, R68)', async () => {
    const suffix = String(Date.now());
    const a = await startCopy(`mc-ho-a-${suffix}`, { loadOverride: { cpu: 0.1, memory: 0.1 } });
    const b = await startCopy(`mc-ho-b-${suffix}`, { loadOverride: { cpu: 0.95, memory: 0.1 } });

    // Table is placed on copy A (since B is busy)
    const createRes = await fetch(`${a.url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'], deck: createDeck(), firstLeader: 0, clockSeconds: 30 }),
    });
    const created = await createRes.json();
    await fetch(`${a.url}/test/tables/${created.tableId}/start`, { method: 'POST' });

    // Make copy B non-busy now
    b.srv.resourceMonitor.setOverride({ cpu: 0.1, memory: 0.1 });
    await new Promise((r) => setTimeout(r, 400));

    // Stop copy A (simulating SIGTERM)
    a.srv.markStopping();
    await a.srv.close();

    // Connect seat 0 to copy B -> copy B claims table and gives a full turn!
    const c = await connectWs(`${b.wsUrl}/ws?token=${created.seatTokens[0]}`);
    sockets.push(c.ws);
    const st = await c.waitFor((m) => m.type === 'state' && m.phase === 'play');
    expect(st.tableId).toBe(created.tableId);
    expect(st.hand.length).toBe(27);
    expect(st.turnDeadline).toBeGreaterThan(Date.now() + 20_000);

    const ownerAfter = await (await fetch(`${b.url}/test/tables/${created.tableId}`)).json();
    expect(ownerAfter.copy).toBe(b.srv.copyName);
  });
});
