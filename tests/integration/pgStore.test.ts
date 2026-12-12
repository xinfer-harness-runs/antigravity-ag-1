import crypto from 'node:crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { PostgresStore } from '../../src/server/pgStore.js';
import { createMatchState } from '../../src/rules/index.js';
import type { TableRecord } from '../../src/server/store.js';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:5432/postgres';

describe('PostgresStore', () => {
  const store = new PostgresStore(DATABASE_URL);

  afterAll(async () => {
    await store.close();
  });

  it('runs migrations idempotently and enforces max 10 pool connections (R49)', async () => {
    await store.init();
    await store.init(); // idempotent
    expect(store.maxPoolConnections).toBeLessThanOrEqual(10);
  });

  it('persists users, sessions, email codes, and password reset token invalidation', async () => {
    await store.init();
    const suffix = crypto.randomBytes(6).toString('hex');
    const email = `alice_${suffix}@example.com`;

    const user = await store.createUser({
      email,
      passwordHash: 'hash1',
      displayName: 'Alice',
      confirmed: false,
    });
    expect(user.rating).toBe(1500);
    expect(user.confirmed).toBe(false);

    // Email code creation, wrong tries, and confirmation
    const code = await store.createEmailCode(email, 'signup', '123456', new Date(Date.now() + 600_000));
    expect(code.code).toBe('123456');

    const badTry = await store.verifyAndConsumeEmailCode(email, 'signup', '000000');
    expect(badTry).toBe(false);

    const goodTry = await store.verifyAndConsumeEmailCode(email, 'signup', '123456');
    expect(goodTry).toBe(true);

    // Second use of same code fails
    const reuse = await store.verifyAndConsumeEmailCode(email, 'signup', '123456');
    expect(reuse).toBe(false);

    await store.confirmUser(user.userId);
    const loaded = await store.getUserByEmail(email);
    expect(loaded?.confirmed).toBe(true);

    // Sessions & invalidation on password reset
    const token = await store.createSession(user.userId);
    const authed = await store.getUserBySessionToken(token);
    expect(authed?.userId).toBe(user.userId);

    await store.updateUserPasswordAndInvalidateSessions(user.userId, 'hash2');
    const afterReset = await store.getUserBySessionToken(token);
    expect(afterReset).toBeNull();
  });

  it('enforces 5 wrong tries limit on email codes (R37)', async () => {
    await store.init();
    const email = `tries_${crypto.randomBytes(6).toString('hex')}@example.com`;
    await store.createEmailCode(email, 'reset', '654321', new Date(Date.now() + 600_000));

    for (let i = 0; i < 5; i++) {
      expect(await store.verifyAndConsumeEmailCode(email, 'reset', '111111')).toBe(false);
    }
    // Even the right code now fails after 5 wrong tries
    expect(await store.verifyAndConsumeEmailCode(email, 'reset', '654321')).toBe(false);
  });

  it('persists tables, seat tokens, invitations, invitation email counts, and rated match finalization once', async () => {
    await store.init();
    const sfx = crypto.randomBytes(6).toString('hex');
    const users = await Promise.all(
      [0, 1, 2, 3].map((i) =>
        store.createUser({
          email: `p${i}_${sfx}@example.com`,
          passwordHash: 'h',
          displayName: `Player ${i}`,
          confirmed: true,
        }),
      ),
    );

    const tableId = `t_${sfx}`;
    const matchId = `m_${sfx}`;
    const tok0 = `tok_${sfx}_0`;
    const table: TableRecord = {
      tableId,
      matchId,
      isTest: false,
      isPrivate: true,
      creatorId: users[0].userId,
      started: false,
      aiModel: null,
      seats: [
        { seat: 0, kind: 'user', token: tok0, userId: users[0].userId, displayName: users[0].displayName },
        { seat: 1, kind: 'empty', token: null, userId: null, displayName: '' },
        { seat: 2, kind: 'empty', token: null, userId: null, displayName: '' },
        { seat: 3, kind: 'empty', token: null, userId: null, displayName: '' },
      ],
      state: createMatchState({}),
      nextDeck: null,
      clockSeconds: 30,
      botDelayMs: 500,
      turnDeadline: null,
    };

    await store.saveTable(table);
    const byToken = await store.getTableByToken(tok0);
    expect(byToken?.table.tableId).toBe(tableId);
    expect(byToken?.seat).toBe(0);

    await store.addInvitation(tableId, users[1].userId);
    expect(await store.isInvited(tableId, users[1].userId)).toBe(true);
    const invites = await store.listInvitationsForUser(users[1].userId);
    expect(invites.some((i) => i.tableId === tableId && i.creatorName === 'Player 0')).toBe(true);

    await store.recordInvitationEmail(users[0].userId, users[1].email, tableId);
    expect(await store.countRecentInvitationEmails(users[0].userId, 60)).toBe(1);

    // Match creation and idempotent rating finalization
    await store.createMatch({
      matchId,
      tableId,
      rated: true,
      seats: users.map((u) => ({ kind: 'user', userId: u.userId })) as any,
    });

    const fin1 = await store.finalizeMatch(matchId, 0);
    expect(fin1?.status).toBe('finished');
    expect(fin1?.winner).toBe(0);
    expect(fin1?.ratingChanges).toHaveLength(4);
    expect((await store.getUserById(users[0].userId))?.rating).toBe(1516);
    expect((await store.getUserById(users[1].userId))?.rating).toBe(1484);

    // Calling finalizeMatch again must not change ratings a second time (R47)
    const fin2 = await store.finalizeMatch(matchId, 0);
    expect(fin2?.status).toBe('finished');
    expect((await store.getUserById(users[0].userId))?.rating).toBe(1516);
  });
});
