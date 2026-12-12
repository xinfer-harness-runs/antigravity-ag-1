import { describe, it, expect, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import WebSocket from 'ws';
import { createDeck } from '../../src/rules/index.js';

const DATABASE_URL = process.env.DATABASE_URL;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

interface ClusterHandle {
  proc: ChildProcess;
  proxyUrl: string;
  proxyWsUrl: string;
  copies: { name: string; pid: number; port: number }[];
  stop: () => Promise<void>;
}

async function startCluster(extraEnv: Record<string, string> = {}): Promise<ClusterHandle> {
  const port = await getFreePort();
  const proc = spawn('pnpm', ['start:cluster'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: DATABASE_URL!,
      TEST_MODE: '1',
      EMAIL_PROVIDER: 'test',
      AI_MODEL: 'fake',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const copies: { name: string; pid: number; port: number }[] = [];
  let output = '';

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for cluster ready. Output:\n${output}`));
    }, 20_000);

    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      for (const line of text.split('\n')) {
        const m = line.match(/GUANDAN_CLUSTER_COPY\s+(\S+)\s+pid=(\d+)\s+port=(\d+)/);
        if (m) {
          copies.push({ name: m[1], pid: Number(m[2]), port: Number(m[3]) });
        }
        if (line.includes('GUANDAN_CLUSTER_READY')) {
          clearTimeout(timer);
          resolve();
        }
      }
    };

    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Cluster exited early with code ${code}. Output:\n${output}`));
    });
  });

  return {
    proc,
    proxyUrl: `http://127.0.0.1:${port}`,
    proxyWsUrl: `ws://127.0.0.1:${port}`,
    copies,
    async stop() {
      const killGroup = (sig: NodeJS.Signals) => {
        if (proc.pid) {
          try {
            process.kill(-proc.pid, sig);
          } catch {
            // ignore
          }
        }
        for (const cp of copies) {
          try {
            process.kill(cp.pid, sig);
          } catch {
            // ignore
          }
        }
      };

      killGroup('SIGTERM');
      if (proc.exitCode === null) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            killGroup('SIGKILL');
            resolve();
          }, 5000);
          proc.once('exit', () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      // Wait until all spawned copy processes have actually exited
      const waitDeadline = Date.now() + 5000;
      while (Date.now() < waitDeadline) {
        const anyAlive = copies.some((cp) => {
          try {
            process.kill(cp.pid, 0);
            return true;
          } catch {
            return false;
          }
        });
        if (!anyAlive) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      killGroup('SIGKILL');
    },
  };
}

interface SmartWsClient {
  messages: any[];
  send: (obj: unknown) => void;
  waitFor: (predicate: (m: any) => boolean, timeoutMs?: number) => Promise<any>;
  close: () => void;
}

/**
 * Connects through the proxy, following moved (4002) with &copy=<name> and reconnecting on drop.
 */
function connectSmartWs(proxyWsBase: string, token: string): SmartWsClient {
  const messages: any[] = [];
  const waiters: { predicate: (m: any) => boolean; resolve: (m: any) => void; timer: NodeJS.Timeout }[] = [];
  let ws: WebSocket | null = null;
  let closed = false;
  let targetCopy: string | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;

  const connect = () => {
    if (closed) return;
    const copyParam = targetCopy ? `&copy=${encodeURIComponent(targetCopy)}` : '';
    const sock = new WebSocket(`${proxyWsBase}/ws?token=${encodeURIComponent(token)}${copyParam}`);
    ws = sock;
    let movedTo: string | null = null;

    sock.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'moved' && typeof msg.copy === 'string') {
        movedTo = msg.copy;
        return;
      }
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(msg)) {
          const w = waiters.splice(i, 1)[0];
          clearTimeout(w.timer);
          w.resolve(msg);
        }
      }
    });

    sock.on('close', (code) => {
      if (closed) return;
      if (code === 4001 || code === 4000) return;
      if (code === 4002 && movedTo) {
        targetCopy = movedTo;
        reconnectTimer = setTimeout(connect, 30);
        return;
      }
      targetCopy = null;
      reconnectTimer = setTimeout(connect, 250);
    });

    sock.on('error', () => {
      // close handler will reconnect
    });
  };

  connect();

  return {
    messages,
    send(obj) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(obj));
      }
    },
    waitFor(predicate, timeoutMs = 15_000) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for smart WS message')), timeoutMs);
        waiters.push({ predicate, resolve, timer });
      });
    },
    close() {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    },
  };
}

describe.skipIf(!DATABASE_URL)('Cluster with pnpm start:cluster (two copies + proxy)', () => {
  const clusters: ClusterHandle[] = [];
  const clients: SmartWsClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    for (const cl of clusters.splice(0)) await cl.stop();
  });

  it('plays a table across copies through the proxy, places new tables on non-busy copy, and survives stopping a copy mid-hand', async () => {
    const cluster = await startCluster();
    clusters.push(cluster);
    expect(cluster.copies.length).toBe(2);

    // Health check through proxy returns R63 shape
    const healthRes = await fetch(`${cluster.proxyUrl}/health`);
    expect(healthRes.status).toBe(200);
    const health = await healthRes.json();
    expect(health).toMatchObject({
      ok: true,
      copy: expect.any(String),
      cpu: expect.any(Number),
      memory: expect.any(Number),
      tables: expect.any(Number),
    });

    // 1. Players signed in on different copies play at one table through the proxy (R50, R66)
    const suffix = String(Date.now());
    const copy0Url = `http://127.0.0.1:${cluster.copies[0].port}`;
    const copy1Url = `http://127.0.0.1:${cluster.copies[1].port}`;

    const signupAndSignin = async (baseUrl: string, email: string, name: string) => {
      const su = await fetch(`${baseUrl}/api/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', displayName: name }),
      });
      expect(su.status).toBe(201);
      // Confirm using code fetched from the OTHER copy (R71)
      const otherUrl = baseUrl === copy0Url ? copy1Url : copy0Url;
      const emails = await (await fetch(`${otherUrl}/test/emails?to=${encodeURIComponent(email)}`)).json();
      const code = emails[emails.length - 1].text.match(/\b(\d{6})\b/)[1];
      const cf = await fetch(`${otherUrl}/api/signup/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      expect(cf.status).toBe(200);
      const si = await fetch(`${baseUrl}/api/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123' }),
      });
      expect(si.status).toBe(200);
      return si.json() as Promise<{ token: string; userId: string }>;
    };

    const u1 = await signupAndSignin(copy0Url, `p1_${suffix}@example.com`, 'Player1');
    const u2 = await signupAndSignin(copy1Url, `p2_${suffix}@example.com`, 'Player2');

    // Create a test table with u1 in seat 0 and u2 in seat 1, bots in 2 & 3
    const createRes = await fetch(`${cluster.proxyUrl}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: [{ userId: u1.userId }, { userId: u2.userId }, 'bot', 'bot'],
        deck: createDeck(),
        firstLeader: 0,
        clockSeconds: 30,
      }),
    });
    expect(createRes.status).toBe(200);
    const created = await createRes.json();
    await fetch(`${cluster.proxyUrl}/test/tables/${created.tableId}/start`, { method: 'POST' });

    const c0 = connectSmartWs(cluster.proxyWsUrl, created.seatTokens[0]);
    const c1 = connectSmartWs(cluster.proxyWsUrl, created.seatTokens[1]);
    clients.push(c0, c1);

    const s0 = await c0.waitFor((m) => m.type === 'state' && m.phase === 'play');
    const s1 = await c1.waitFor((m) => m.type === 'state' && m.phase === 'play');
    expect(s0.hand.length).toBe(27);
    expect(s1.hand.length).toBe(27);

    // Seat 0 plays its first card; Seat 1 must receive the updated state within 1 second (R50)
    const t0 = Date.now();
    c0.send({ type: 'play', cards: [s0.hand[0]] });
    const s1After = await c1.waitFor((m) => m.type === 'state' && m.turn === 1, 2000);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(s1After.cardsLeft[0]).toBe(26);

    // 2. Placement on non-busy copy (R64)
    // Mark copy0 busy, create a table via copy0 -> must be placed on copy1!
    await fetch(`${copy0Url}/test/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpu: 0.95, memory: 0.1 }),
    });
    // Wait for heartbeat to propagate
    await new Promise((r) => setTimeout(r, 2500));

    const placedRes = await fetch(`${copy0Url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'], deck: createDeck(), firstLeader: 0 }),
    });
    expect(placedRes.status).toBe(200);
    const placed = await placedRes.json();
    const placedOwner = await (await fetch(`${cluster.proxyUrl}/test/tables/${placed.tableId}`)).json();
    expect(placedOwner.copy).toBe(cluster.copies[1].name);

    // Clear copy0 busy override
    await fetch(`${copy0Url}/test/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpu: 0.1, memory: 0.1 }),
    });
    await new Promise((r) => setTimeout(r, 2500));

    // 3. Stop the copy owning our first table in the middle of the hand -> table goes on through the other copy within 15s (R67)
    const beforeOwner = await (await fetch(`${cluster.proxyUrl}/test/tables/${created.tableId}`)).json();
    const ownerCopy = cluster.copies.find((cp) => cp.name === beforeOwner.copy)!;
    const survivorCopy = cluster.copies.find((cp) => cp.name !== beforeOwner.copy)!;

    const killStart = Date.now();
    const c1CountBeforeKill = c1.messages.length;
    process.kill(ownerCopy.pid, 'SIGTERM');

    // Wait for c1 to reconnect through the proxy to survivorCopy and receive fresh state with a full turn
    const stateOnSurvivor = await c1.waitFor(
      (m) => c1.messages.indexOf(m) >= c1CountBeforeKill && m.type === 'state' && m.turn === 1 && m.turnDeadline >= killStart + 25_000,
      12_000,
    );
    expect(stateOnSurvivor.cardsLeft[0]).toBe(26);

    const afterOwner = await (await fetch(`${cluster.proxyUrl}/test/tables/${created.tableId}`)).json();
    expect(afterOwner.copy).toBe(survivorCopy.name);

    c1.send({ type: 'pass' });

    const progressed = await c0.waitFor((m) => m.type === 'state' && m.lastPlays[1] === 'pass', 10_000);
    expect(Date.now() - killStart).toBeLessThan(15_000);
    expect(progressed.lastPlays[1]).toBe('pass');
  }, 45_000);
});
