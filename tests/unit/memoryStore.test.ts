import { describe, it, expect } from 'vitest';
import { MemoryTableStore, type TableRecord } from '../../src/server/store.js';
import { createMatchState } from '../../src/rules/index.js';

describe('MemoryTableStore', () => {
  it('supports users, sessions, email codes, invitations, tables, and rated match finalization', async () => {
    const store = new MemoryTableStore();
    await store.init();

    const u0 = await store.createUser({
      email: 'u0@example.com',
      passwordHash: 'h0',
      displayName: 'U0',
      confirmed: false,
    });
    await store.updateUnconfirmedUser({ userId: u0.userId, passwordHash: 'h0b', displayName: 'U0 New' });
    await store.confirmUser(u0.userId);
    expect((await store.getUserByEmail('u0@example.com'))?.confirmed).toBe(true);

    const tok = await store.createSession(u0.userId);
    expect((await store.getUserBySessionToken(tok))?.userId).toBe(u0.userId);
    await store.updateUserPasswordAndInvalidateSessions(u0.userId, 'h0c');
    expect(await store.getUserBySessionToken(tok)).toBeNull();

    await store.createEmailCode('u0@example.com', 'signup', '111222', new Date(Date.now() + 60_000));
    expect(await store.verifyAndConsumeEmailCode('u0@example.com', 'signup', '000000')).toBe(false);
    expect(await store.verifyAndConsumeEmailCode('u0@example.com', 'signup', '111222')).toBe(true);
    expect(await store.verifyAndConsumeEmailCode('u0@example.com', 'signup', '111222')).toBe(false);

    const u1 = await store.createUser({ email: 'u1@example.com', passwordHash: 'h', displayName: 'U1', confirmed: true });
    const u2 = await store.createUser({ email: 'u2@example.com', passwordHash: 'h', displayName: 'U2', confirmed: true });
    const u3 = await store.createUser({ email: 'u3@example.com', passwordHash: 'h', displayName: 'U3', confirmed: true });

    const table: TableRecord = {
      tableId: 't_mem_1',
      matchId: 'm_mem_1',
      isTest: false,
      isPrivate: true,
      creatorId: u0.userId,
      started: false,
      aiModel: null,
      seats: [
        { seat: 0, kind: 'user', token: 'st0', userId: u0.userId, displayName: 'U0 New' },
        { seat: 1, kind: 'empty', token: null, userId: null, displayName: '' },
        { seat: 2, kind: 'empty', token: null, userId: null, displayName: '' },
        { seat: 3, kind: 'empty', token: null, userId: null, displayName: '' },
      ],
      state: createMatchState({}),
      nextDeck: null,
      clockSeconds: 30,
      botDelayMs: 50,
      turnDeadline: null,
    };

    await store.saveTable(table);
    expect((await store.getTable('t_mem_1'))?.tableId).toBe('t_mem_1');
    expect((await store.getTableByToken('st0'))?.seat).toBe(0);
    expect(await store.listTables()).toHaveLength(1);

    await store.addInvitation('t_mem_1', u1.userId);
    expect(await store.isInvited('t_mem_1', u1.userId)).toBe(true);
    const invs = await store.listInvitationsForUser(u1.userId);
    expect(invs).toEqual([{ tableId: 't_mem_1', creatorId: u0.userId, creatorName: 'U0 New' }]);

    await store.recordInvitationEmail(u0.userId, u1.email, 't_mem_1');
    expect(await store.countRecentInvitationEmails(u0.userId, 60)).toBe(1);

    await store.createMatch({
      matchId: 'm_mem_1',
      tableId: 't_mem_1',
      rated: true,
      seats: [
        { kind: 'user', userId: u0.userId },
        { kind: 'user', userId: u1.userId },
        { kind: 'user', userId: u2.userId },
        { kind: 'user', userId: u3.userId },
      ],
    });
    expect((await store.getMatch('m_mem_1'))?.status).toBe('playing');

    const finished = await store.finalizeMatch('m_mem_1', 0);
    expect(finished?.status).toBe('finished');
    expect((await store.getUserById(u0.userId))?.rating).toBe(1516);
    expect((await store.getUserById(u1.userId))?.rating).toBe(1484);

    // Idempotent second finalize
    await store.finalizeMatch('m_mem_1', 0);
    expect((await store.getUserById(u0.userId))?.rating).toBe(1516);

    await store.close();
  });
});
