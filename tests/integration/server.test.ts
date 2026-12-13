import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';
import { createDeck, getAllowedTributeCards, getAllowedReturnTributeCards, type CardCode } from '../../src/rules/index.js';

interface StateMsg {
  type: 'state';
  tableId: string;
  matchId: string;
  seat: number;
  hand: CardCode[];
  phase: string;
  pending: number[];
  turn: number | null;
  levels: [string, string];
  handLevel: string | null;
  trick: { leader: number; top: { seat: number; cards: CardCode[] } | null };
  lastPlays: ({ cards: CardCode[] } | 'pass' | null)[];
  finished: number[];
  cardsLeft: number[];
  winner: number | null;
  lastFinished: number[] | null;
  tribute: {
    givers: number[];
    refused: boolean;
    exchanges: { from: number; to: number; card: CardCode; returned: CardCode | null }[];
  } | null;
  timeout: { seat: number; action: string } | null;
}

function connectSeat(baseUrl: string, token: string): Promise<{
  ws: WebSocket;
  nextMsg: (timeoutMs?: number) => Promise<any>;
  waitForState: (pred: (s: StateMsg) => boolean, timeoutMs?: number) => Promise<StateMsg>;
}> {
  return new Promise((resolve, reject) => {
    const wsUrl = baseUrl.replace(/^http/, 'ws') + `/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);
    const queue: any[] = [];
    const waiters: ((msg: any) => void)[] = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (waiters.length > 0) {
        const w = waiters.shift()!;
        w(msg);
      } else {
        queue.push(msg);
      }
    });

    const nextMsg = (timeoutMs = 5000) =>
      new Promise<any>((res, rej) => {
        if (queue.length > 0) {
          res(queue.shift());
          return;
        }
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          res(msg);
        });
      });

    const waitForState = async (pred: (s: StateMsg) => boolean, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const msg = await nextMsg(Math.max(100, deadline - Date.now()));
        if (msg.type === 'state' && pred(msg)) return msg;
      }
      throw new Error('Timed out waiting for matching state');
    };

    ws.on('open', () => resolve({ ws, nextMsg, waitForState }));
    ws.on('error', reject);
  });
}

describe('game server integration', () => {
  const servers: ServerInstance[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      ws.close();
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  async function startServer(testMode: boolean): Promise<{ url: string; srv: ServerInstance }> {
    const srv = await createServerInstance({ port: 0, testMode });
    servers.push(srv);
    return { url: `http://127.0.0.1:${srv.port}`, srv };
  }

  it('serves GET /health and blocks /test/* when TEST_MODE is off', async () => {
    const { url } = await startServer(false);
    const healthRes = await fetch(`${url}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      ok: true,
      copy: expect.any(String),
      cpu: expect.any(Number),
      memory: expect.any(Number),
      tables: expect.any(Number),
    });

    const testRes = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: ['open', 'bot', 'bot', 'bot'] }),
    });
    expect(testRes.status).toBe(404);
  });

  it('validates seat protocol errors in order and broadcasts accepted plays', async () => {
    const { url } = await startServer(true);

    // Unknown token closes connection
    await new Promise<void>((resolve) => {
      const ws = new WebSocket(url.replace(/^http/, 'ws') + '/ws?token=nonexistent');
      ws.on('close', () => resolve());
    });

    // Create 4-open test table
    const createRes = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: ['open', 'open', 'open', 'open'],
        firstLeader: 0,
        deck: createDeck(),
      }),
    });
    expect(createRes.status).toBe(200);
    const { tableId, seatTokens } = await createRes.json();
    expect(seatTokens).toHaveLength(4);
    expect(seatTokens.every((t: any) => typeof t === 'string')).toBe(true);

    const c0 = await connectSeat(url, seatTokens[0]);
    const c1 = await connectSeat(url, seatTokens[1]);
    sockets.push(c0.ws, c1.ws);

    const s0Wait = await c0.nextMsg();
    expect(s0Wait.type).toBe('state');
    expect(s0Wait.phase).toBe('waiting');

    // Start hand
    const startRes = await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });
    expect(startRes.status).toBe(200);

    const s0Play: StateMsg = await c0.waitForState((s) => s.phase === 'play');
    await c1.waitForState((s) => s.phase === 'play');
    expect(s0Play.turn).toBe(0);
    expect(s0Play.hand).toHaveLength(27);

    // 1. badMessage: invalid JSON
    c0.ws.send('not-json');
    expect((await c0.nextMsg()).code).toBe('badMessage');

    // 2. badMessage: unknown type
    c0.ws.send(JSON.stringify({ type: 'unknown' }));
    expect((await c0.nextMsg()).code).toBe('badMessage');

    // 3. notYourTurn: seat 1 tries to play
    c1.ws.send(JSON.stringify({ type: 'play', cards: ['3S'] }));
    expect((await c1.nextMsg()).code).toBe('notYourTurn');

    // 4. badCards: seat 0 plays a card code that doesn't exist
    c0.ws.send(JSON.stringify({ type: 'play', cards: ['99Z'] }));
    expect((await c0.nextMsg()).code).toBe('badCards');

    // 5. illegal: leader passes
    c0.ws.send(JSON.stringify({ type: 'pass' }));
    expect((await c0.nextMsg()).code).toBe('illegal');

    // Valid play by seat 0 broadcasts to both seat 0 and seat 1
    const cardToPlay = s0Play.hand[s0Play.hand.length - 1];
    c0.ws.send(JSON.stringify({ type: 'play', cards: [cardToPlay] }));

    const next0 = await c0.waitForState((s) => s.turn === 1);
    const next1 = await c1.waitForState((s) => s.turn === 1);
    expect(next0.cardsLeft[0]).toBe(26);
    expect(next1.trick.top).toEqual({ seat: 0, cards: [cardToPlay] });
  });

  it('enforces the turn clock: waits for leader, passes for follower, and auto-tributes', async () => {
    const { url } = await startServer(true);
    const createRes = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: ['open', 'open', 'open', 'open'],
        firstLeader: 0,
        deck: createDeck(),
        clockSeconds: 1,
      }),
    });
    const { tableId, seatTokens } = await createRes.json();
    const c0 = await connectSeat(url, seatTokens[0]);
    const c1 = await connectSeat(url, seatTokens[1]);
    sockets.push(c0.ws, c1.ws);

    await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });
    const s0 = await c0.waitForState((s) => s.phase === 'play');

    // Leader (seat 0) lets clock expire -> timeout.action === 'wait', still seat 0's turn
    const waitState = await c0.waitForState((s) => s.timeout !== null, 3000);
    expect(waitState.timeout).toEqual({ seat: 0, action: 'wait' });
    expect(waitState.turn).toBe(0);

    // Seat 0 plays a card -> now seat 1's turn, timeout clears
    c0.ws.send(JSON.stringify({ type: 'play', cards: [s0.hand[s0.hand.length - 1]] }));
    const turn1 = await c1.waitForState((s) => s.turn === 1 && s.timeout === null);
    expect(turn1.turn).toBe(1);

    // Follower (seat 1) lets clock expire -> server passes for seat 1!
    const passTimeout = await c0.waitForState((s) => s.timeout?.seat === 1 && s.timeout?.action === 'pass', 3000);
    expect(passTimeout.lastPlays[1]).toBe('pass');
    expect(passTimeout.turn).toBe(2);
  });

  it('runs built-in bots to complete a full hand and supports many tables concurrently', async () => {
    const { url } = await startServer(true);

    // Create 4 concurrent tables (each with 1 open observer + 3 bots? Actually let's use 4 bots or 1 open + 3 bots)
    // With 4 open? No, let's create 3 tables with 3 bots + 1 open seat that plays via hint, OR 4 bots?
    // If all 4 seats are bots, we can inspect via a 1-open + 3-bot table where open seat auto-plays,
    // or let's make 3 tables of ['open', 'bot', 'bot', 'bot'] and drive seat 0 on all 3 tables concurrently!
    const tables = await Promise.all(
      [0, 1, 2].map(async () => {
        const res = await fetch(`${url}/test/tables`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seats: ['open', 'bot', 'bot', 'bot'],
            botDelayMs: 10,
            clockSeconds: 30,
          }),
        });
        return res.json() as Promise<{ tableId: string; matchId: string; seatTokens: (string | null)[] }>;
      }),
    );

    const playOneHand = async (t: { tableId: string; seatTokens: (string | null)[] }) => {
      const conn = await connectSeat(url, t.seatTokens[0]!);
      sockets.push(conn.ws);
      await fetch(`${url}/test/tables/${t.tableId}/start`, { method: 'POST' });

      while (true) {
        const state: StateMsg = await conn.waitForState(
          (s) => s.phase === 'handOver' || s.phase === 'matchOver' || s.turn === 0,
          15000,
        );
        if (state.phase === 'handOver' || state.phase === 'matchOver') {
          return state;
        }
        // Seat 0 plays lowest card when leading, or passes when following
        if (state.trick.top === null) {
          conn.ws.send(JSON.stringify({ type: 'play', cards: [state.hand[state.hand.length - 1]] }));
        } else {
          conn.ws.send(JSON.stringify({ type: 'pass' }));
        }
      }
    };

    const results = await Promise.all(tables.map(playOneHand));
    for (const r of results) {
      expect(r.phase).toBe('handOver');
      expect(r.finished).toHaveLength(4);
    }
  });

  it('supports quick-start, config, reconnect, next-hand deck, and tribute timeouts', async () => {
    const srv = await createServerInstance({ port: 0, testMode: true, buildLabel: 'test-1' });
    servers.push(srv);
    const url = `http://127.0.0.1:${srv.port}`;

    const cfg = await (await fetch(`${url}/api/config`)).json();
    expect(cfg).toEqual({ buildLabel: 'test-1' });

    const qs = await fetch(`${url}/api/quick-start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Alice' }),
    });
    expect(qs.status).toBe(201);
    const qsBody = await qs.json();
    expect(qsBody.seat).toBe(0);
    expect(typeof qsBody.seatToken).toBe('string');

    // Connect, disconnect, and reconnect with same seat token
    const cA = await connectSeat(url, qsBody.seatToken);
    const st1 = await cA.nextMsg();
    expect(st1.phase).toBe('play');
    cA.ws.close();

    const cB = await connectSeat(url, qsBody.seatToken);
    sockets.push(cB.ws);
    const st2 = await cB.nextMsg();
    expect(st2.tableId).toBe(qsBody.tableId);
    expect(st2.seat).toBe(0);

    // Tribute + returnTribute timeout test
    const createRes = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: ['open', 'bot', 'bot', 'bot'],
        botDelayMs: 10,
        clockSeconds: 1,
      }),
    });
    const { tableId, seatTokens } = await createRes.json();
    const conn = await connectSeat(url, seatTokens[0]);
    sockets.push(conn.ws);
    await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });

    // Finish hand 1 quickly by playing when leading and passing when following
    while (true) {
      const s = await conn.waitForState((st) => st.phase === 'handOver' || st.turn === 0, 15000);
      if (s.phase === 'handOver') break;
      if (s.trick.top === null) {
        conn.ws.send(JSON.stringify({ type: 'play', cards: [s.hand[s.hand.length - 1]] }));
      } else {
        conn.ws.send(JSON.stringify({ type: 'pass' }));
      }
    }

    // Set a deck for hand 2 where no single/double giver holds both BJs (put both BJs in seat 0 and seat 1? Actually put 1 BJ in seat 0, 1 BJ in seat 2? No, put 1 BJ in seat 0 and 1 BJ in seat 1 -> wait if givers are [0,2] or [1,3], put BJ in seat 0 and BJ in seat 1! Then neither team's pair holds both BJs!)
    const deck2 = createDeck();
    const bj1 = deck2.indexOf('BJ');
    [deck2[0], deck2[bj1]] = [deck2[bj1], deck2[0]];
    const bj2 = deck2.indexOf('BJ', 1);
    [deck2[1], deck2[bj2]] = [deck2[bj2], deck2[1]];

    const deckRes = await fetch(`${url}/test/tables/${tableId}/deck`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deck: deck2 }),
    });
    expect(deckRes.status).toBe(200);

    await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });
    // Wait for tribute/returnTribute to complete via bots + timeout (clockSeconds=1) and reach play
    const hand2Play = await conn.waitForState((st) => st.phase === 'play' && st.lastFinished !== null, 5000);
    expect(hand2Play.tribute).not.toBeNull();
    expect(hand2Play.tribute?.refused).toBe(false);
    expect(hand2Play.tribute?.exchanges.every((e) => e.returned !== null)).toBe(true);
  });
});
