import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';
import { createProxyServer, type ProxyInstance } from '../../src/server/proxy.js';
import { createDeck } from '../../src/rules/index.js';

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)('Reverse proxy HTTP and WebSocket routing (R50, R51, R74)', () => {
  const servers: ServerInstance[] = [];
  const proxies: ProxyInstance[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    for (const p of proxies.splice(0)) await p.close();
    for (const s of servers.splice(0)) await s.close();
  });

  it('routes HTTP and WebSocket ?copy= traffic, fails over on 503/down upstream, and returns 503 when none healthy', async () => {
    const suffix = String(Date.now());
    const s1 = await createServerInstance({
      port: 0,
      copyName: `px-1-${suffix}`,
      databaseUrl: DATABASE_URL!,
      testMode: true,
      heartbeatIntervalMs: 300,
      leaseTimeoutMs: 1200,
    });
    const s2 = await createServerInstance({
      port: 0,
      copyName: `px-2-${suffix}`,
      databaseUrl: DATABASE_URL!,
      testMode: true,
      heartbeatIntervalMs: 300,
      leaseTimeoutMs: 1200,
    });
    servers.push(s1, s2);

    const proxy = await createProxyServer({
      port: 0,
      upstreams: [`http://127.0.0.1:${s1.port}`, `http://127.0.0.1:${s2.port}`],
      refreshIntervalMs: 400,
    });
    proxies.push(proxy);

    const proxyHttp = `http://127.0.0.1:${proxy.port}`;
    const proxyWs = `ws://127.0.0.1:${proxy.port}`;

    // Health check with ?copy= pins to the requested copy
    const h1 = await (await fetch(`${proxyHttp}/health?copy=${s1.copyName}`)).json();
    expect(h1.copy).toBe(s1.copyName);
    const h2 = await (await fetch(`${proxyHttp}/health?copy=${s2.copyName}`)).json();
    expect(h2.copy).toBe(s2.copyName);

    // Create and start a table via proxy
    const created = await (
      await fetch(`${proxyHttp}/test/tables`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'], deck: createDeck(), firstLeader: 0 }),
      })
    ).json();
    await fetch(`${proxyHttp}/test/tables/${created.tableId}/start`, { method: 'POST' });
    const owner = await (await fetch(`${proxyHttp}/test/tables/${created.tableId}`)).json();

    // Connect WebSocket directly to the owner via &copy= through the proxy
    const state = await new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(`${proxyWs}/ws?token=${created.seatTokens[0]}&copy=${encodeURIComponent(owner.copy)}`);
      sockets.push(ws);
      const t = setTimeout(() => reject(new Error('WS timeout')), 5000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'state') {
          clearTimeout(t);
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    expect(state.phase).toBe('play');
    expect(state.hand.length).toBe(27);

    // Mark s1 stopping -> proxy fails over /health to s2
    s1.markStopping();
    const hAfter = await fetch(`${proxyHttp}/health`);
    expect(hAfter.status).toBe(200);
    expect((await hAfter.json()).copy).toBe(s2.copyName);

    // Mark s2 stopping too -> proxy returns 503
    s2.markStopping();
    await proxy.refreshNow();
    const hNone = await fetch(`${proxyHttp}/health`);
    expect(hNone.status).toBe(503);
  });
});
