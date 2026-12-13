import crypto from 'node:crypto';
import type { CardCode, MatchState, Seat, Team } from '../rules/index.js';
import { computeMatchRatingChanges, type RatingChange } from './ratings.js';

export type SeatKind = 'open' | 'user' | 'bot' | 'model' | 'empty';

export interface SeatInfo {
  seat: Seat;
  kind: SeatKind;
  token: string | null;
  userId: string | null;
  displayName: string;
}

export interface TableRecord {
  tableId: string;
  matchId: string;
  isTest: boolean;
  isPrivate: boolean;
  roomVoice: boolean;
  creatorId: string | null;
  started: boolean;
  aiModel: string | null;
  seats: [SeatInfo, SeatInfo, SeatInfo, SeatInfo];
  state: MatchState;
  nextDeck: CardCode[] | null;
  clockSeconds: number;
  botDelayMs: number;
  turnDeadline: number | null;
  ownerCopy?: string | null;
  ownerEpoch?: number;
}

export interface ServerCopyRecord {
  copyName: string;
  address: string;
  cpu: number;
  memory: number;
  tablesCount: number;
  stopping: boolean;
  lastHeartbeat: Date;
}

export interface TestEmailRecord {
  to: string;
  subject: string;
  text: string;
}

export interface UserRecord {
  userId: string;
  email: string;
  passwordHash: string;
  displayName: string;
  rating: number;
  confirmed: boolean;
}

export interface EmailCodeRecord {
  email: string;
  purpose: 'signup' | 'reset';
  code: string;
  wrongTries: number;
  used: boolean;
  expiresAt: Date;
}

export interface MatchSeatRecord {
  kind: 'user' | 'bot' | 'model';
  userId: string | null;
}

export interface MatchRecord {
  matchId: string;
  tableId: string;
  status: 'playing' | 'finished';
  winner: Team | null;
  rated: boolean;
  seats: [MatchSeatRecord, MatchSeatRecord, MatchSeatRecord, MatchSeatRecord];
  ratingChanges: RatingChange[];
}

export interface InvitationItem {
  tableId: string;
  creatorId: string;
  creatorName: string;
}

export interface TableStore {
  init(): Promise<void>;
  close(): Promise<void>;

  // Tables
  saveTable(table: TableRecord, expectedEpoch?: number): Promise<boolean>;
  getTable(tableId: string): Promise<TableRecord | null>;
  getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null>;
  getTableOwner(tableId: string): Promise<{ ownerCopy: string | null; ownerEpoch: number } | null>;
  listTables(): Promise<TableRecord[]>;

  // Cluster coordination (Group 3)
  upsertCopyHeartbeat(input: {
    copyName: string;
    address: string;
    cpu: number;
    memory: number;
    tablesCount: number;
    stopping: boolean;
  }): Promise<void>;
  markCopyStopping(copyName: string): Promise<void>;
  listActiveCopies(leaseTimeoutMs: number): Promise<ServerCopyRecord[]>;
  getCopy(copyName: string): Promise<ServerCopyRecord | null>;
  pickPlacementCopy(leaseTimeoutMs: number, busyThreshold?: number): Promise<ServerCopyRecord | null>;
  releaseOwnedTables(copyName: string): Promise<void>;
  claimOrphanedTables(copyName: string, leaseTimeoutMs: number, limit?: number): Promise<TableRecord[]>;
  claimTable(tableId: string, copyName: string, leaseTimeoutMs: number): Promise<TableRecord | null>;
  recordTestEmail(email: TestEmailRecord): Promise<void>;
  listTestEmails(to?: string): Promise<TestEmailRecord[]>;

  // Users & sessions
  createUser(input: {
    email: string;
    passwordHash: string;
    displayName: string;
    confirmed: boolean;
  }): Promise<UserRecord>;
  updateUnconfirmedUser(input: {
    userId: string;
    passwordHash: string;
    displayName: string;
  }): Promise<UserRecord>;
  confirmUser(userId: string): Promise<void>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  getUserById(userId: string): Promise<UserRecord | null>;
  createSession(userId: string): Promise<string>;
  getUserBySessionToken(token: string): Promise<UserRecord | null>;
  updateUserPasswordAndInvalidateSessions(userId: string, passwordHash: string): Promise<void>;

  // Email codes
  createEmailCode(email: string, purpose: 'signup' | 'reset', code: string, expiresAt: Date): Promise<EmailCodeRecord>;
  verifyAndConsumeEmailCode(email: string, purpose: 'signup' | 'reset', code: string): Promise<boolean>;

  // Invitations & rate limiting
  addInvitation(tableId: string, userId: string): Promise<void>;
  isInvited(tableId: string, userId: string): Promise<boolean>;
  listInvitationsForUser(userId: string): Promise<InvitationItem[]>;
  recordInvitationEmail(senderUserId: string, recipientEmail: string, tableId: string): Promise<void>;
  countRecentInvitationEmails(senderUserId: string, windowMinutes: number): Promise<number>;

  // Matches & ratings
  createMatch(input: {
    matchId: string;
    tableId: string;
    rated: boolean;
    seats: [MatchSeatRecord, MatchSeatRecord, MatchSeatRecord, MatchSeatRecord];
  }): Promise<MatchRecord>;
  getMatch(matchId: string): Promise<MatchRecord | null>;
  finalizeMatch(matchId: string, winner: Team): Promise<MatchRecord | null>;
}

export class MemoryTableStore implements TableStore {
  private readonly tables = new Map<string, TableRecord>();
  private readonly tokenIndex = new Map<string, { tableId: string; seat: Seat }>();
  private readonly copies = new Map<string, ServerCopyRecord>();
  private readonly testEmails: TestEmailRecord[] = [];
  private readonly users = new Map<string, UserRecord>();
  private readonly usersByEmail = new Map<string, string>();
  private readonly sessions = new Map<string, string>();
  private readonly emailCodes: EmailCodeRecord[] = [];
  private readonly invitations = new Map<string, { tableId: string; userId: string; createdAt: number }>();
  private readonly invitationEmails: { senderUserId: string; recipientEmail: string; tableId: string; sentAt: number }[] = [];
  private readonly matches = new Map<string, MatchRecord>();

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  async saveTable(table: TableRecord, expectedEpoch?: number): Promise<boolean> {
    const existing = this.tables.get(table.tableId);
    if (expectedEpoch !== undefined && existing) {
      if (existing.ownerCopy !== table.ownerCopy || (existing.ownerEpoch ?? 1) !== expectedEpoch) {
        return false;
      }
    }
    this.tables.set(table.tableId, table);
    for (const s of table.seats) {
      if (s.token) {
        this.tokenIndex.set(s.token, { tableId: table.tableId, seat: s.seat });
      }
    }
    return true;
  }

  async getTable(tableId: string): Promise<TableRecord | null> {
    return this.tables.get(tableId) ?? null;
  }

  async getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null> {
    const entry = this.tokenIndex.get(token);
    if (!entry) return null;
    const table = this.tables.get(entry.tableId);
    if (!table) return null;
    return { table, seat: entry.seat };
  }

  async getTableOwner(tableId: string): Promise<{ ownerCopy: string | null; ownerEpoch: number } | null> {
    const table = this.tables.get(tableId);
    if (!table) return null;
    return { ownerCopy: table.ownerCopy ?? null, ownerEpoch: table.ownerEpoch ?? 1 };
  }

  async listTables(): Promise<TableRecord[]> {
    return Array.from(this.tables.values());
  }

  async upsertCopyHeartbeat(input: {
    copyName: string;
    address: string;
    cpu: number;
    memory: number;
    tablesCount: number;
    stopping: boolean;
  }): Promise<void> {
    this.copies.set(input.copyName, { ...input, lastHeartbeat: new Date() });
  }

  async markCopyStopping(copyName: string): Promise<void> {
    const existing = this.copies.get(copyName);
    if (existing) {
      existing.stopping = true;
    }
  }

  async listActiveCopies(leaseTimeoutMs: number): Promise<ServerCopyRecord[]> {
    const cutoff = Date.now() - leaseTimeoutMs;
    const out: ServerCopyRecord[] = [];
    for (const c of this.copies.values()) {
      if (!c.stopping && c.lastHeartbeat.getTime() > cutoff) {
        out.push({ ...c });
      }
    }
    return out;
  }

  async getCopy(copyName: string): Promise<ServerCopyRecord | null> {
    const c = this.copies.get(copyName);
    return c ? { ...c } : null;
  }

  async pickPlacementCopy(leaseTimeoutMs: number, busyThreshold = 0.8): Promise<ServerCopyRecord | null> {
    const active = await this.listActiveCopies(leaseTimeoutMs);
    const eligible = active.filter((c) => c.cpu <= busyThreshold && c.memory <= busyThreshold);
    if (eligible.length === 0) return null;
    eligible.sort((a, b) => a.tablesCount - b.tablesCount || a.copyName.localeCompare(b.copyName));
    const chosen = eligible[0];
    const stored = this.copies.get(chosen.copyName);
    if (stored) stored.tablesCount += 1;
    return chosen;
  }

  async releaseOwnedTables(copyName: string): Promise<void> {
    for (const t of this.tables.values()) {
      if (t.ownerCopy === copyName) {
        t.ownerCopy = null;
      }
    }
  }

  private isCopyAlive(copyName: string | null | undefined, leaseTimeoutMs: number): boolean {
    if (!copyName) return false;
    const c = this.copies.get(copyName);
    if (!c || c.stopping) return false;
    return Date.now() - c.lastHeartbeat.getTime() < leaseTimeoutMs;
  }

  async claimOrphanedTables(copyName: string, leaseTimeoutMs: number, limit = 100): Promise<TableRecord[]> {
    const claimed: TableRecord[] = [];
    for (const t of this.tables.values()) {
      if (claimed.length >= limit) break;
      if (t.state.phase === 'matchOver') continue;
      if (t.ownerCopy === copyName) continue;
      if (!this.isCopyAlive(t.ownerCopy, leaseTimeoutMs)) {
        t.ownerCopy = copyName;
        t.ownerEpoch = (t.ownerEpoch ?? 1) + 1;
        claimed.push(t);
      }
    }
    return claimed;
  }

  async claimTable(tableId: string, copyName: string, leaseTimeoutMs: number): Promise<TableRecord | null> {
    const t = this.tables.get(tableId);
    if (!t) return null;
    if (t.ownerCopy === copyName) return t;
    if (this.isCopyAlive(t.ownerCopy, leaseTimeoutMs)) return null;
    t.ownerCopy = copyName;
    t.ownerEpoch = (t.ownerEpoch ?? 1) + 1;
    return t;
  }

  async recordTestEmail(email: TestEmailRecord): Promise<void> {
    this.testEmails.push({
      to: email.to.trim().toLowerCase(),
      subject: email.subject,
      text: email.text,
    });
  }

  async listTestEmails(to?: string): Promise<TestEmailRecord[]> {
    if (!to) return [...this.testEmails];
    const norm = to.trim().toLowerCase();
    return this.testEmails.filter((e) => e.to === norm);
  }

  async createUser(input: {
    email: string;
    passwordHash: string;
    displayName: string;
    confirmed: boolean;
  }): Promise<UserRecord> {
    const email = input.email.trim().toLowerCase();
    const userId = 'u_' + crypto.randomBytes(6).toString('hex');
    const rec: UserRecord = {
      userId,
      email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      rating: 1500,
      confirmed: input.confirmed,
    };
    this.users.set(userId, rec);
    this.usersByEmail.set(email, userId);
    return { ...rec };
  }

  async updateUnconfirmedUser(input: {
    userId: string;
    passwordHash: string;
    displayName: string;
  }): Promise<UserRecord> {
    const u = this.users.get(input.userId);
    if (!u) throw new Error('User not found');
    u.passwordHash = input.passwordHash;
    u.displayName = input.displayName;
    return { ...u };
  }

  async confirmUser(userId: string): Promise<void> {
    const u = this.users.get(userId);
    if (u) u.confirmed = true;
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const uid = this.usersByEmail.get(email.trim().toLowerCase());
    if (!uid) return null;
    const u = this.users.get(uid);
    return u ? { ...u } : null;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async createSession(userId: string): Promise<string> {
    const token = crypto.randomBytes(24).toString('hex');
    this.sessions.set(token, userId);
    return token;
  }

  async getUserBySessionToken(token: string): Promise<UserRecord | null> {
    const uid = this.sessions.get(token);
    if (!uid) return null;
    return this.getUserById(uid);
  }

  async updateUserPasswordAndInvalidateSessions(userId: string, passwordHash: string): Promise<void> {
    const u = this.users.get(userId);
    if (u) u.passwordHash = passwordHash;
    for (const [tok, uid] of this.sessions.entries()) {
      if (uid === userId) this.sessions.delete(tok);
    }
  }

  async createEmailCode(
    email: string,
    purpose: 'signup' | 'reset',
    code: string,
    expiresAt: Date,
  ): Promise<EmailCodeRecord> {
    const norm = email.trim().toLowerCase();
    for (const c of this.emailCodes) {
      if (c.email === norm && c.purpose === purpose && !c.used) {
        c.used = true;
      }
    }
    const rec: EmailCodeRecord = { email: norm, purpose, code, wrongTries: 0, used: false, expiresAt };
    this.emailCodes.push(rec);
    return { ...rec };
  }

  async verifyAndConsumeEmailCode(email: string, purpose: 'signup' | 'reset', code: string): Promise<boolean> {
    const norm = email.trim().toLowerCase();
    const now = Date.now();
    // Latest unused non-expired code with wrongTries < 5
    for (let i = this.emailCodes.length - 1; i >= 0; i--) {
      const c = this.emailCodes[i];
      if (c.email === norm && c.purpose === purpose && !c.used && c.expiresAt.getTime() > now && c.wrongTries < 5) {
        if (c.code === code) {
          c.used = true;
          return true;
        }
        c.wrongTries += 1;
        return false;
      }
    }
    return false;
  }

  async addInvitation(tableId: string, userId: string): Promise<void> {
    const key = `${tableId}:${userId}`;
    if (!this.invitations.has(key)) {
      this.invitations.set(key, { tableId, userId, createdAt: Date.now() });
    }
  }

  async isInvited(tableId: string, userId: string): Promise<boolean> {
    return this.invitations.has(`${tableId}:${userId}`);
  }

  async listInvitationsForUser(userId: string): Promise<InvitationItem[]> {
    const list: { item: InvitationItem; createdAt: number }[] = [];
    for (const inv of this.invitations.values()) {
      if (inv.userId !== userId) continue;
      const table = this.tables.get(inv.tableId);
      if (!table || !table.isPrivate || table.started || !table.creatorId) continue;
      const creator = this.users.get(table.creatorId);
      list.push({
        item: {
          tableId: table.tableId,
          creatorId: table.creatorId,
          creatorName: creator?.displayName ?? 'Player',
        },
        createdAt: inv.createdAt,
      });
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    return list.map((x) => x.item);
  }

  async recordInvitationEmail(senderUserId: string, recipientEmail: string, tableId: string): Promise<void> {
    this.invitationEmails.push({
      senderUserId,
      recipientEmail: recipientEmail.trim().toLowerCase(),
      tableId,
      sentAt: Date.now(),
    });
  }

  async countRecentInvitationEmails(senderUserId: string, windowMinutes: number): Promise<number> {
    const cutoff = Date.now() - windowMinutes * 60_000;
    return this.invitationEmails.filter((e) => e.senderUserId === senderUserId && e.sentAt > cutoff).length;
  }

  async createMatch(input: {
    matchId: string;
    tableId: string;
    rated: boolean;
    seats: [MatchSeatRecord, MatchSeatRecord, MatchSeatRecord, MatchSeatRecord];
  }): Promise<MatchRecord> {
    const rec: MatchRecord = {
      matchId: input.matchId,
      tableId: input.tableId,
      status: 'playing',
      winner: null,
      rated: input.rated,
      seats: input.seats,
      ratingChanges: [],
    };
    this.matches.set(input.matchId, rec);
    return { ...rec };
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const m = this.matches.get(matchId);
    return m ? { ...m } : null;
  }

  async finalizeMatch(matchId: string, winner: Team): Promise<MatchRecord | null> {
    const m = this.matches.get(matchId);
    if (!m) return null;
    if (m.status === 'finished') return { ...m };

    let changes: RatingChange[] = [];
    if (m.rated && m.seats.every((s) => s.kind === 'user' && s.userId)) {
      const inputs = m.seats.map((s) => {
        const u = this.users.get(s.userId!);
        return { userId: s.userId!, rating: u?.rating ?? 1500 };
      }) as [
        { userId: string; rating: number },
        { userId: string; rating: number },
        { userId: string; rating: number },
        { userId: string; rating: number },
      ];
      changes = computeMatchRatingChanges(inputs, winner);
      for (const ch of changes) {
        const u = this.users.get(ch.userId);
        if (u) u.rating = ch.after;
      }
    }

    m.status = 'finished';
    m.winner = winner;
    m.ratingChanges = changes;
    return { ...m };
  }
}
