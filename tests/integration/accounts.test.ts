import crypto from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/postgres';

function uid(): string {
  return crypto.randomBytes(5).toString('hex');
}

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
    const waitForState = async (pred: (s: any) => boolean, timeoutMs = 10000) => {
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

describe('Accounts, email codes, Turnstile, private tables, and ratings (Postgres)', () => {
  const servers: ServerInstance[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.close();
    for (const srv of servers.splice(0)) await srv.close();
  });

  async function start(opts: Parameters<typeof createServerInstance>[0] = {}) {
    const srv = await createServerInstance({
      port: 0,
      databaseUrl: DATABASE_URL,
      testMode: true,
      ...opts,
    });
    servers.push(srv);
    return { srv, url: `http://127.0.0.1:${srv.port}` };
  }

  it('supports sign-up, sign-in, 401 auth guard, private tables, invitations, and 20 concurrent signups/signins (R30-R32, R44-R45)', async () => {
    const { url } = await start();

    // Unauthenticated call returns 401
    expect((await fetch(`${url}/api/invitations`)).status).toBe(401);

    // Short password returns 400
    const badPw = await fetch(`${url}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `short_${uid()}@example.com`, password: 'short', displayName: 'Short' }),
    });
    expect(badPw.status).toBe(400);

    // 20 concurrent sign-ups then 20 concurrent sign-ins within 10 seconds (R45)
    const batchTag = uid();
    const t0 = Date.now();
    const signups = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        fetch(`${url}/api/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: `u${i}_${batchTag}@example.com`,
            password: 'password123',
            displayName: `User ${i}`,
          }),
        }),
      ),
    );
    expect(signups.every((r) => r.status === 201)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(10_000);

    const t1 = Date.now();
    const signins = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        fetch(`${url}/api/signin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: `u${i}_${batchTag}@example.com`,
            password: 'password123',
          }),
        }).then(async (r) => ({ status: r.status, body: await r.json() })),
      ),
    );
    expect(signins.every((r) => r.status === 200 && typeof r.body.token === 'string')).toBe(true);
    expect(Date.now() - t1).toBeLessThan(10_000);

    // Duplicate email returns 409
    const dup = await fetch(`${url}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `u0_${batchTag}@example.com`,
        password: 'password123',
        displayName: 'Dup',
      }),
    });
    expect(dup.status).toBe(409);

    // Private table flow
    const tok0 = signins[0].body.token;
    const tok1 = signins[1].body.token;
    const tok2 = signins[2].body.token;
    const auth = (t: string) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

    const createRes = await fetch(`${url}/api/tables`, {
      method: 'POST',
      headers: auth(tok0),
      body: JSON.stringify({ private: true }),
    });
    expect(createRes.status).toBe(201);
    const { tableId, seat } = await createRes.json();
    expect(seat).toBe(0);

    // Non-invited user cannot join (403)
    const uninvitedJoin = await fetch(`${url}/api/tables/${tableId}/join`, {
      method: 'POST',
      headers: auth(tok1),
    });
    expect(uninvitedJoin.status).toBe(403);

    // Non-creator cannot invite (403)
    const badInvite = await fetch(`${url}/api/tables/${tableId}/invite`, {
      method: 'POST',
      headers: auth(tok1),
      body: JSON.stringify({ email: `u2_${batchTag}@example.com` }),
    });
    expect(badInvite.status).toBe(403);

    // Unknown email returns 404
    const unknownInvite = await fetch(`${url}/api/tables/${tableId}/invite`, {
      method: 'POST',
      headers: auth(tok0),
      body: JSON.stringify({ email: `nobody_${batchTag}@example.com` }),
    });
    expect(unknownInvite.status).toBe(404);

    // Creator invites user 1
    const inv1 = await fetch(`${url}/api/tables/${tableId}/invite`, {
      method: 'POST',
      headers: auth(tok0),
      body: JSON.stringify({ email: `u1_${batchTag}@example.com` }),
    });
    expect(inv1.status).toBe(200);

    // User 1 sees invitation in GET /api/invitations
    const invList = await (await fetch(`${url}/api/invitations`, { headers: auth(tok1) })).json();
    expect(invList).toEqual([{ tableId, creatorId: signins[0].body.userId, creatorName: 'User 0' }]);

    // User 1 joins seat 1
    const join1 = await fetch(`${url}/api/tables/${tableId}/join`, {
      method: 'POST',
      headers: auth(tok1),
    });
    expect(join1.status).toBe(200);
    const j1Body = await join1.json();
    expect(j1Body.seat).toBe(1);

    // Start before all 4 seats filled -> 409
    expect((await fetch(`${url}/api/tables/${tableId}/start`, { method: 'POST', headers: auth(tok0) })).status).toBe(409);

    // Fill seat 2 with bot, seat 3 with model
    expect(
      (
        await fetch(`${url}/api/tables/${tableId}/seats/2/ai`, {
          method: 'POST',
          headers: auth(tok0),
          body: JSON.stringify({ kind: 'bot' }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/api/tables/${tableId}/seats/3/ai`, {
          method: 'POST',
          headers: auth(tok0),
          body: JSON.stringify({ kind: 'model' }),
        })
      ).status,
    ).toBe(200);

    // Occupied seat returns 409
    expect(
      (
        await fetch(`${url}/api/tables/${tableId}/seats/2/ai`, {
          method: 'POST',
          headers: auth(tok0),
          body: JSON.stringify({ kind: 'bot' }),
        })
      ).status,
    ).toBe(409);

    // Start match
    const startRes = await fetch(`${url}/api/tables/${tableId}/start`, {
      method: 'POST',
      headers: auth(tok0),
    });
    expect(startRes.status).toBe(200);
    const { matchId } = await startRes.json();

    // Invitation disappears once match starts
    const invAfter = await (await fetch(`${url}/api/invitations`, { headers: auth(tok1) })).json();
    expect(invAfter).toEqual([]);

    // Match & user endpoints
    const matchInfo = await (await fetch(`${url}/api/matches/${matchId}`, { headers: auth(tok0) })).json();
    expect(matchInfo.status).toBe('playing');
    expect(matchInfo.rated).toBe(false);
    expect(matchInfo.seats.map((s: any) => s.kind)).toEqual(['user', 'user', 'bot', 'model']);

    const userInfo = await (await fetch(`${url}/api/users/${signins[0].body.userId}`, { headers: auth(tok2) })).json();
    expect(userInfo).toEqual({ userId: signins[0].body.userId, displayName: 'User 0', rating: 1500 });
  });

  it('enforces email confirmation, password reset token invalidation, Turnstile, and 16/hr invite limit (R37-R39)', async () => {
    const { url } = await start({
      emailProvider: 'test',
      turnstileSiteKey: '1x00000000000000000000AA',
      turnstileSecretKey: '1x0000000000000000000000000000000AA',
      turnstileVerifyFn: async (tok) => tok === 'valid-ts-token',
    });

    const tag = uid();
    const email = `em_${tag}@example.com`;
    const otherEmail = `other_${tag}@example.com`;

    // Missing Turnstile token -> 403
    expect(
      (
        await fetch(`${url}/api/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: 'password123', displayName: 'Em' }),
        })
      ).status,
    ).toBe(403);

    // Valid Turnstile signup -> unconfirmed + code emailed
    const su = await fetch(`${url}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'password123',
        displayName: 'Em',
        turnstileToken: 'valid-ts-token',
      }),
    });
    expect(su.status).toBe(201);

    // Signin before confirm -> 403
    const siUnconfirmed = await fetch(`${url}/api/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', turnstileToken: 'valid-ts-token' }),
    });
    expect(siUnconfirmed.status).toBe(403);

    // Check email contains 6-digit code
    const emails1 = await (await fetch(`${url}/test/emails?to=${encodeURIComponent(email)}`)).json();
    expect(emails1).toHaveLength(1);
    const codeMatch = emails1[0].text.match(/\b\d{6}\b/g);
    expect(codeMatch).toHaveLength(1);

    // Confirm signup
    const conf = await fetch(`${url}/api/signup/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: codeMatch[0] }),
    });
    expect(conf.status).toBe(200);

    // Sign in succeeds now
    const si1 = await (
      await fetch(`${url}/api/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', turnstileToken: 'valid-ts-token' }),
      })
    ).json();
    expect(typeof si1.token).toBe('string');

    // Password forgot + reset invalidates old token (R37)
    expect(
      (
        await fetch(`${url}/api/password/forgot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, turnstileToken: 'valid-ts-token' }),
        })
      ).status,
    ).toBe(200);

    const emails2 = await (await fetch(`${url}/test/emails?to=${encodeURIComponent(email)}`)).json();
    const resetCode = emails2[emails2.length - 1].text.match(/\b\d{6}\b/)[0];

    expect(
      (
        await fetch(`${url}/api/password/reset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code: resetCode, password: 'newpassword456' }),
        })
      ).status,
    ).toBe(200);

    // Old token now returns 401
    expect((await fetch(`${url}/api/invitations`, { headers: { Authorization: `Bearer ${si1.token}` } })).status).toBe(401);

    // New password signs in
    const si2 = await (
      await fetch(`${url}/api/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'newpassword456', turnstileToken: 'valid-ts-token' }),
      })
    ).json();
    expect(typeof si2.token).toBe('string');

    // Create second confirmed user to invite
    await fetch(`${url}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: otherEmail,
        password: 'password123',
        displayName: 'Other',
        turnstileToken: 'valid-ts-token',
      }),
    });
    const oEmails = await (await fetch(`${url}/test/emails?to=${encodeURIComponent(otherEmail)}`)).json();
    await fetch(`${url}/api/signup/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: otherEmail, code: oEmails[0].text.match(/\b\d{6}\b/)[0] }),
    });

    // Create private table and send 16 invitations, 17th -> 429 (R39)
    const auth = { Authorization: `Bearer ${si2.token}`, 'Content-Type': 'application/json' };
    const { tableId } = await (
      await fetch(`${url}/api/tables`, { method: 'POST', headers: auth, body: JSON.stringify({ private: true }) })
    ).json();

    // Missing Turnstile on invite -> 403
    expect(
      (
        await fetch(`${url}/api/tables/${tableId}/invite`, {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ email: otherEmail }),
        })
      ).status,
    ).toBe(403);

    for (let i = 0; i < 16; i++) {
      const r = await fetch(`${url}/api/tables/${tableId}/invite`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: otherEmail, turnstileToken: 'valid-ts-token' }),
      });
      expect(r.status).toBe(200);
    }

    const seventeenth = await fetch(`${url}/api/tables/${tableId}/invite`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ email: otherEmail, turnstileToken: 'valid-ts-token' }),
    });
    expect(seventeenth.status).toBe(429);
  });

  it('updates ratings when a rated 4-account match ends at level A (R34, R35)', async () => {
    const { url } = await start();
    const tag = uid();
    const users: { userId: string; token: string }[] = [];
    for (let i = 0; i < 4; i++) {
      const email = `r${i}_${tag}@example.com`;
      await fetch(`${url}/api/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', displayName: `R${i}` }),
      });
      const si = await (
        await fetch(`${url}/api/signin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: 'password123' }),
        })
      ).json();
      users.push(si);
    }

    // Create a rated test table at level A so one hand wins the match
    const createRes = await fetch(`${url}/test/tables`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: users.map((u) => ({ userId: u.userId })),
        levels: ['A', 'A'],
        levelTeam: 0,
        firstLeader: 0,
      }),
    });
    const { tableId, matchId, seatTokens } = await createRes.json();

    const conns = await Promise.all(seatTokens.map((tok: string) => connectSeat(url, tok)));
    conns.forEach((c) => sockets.push(c.ws));

    await fetch(`${url}/test/tables/${tableId}/start`, { method: 'POST' });

    // Drive all 4 seats until matchOver (team 0 plays singles, team 1 always passes when following)
    let latest = await conns[0].waitForState((s) => s.phase === 'play');
    const hands: Record<number, string[]> = {};
    for (let i = 0; i < 4; i++) {
      const st = i === 0 ? latest : await conns[i].waitForState((s) => s.phase === 'play');
      hands[i] = st.hand;
    }

    while (latest.phase !== 'matchOver') {
      const turn = latest.turn as number;
      if (latest.trick.top === null) {
        conns[turn].ws.send(JSON.stringify({ type: 'play', cards: [hands[turn][0]] }));
      } else {
        conns[turn].ws.send(JSON.stringify({ type: 'pass' }));
      }
      latest = await conns[0].waitForState(
        (s) => s.phase === 'matchOver' || s.turn !== turn || s.cardsLeft[turn] !== hands[turn].length,
      );
      if (latest.phase === 'play') {
        // Refresh active player's hand
        const active = latest.turn as number;
        if (active === 0) {
          hands[0] = latest.hand;
        } else {
          const st = await conns[active].waitForState((s) => s.turn === active && s.cardsLeft[0] === latest.cardsLeft[0]);
          hands[active] = st.hand;
        }
      }
    }

    expect(latest.winner).toBe(0);
    const matchInfo = await (
      await fetch(`${url}/api/matches/${matchId}`, {
        headers: { Authorization: `Bearer ${users[0].token}` },
      })
    ).json();
    expect(matchInfo.status).toBe('finished');
    expect(matchInfo.rated).toBe(true);
    expect(matchInfo.winner).toBe(0);
    expect(matchInfo.ratingChanges).toEqual([
      { userId: users[0].userId, before: 1500, after: 1516 },
      { userId: users[1].userId, before: 1500, after: 1484 },
      { userId: users[2].userId, before: 1500, after: 1516 },
      { userId: users[3].userId, before: 1500, after: 1484 },
    ]);
  });
});
