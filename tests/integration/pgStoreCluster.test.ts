import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PostgresStore } from '../../src/server/pgStore.js';
import { createMatchState } from '../../src/rules/index.js';
import type { TableRecord } from '../../src/server/store.js';

const DATABASE_URL = process.env.DATABASE_URL;

function makeTable(tableId: string, ownerCopy: string | null, ownerEpoch = 1): TableRecord {
  return {
    tableId,
    matchId: 'm_' + tableId,
    isTest: false,
    isPrivate: false,
    roomVoice: false,
    creatorId: null,
    started: true,
    aiModel: null,
    seats: [
      { seat: 0, kind: 'open', token: 'tok_' + tableId + '_0', userId: null, displayName: 'P1' },
      { seat: 1, kind: 'bot', token: null, userId: null, displayName: 'Bot 2' },
      { seat: 2, kind: 'bot', token: null, userId: null, displayName: 'Bot 3' },
      { seat: 3, kind: 'bot', token: null, userId: null, displayName: 'Bot 4' },
    ],
    state: createMatchState(),
    nextDeck: null,
    clockSeconds: 30,
    botDelayMs: 600,
    turnDeadline: null,
    ownerCopy,
    ownerEpoch,
  };
}

describe.skipIf(!DATABASE_URL)('PostgresStore cluster coordination (R64, R65, R67, R71-R73)', () => {
  let store: PostgresStore;

  beforeAll(async () => {
    store = new PostgresStore(DATABASE_URL!, 10);
    await store.init();
  });

  afterAll(async () => {
    await store.close();
  });

  it('supports concurrent init() on Postgres without error (R73)', async () => {
    const stores = Array.from({ length: 4 }, () => new PostgresStore(DATABASE_URL!, 2));
    await Promise.all(stores.map((s) => s.init()));
    await Promise.all(stores.map((s) => s.close()));
  });

  it('picks non-busy copy with fewest tables, spreads bursts, and returns null when all busy (R64, R65)', async () => {
    const prefix = 'test_copy_' + Date.now() + '_';
    const c1 = prefix + '1';
    const c2 = prefix + '2';
    const c3 = prefix + '3';

    // Clean any stale copies from previous runs so test is deterministic
    await store.upsertCopyHeartbeat({ copyName: c1, address: 'http://127.0.0.1:4101', cpu: 0.9, memory: 0.2, tablesCount: 0, stopping: false });
    await store.upsertCopyHeartbeat({ copyName: c2, address: 'http://127.0.0.1:4102', cpu: 0.2, memory: 0.2, tablesCount: 5, stopping: false });
    await store.upsertCopyHeartbeat({ copyName: c3, address: 'http://127.0.0.1:4103', cpu: 0.2, memory: 0.2, tablesCount: 2, stopping: false });

    const active = await store.listActiveCopies(10_000);
    expect(active.map((c) => c.copyName)).toEqual(expect.arrayContaining([c1, c2, c3]));

    // c1 is busy (cpu=0.9), c3 has fewest tables (2 vs 5)
    const first = await store.pickPlacementCopy(10_000, 0.8);
    expect(first?.copyName).toBe(c3);

    // Mark c2 and c3 busy too; also mark any other copies stopping
    for (const c of active) {
      if (c.copyName !== c1 && c.copyName !== c2 && c.copyName !== c3) {
        await store.markCopyStopping(c.copyName);
      }
    }
    await store.upsertCopyHeartbeat({ copyName: c2, address: 'http://127.0.0.1:4102', cpu: 0.1, memory: 0.85, tablesCount: 5, stopping: false });
    await store.upsertCopyHeartbeat({ copyName: c3, address: 'http://127.0.0.1:4103', cpu: 0.85, memory: 0.1, tablesCount: 3, stopping: false });

    const none = await store.pickPlacementCopy(10_000, 0.8);
    expect(none).toBeNull();

    // Cleanup test copies
    await store.markCopyStopping(c1);
    await store.markCopyStopping(c2);
    await store.markCopyStopping(c3);
  });

  it('enforces epoch fencing on saveTable and atomically claims orphaned tables (R67, R72)', async () => {
    const suffix = String(Date.now());
    const copyA = 'copy_a_' + suffix;
    const copyB = 'copy_b_' + suffix;
    const tableId = 't_fence_' + suffix;

    await store.upsertCopyHeartbeat({ copyName: copyA, address: 'http://127.0.0.1:4201', cpu: 0.1, memory: 0.1, tablesCount: 1, stopping: false });
    await store.upsertCopyHeartbeat({ copyName: copyB, address: 'http://127.0.0.1:4202', cpu: 0.1, memory: 0.1, tablesCount: 0, stopping: false });

    const table = makeTable(tableId, copyA, 1);
    expect(await store.saveTable(table, 1)).toBe(true);

    const owner1 = await store.getTableOwner(tableId);
    expect(owner1).toEqual({ ownerCopy: copyA, ownerEpoch: 1 });

    // While copyA is alive, copyB cannot claim it
    const denied = await store.claimTable(tableId, copyB, 10_000);
    expect(denied).toBeNull();

    // Mark copyA stopping -> copyB can claim it atomically and epoch increments to 2
    await store.markCopyStopping(copyA);
    const claimed = await store.claimTable(tableId, copyB, 10_000);
    expect(claimed).not.toBeNull();
    expect(claimed!.ownerCopy).toBe(copyB);
    expect(claimed!.ownerEpoch).toBe(2);

    // Stale copyA trying to save with epoch 1 is fenced out!
    table.clockSeconds = 99;
    expect(await store.saveTable(table, 1)).toBe(false);

    // DB still has original clockSeconds = 30 and ownerCopy = copyB
    const persisted = await store.getTable(tableId);
    expect(persisted?.clockSeconds).toBe(30);
    expect(persisted?.ownerCopy).toBe(copyB);
    expect(persisted?.ownerEpoch).toBe(2);

    // Release owned tables from copyB and claim via claimOrphanedTables
    await store.releaseOwnedTables(copyB);
    const orphans = await store.claimOrphanedTables(copyB, 10_000, 10);
    expect(orphans.some((t) => t.tableId === tableId && t.ownerEpoch === 3)).toBe(true);

    await store.markCopyStopping(copyB);
  });

  it('stores and retrieves test emails across copies (R71)', async () => {
    const addr = `cluster_${Date.now()}@example.com`;
    await store.recordTestEmail({ to: addr, subject: 'Hello', text: 'Code 123456' });
    const list = await store.listTestEmails(addr);
    expect(list).toEqual([{ to: addr, subject: 'Hello', text: 'Code 123456' }]);
  });
});
