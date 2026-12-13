import crypto from 'node:crypto';
import pg from 'pg';
import type { Seat, Team } from '../rules/index.js';
import { computeMatchRatingChanges, type RatingChange } from './ratings.js';
import type {
  EmailCodeRecord,
  InvitationItem,
  MatchRecord,
  MatchSeatRecord,
  ServerCopyRecord,
  TableRecord,
  TableStore,
  TestEmailRecord,
  UserRecord,
} from './store.js';

const { Pool } = pg;

const MIGRATION_LOCK_KEY = 84729104;

export class PostgresStore implements TableStore {
  private readonly pool: pg.Pool;
  public readonly maxPoolConnections: number;
  private initialized = false;

  constructor(databaseUrl: string, maxConnections = 10) {
    this.maxPoolConnections = Math.min(10, Math.max(1, maxConnections));
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: this.maxPoolConnections,
      idleTimeoutMillis: 30_000,
    });
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const client = await this.pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          display_name TEXT NOT NULL,
          rating INTEGER NOT NULL DEFAULT 1500,
          confirmed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

        CREATE TABLE IF NOT EXISTS email_codes (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL,
          purpose TEXT NOT NULL,
          code TEXT NOT NULL,
          wrong_tries INTEGER NOT NULL DEFAULT 0,
          used BOOLEAN NOT NULL DEFAULT FALSE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_email_codes_lookup ON email_codes(email, purpose, id DESC);

        CREATE TABLE IF NOT EXISTS server_copies (
          copy_name TEXT PRIMARY KEY,
          address TEXT NOT NULL,
          cpu DOUBLE PRECISION NOT NULL DEFAULT 0,
          memory DOUBLE PRECISION NOT NULL DEFAULT 0,
          tables_count INTEGER NOT NULL DEFAULT 0,
          stopping BOOLEAN NOT NULL DEFAULT FALSE,
          last_heartbeat TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS tables (
          table_id TEXT PRIMARY KEY,
          match_id TEXT NOT NULL,
          is_private BOOLEAN NOT NULL DEFAULT FALSE,
          is_test BOOLEAN NOT NULL DEFAULT FALSE,
          creator_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
          started BOOLEAN NOT NULL DEFAULT FALSE,
          ai_model TEXT,
          owner_copy TEXT,
          owner_epoch BIGINT NOT NULL DEFAULT 1,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE tables ADD COLUMN IF NOT EXISTS owner_copy TEXT;
        ALTER TABLE tables ADD COLUMN IF NOT EXISTS owner_epoch BIGINT NOT NULL DEFAULT 1;
        CREATE INDEX IF NOT EXISTS idx_tables_owner_copy ON tables(owner_copy);

        CREATE TABLE IF NOT EXISTS seat_tokens (
          token TEXT PRIMARY KEY,
          table_id TEXT NOT NULL REFERENCES tables(table_id) ON DELETE CASCADE,
          seat INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_seat_tokens_table_id ON seat_tokens(table_id);

        CREATE TABLE IF NOT EXISTS invitations (
          table_id TEXT NOT NULL REFERENCES tables(table_id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (table_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_invitations_user_id ON invitations(user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS invitation_emails (
          id SERIAL PRIMARY KEY,
          sender_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          recipient_email TEXT NOT NULL,
          table_id TEXT NOT NULL,
          sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_invitation_emails_sender ON invitation_emails(sender_user_id, sent_at DESC);

        CREATE TABLE IF NOT EXISTS test_emails (
          id SERIAL PRIMARY KEY,
          recipient TEXT NOT NULL,
          subject TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_test_emails_recipient ON test_emails(recipient, id ASC);

        CREATE TABLE IF NOT EXISTS matches (
          match_id TEXT PRIMARY KEY,
          table_id TEXT NOT NULL REFERENCES tables(table_id) ON DELETE CASCADE,
          status TEXT NOT NULL,
          winner INTEGER,
          rated BOOLEAN NOT NULL,
          seats JSONB NOT NULL,
          rating_changes JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          finished_at TIMESTAMPTZ
        );
      `);
      this.initialized = true;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => {});
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  // --- Tables ---

  private serializeTable(table: TableRecord): string {
    const plain = {
      ...table,
      state: {
        ...table.state,
        passedSinceTop: Array.from(table.state.passedSinceTop ?? []),
        pendingTributeCards: Array.from(table.state.pendingTributeCards?.entries() ?? []),
      },
    };
    return JSON.stringify(plain);
  }

  private deserializeTable(raw: any, ownerCopy?: string | null, ownerEpoch?: number | string | null): TableRecord {
    const passed = Array.isArray(raw?.state?.passedSinceTop) ? raw.state.passedSinceTop : [];
    const pendingTrib = Array.isArray(raw?.state?.pendingTributeCards) ? raw.state.pendingTributeCards : [];
    const table = {
      ...raw,
      roomVoice: Boolean(raw.roomVoice),
      state: {
        ...raw.state,
        passedSinceTop: new Set<Seat>(passed),
        pendingTributeCards: new Map<Seat, any>(pendingTrib),
      },
    } as TableRecord;
    if (ownerCopy !== undefined) {
      table.ownerCopy = ownerCopy;
    }
    if (ownerEpoch !== undefined && ownerEpoch !== null) {
      table.ownerEpoch = Number(ownerEpoch);
    }
    return table;
  }

  async saveTable(table: TableRecord, expectedEpoch?: number): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ownerCopy = table.ownerCopy ?? null;
      const ownerEpoch = table.ownerEpoch ?? 1;
      let res: pg.QueryResult;
      if (expectedEpoch !== undefined) {
        res = await client.query(
          `
          INSERT INTO tables (table_id, match_id, is_private, is_test, creator_id, started, ai_model, owner_copy, owner_epoch, data, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())
          ON CONFLICT (table_id) DO UPDATE SET
            match_id = EXCLUDED.match_id,
            is_private = EXCLUDED.is_private,
            is_test = EXCLUDED.is_test,
            creator_id = EXCLUDED.creator_id,
            started = EXCLUDED.started,
            ai_model = EXCLUDED.ai_model,
            owner_copy = EXCLUDED.owner_copy,
            owner_epoch = EXCLUDED.owner_epoch,
            data = EXCLUDED.data,
            updated_at = NOW()
          WHERE tables.owner_copy IS NOT DISTINCT FROM $8 AND tables.owner_epoch = $11
          RETURNING table_id
          `,
          [
            table.tableId,
            table.matchId,
            table.isPrivate,
            table.isTest,
            table.creatorId,
            table.started,
            table.aiModel,
            ownerCopy,
            ownerEpoch,
            this.serializeTable(table),
            expectedEpoch,
          ],
        );
        if (res.rowCount === 0) {
          await client.query('ROLLBACK');
          return false;
        }
      } else {
        await client.query(
          `
          INSERT INTO tables (table_id, match_id, is_private, is_test, creator_id, started, ai_model, owner_copy, owner_epoch, data, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())
          ON CONFLICT (table_id) DO UPDATE SET
            match_id = EXCLUDED.match_id,
            is_private = EXCLUDED.is_private,
            is_test = EXCLUDED.is_test,
            creator_id = EXCLUDED.creator_id,
            started = EXCLUDED.started,
            ai_model = EXCLUDED.ai_model,
            owner_copy = EXCLUDED.owner_copy,
            owner_epoch = EXCLUDED.owner_epoch,
            data = EXCLUDED.data,
            updated_at = NOW()
          `,
          [
            table.tableId,
            table.matchId,
            table.isPrivate,
            table.isTest,
            table.creatorId,
            table.started,
            table.aiModel,
            ownerCopy,
            ownerEpoch,
            this.serializeTable(table),
          ],
        );
      }

      for (const s of table.seats) {
        if (s.token) {
          await client.query(
            `
            INSERT INTO seat_tokens (token, table_id, seat)
            VALUES ($1, $2, $3)
            ON CONFLICT (token) DO UPDATE SET table_id = EXCLUDED.table_id, seat = EXCLUDED.seat
            `,
            [s.token, table.tableId, s.seat],
          );
        }
      }
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getTable(tableId: string): Promise<TableRecord | null> {
    const res = await this.pool.query(
      'SELECT data, owner_copy, owner_epoch FROM tables WHERE table_id = $1',
      [tableId],
    );
    if (res.rows.length === 0) return null;
    return this.deserializeTable(res.rows[0].data, res.rows[0].owner_copy, res.rows[0].owner_epoch);
  }

  async getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null> {
    const res = await this.pool.query(
      `
      SELECT t.data, t.owner_copy, t.owner_epoch, st.seat
      FROM seat_tokens st
      JOIN tables t ON t.table_id = st.table_id
      WHERE st.token = $1
      `,
      [token],
    );
    if (res.rows.length === 0) return null;
    return {
      table: this.deserializeTable(res.rows[0].data, res.rows[0].owner_copy, res.rows[0].owner_epoch),
      seat: res.rows[0].seat as Seat,
    };
  }

  async getTableOwner(tableId: string): Promise<{ ownerCopy: string | null; ownerEpoch: number } | null> {
    const res = await this.pool.query(
      'SELECT owner_copy, owner_epoch FROM tables WHERE table_id = $1',
      [tableId],
    );
    if (res.rows.length === 0) return null;
    return {
      ownerCopy: res.rows[0].owner_copy ?? null,
      ownerEpoch: Number(res.rows[0].owner_epoch ?? 1),
    };
  }

  async listTables(): Promise<TableRecord[]> {
    const res = await this.pool.query('SELECT data, owner_copy, owner_epoch FROM tables');
    return res.rows.map((r) => this.deserializeTable(r.data, r.owner_copy, r.owner_epoch));
  }

  // --- Cluster Coordination (Group 3) ---

  private mapCopy(row: any): ServerCopyRecord {
    return {
      copyName: row.copy_name,
      address: row.address,
      cpu: Number(row.cpu),
      memory: Number(row.memory),
      tablesCount: Number(row.tables_count),
      stopping: Boolean(row.stopping),
      lastHeartbeat: new Date(row.last_heartbeat),
    };
  }

  async upsertCopyHeartbeat(input: {
    copyName: string;
    address: string;
    cpu: number;
    memory: number;
    tablesCount: number;
    stopping: boolean;
  }): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO server_copies (copy_name, address, cpu, memory, tables_count, stopping, last_heartbeat)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (copy_name) DO UPDATE SET
        address = EXCLUDED.address,
        cpu = EXCLUDED.cpu,
        memory = EXCLUDED.memory,
        tables_count = EXCLUDED.tables_count,
        stopping = EXCLUDED.stopping,
        last_heartbeat = NOW()
      `,
      [input.copyName, input.address, input.cpu, input.memory, input.tablesCount, input.stopping],
    );
  }

  async markCopyStopping(copyName: string): Promise<void> {
    await this.pool.query('UPDATE server_copies SET stopping = TRUE WHERE copy_name = $1', [copyName]);
  }

  async listActiveCopies(leaseTimeoutMs: number): Promise<ServerCopyRecord[]> {
    const res = await this.pool.query(
      `
      SELECT copy_name, address, cpu, memory, tables_count, stopping, last_heartbeat
      FROM server_copies
      WHERE stopping = FALSE
        AND last_heartbeat > NOW() - ($1 * INTERVAL '1 millisecond')
      ORDER BY copy_name ASC
      `,
      [leaseTimeoutMs],
    );
    return res.rows.map((r) => this.mapCopy(r));
  }

  async getCopy(copyName: string): Promise<ServerCopyRecord | null> {
    const res = await this.pool.query(
      `
      SELECT copy_name, address, cpu, memory, tables_count, stopping, last_heartbeat
      FROM server_copies
      WHERE copy_name = $1
      `,
      [copyName],
    );
    if (res.rows.length === 0) return null;
    return this.mapCopy(res.rows[0]);
  }

  async pickPlacementCopy(leaseTimeoutMs: number, busyThreshold = 0.8): Promise<ServerCopyRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `
        SELECT copy_name, address, cpu, memory, tables_count, stopping, last_heartbeat
        FROM server_copies
        WHERE stopping = FALSE
          AND last_heartbeat > NOW() - ($1 * INTERVAL '1 millisecond')
          AND cpu <= $2
          AND memory <= $2
        ORDER BY tables_count ASC, copy_name ASC
        LIMIT 1
        FOR UPDATE
        `,
        [leaseTimeoutMs, busyThreshold],
      );
      if (res.rows.length === 0) {
        await client.query('COMMIT');
        return null;
      }
      const chosen = this.mapCopy(res.rows[0]);
      await client.query(
        'UPDATE server_copies SET tables_count = tables_count + 1 WHERE copy_name = $1',
        [chosen.copyName],
      );
      await client.query('COMMIT');
      return chosen;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async releaseOwnedTables(copyName: string): Promise<void> {
    await this.pool.query('UPDATE tables SET owner_copy = NULL WHERE owner_copy = $1', [copyName]);
  }

  async claimOrphanedTables(copyName: string, leaseTimeoutMs: number, limit = 100): Promise<TableRecord[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `
        WITH candidates AS (
          SELECT t.table_id
          FROM tables t
          LEFT JOIN server_copies c ON c.copy_name = t.owner_copy
          WHERE (t.data->'state'->>'phase') IS DISTINCT FROM 'matchOver'
            AND (
              t.owner_copy IS NULL
              OR (
                t.owner_copy <> $1
                AND (
                  c.copy_name IS NULL
                  OR c.stopping = TRUE
                  OR c.last_heartbeat <= NOW() - ($2 * INTERVAL '1 millisecond')
                )
              )
            )
          ORDER BY t.updated_at DESC
          LIMIT $3
          FOR UPDATE OF t SKIP LOCKED
        )
        UPDATE tables t
        SET owner_copy = $1,
            owner_epoch = t.owner_epoch + 1,
            updated_at = NOW()
        FROM candidates
        WHERE t.table_id = candidates.table_id
        RETURNING t.data, t.owner_copy, t.owner_epoch
        `,
        [copyName, leaseTimeoutMs, limit],
      );
      await client.query('COMMIT');
      return res.rows.map((r) => this.deserializeTable(r.data, r.owner_copy, r.owner_epoch));
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async claimTable(tableId: string, copyName: string, leaseTimeoutMs: number): Promise<TableRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `
        SELECT t.data, t.owner_copy, t.owner_epoch, c.stopping, c.last_heartbeat,
               (c.copy_name IS NOT NULL AND c.stopping = FALSE AND c.last_heartbeat > NOW() - ($2 * INTERVAL '1 millisecond')) AS owner_alive
        FROM tables t
        LEFT JOIN server_copies c ON c.copy_name = t.owner_copy
        WHERE t.table_id = $1
        FOR UPDATE OF t
        `,
        [tableId, leaseTimeoutMs],
      );
      if (res.rows.length === 0) {
        await client.query('COMMIT');
        return null;
      }
      const row = res.rows[0];
      if (row.owner_copy === copyName) {
        await client.query('COMMIT');
        return this.deserializeTable(row.data, row.owner_copy, row.owner_epoch);
      }
      if (row.owner_alive) {
        await client.query('COMMIT');
        return null;
      }
      const upd = await client.query(
        `
        UPDATE tables
        SET owner_copy = $2, owner_epoch = owner_epoch + 1, updated_at = NOW()
        WHERE table_id = $1
        RETURNING data, owner_copy, owner_epoch
        `,
        [tableId, copyName],
      );
      await client.query('COMMIT');
      return this.deserializeTable(upd.rows[0].data, upd.rows[0].owner_copy, upd.rows[0].owner_epoch);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async recordTestEmail(email: TestEmailRecord): Promise<void> {
    await this.pool.query(
      'INSERT INTO test_emails (recipient, subject, text) VALUES ($1, $2, $3)',
      [email.to.trim().toLowerCase(), email.subject, email.text],
    );
  }

  async listTestEmails(to?: string): Promise<TestEmailRecord[]> {
    if (to) {
      const res = await this.pool.query(
        'SELECT recipient, subject, text FROM test_emails WHERE recipient = $1 ORDER BY id ASC',
        [to.trim().toLowerCase()],
      );
      return res.rows.map((r) => ({ to: r.recipient, subject: r.subject, text: r.text }));
    }
    const res = await this.pool.query('SELECT recipient, subject, text FROM test_emails ORDER BY id ASC');
    return res.rows.map((r) => ({ to: r.recipient, subject: r.subject, text: r.text }));
  }

  // --- Users & Sessions ---

  private mapUser(row: any): UserRecord {
    return {
      userId: row.user_id,
      email: row.email,
      passwordHash: row.password_hash,
      displayName: row.display_name,
      rating: Number(row.rating),
      confirmed: Boolean(row.confirmed),
    };
  }

  async createUser(input: {
    email: string;
    passwordHash: string;
    displayName: string;
    confirmed: boolean;
  }): Promise<UserRecord> {
    const userId = 'u_' + crypto.randomBytes(6).toString('hex');
    const email = input.email.trim().toLowerCase();
    const res = await this.pool.query(
      `
      INSERT INTO users (user_id, email, password_hash, display_name, rating, confirmed)
      VALUES ($1, $2, $3, $4, 1500, $5)
      RETURNING user_id, email, password_hash, display_name, rating, confirmed
      `,
      [userId, email, input.passwordHash, input.displayName, input.confirmed],
    );
    return this.mapUser(res.rows[0]);
  }

  async updateUnconfirmedUser(input: {
    userId: string;
    passwordHash: string;
    displayName: string;
  }): Promise<UserRecord> {
    const res = await this.pool.query(
      `
      UPDATE users
      SET password_hash = $2, display_name = $3
      WHERE user_id = $1 AND confirmed = FALSE
      RETURNING user_id, email, password_hash, display_name, rating, confirmed
      `,
      [input.userId, input.passwordHash, input.displayName],
    );
    if (res.rows.length === 0) throw new Error('Unconfirmed user not found');
    return this.mapUser(res.rows[0]);
  }

  async confirmUser(userId: string): Promise<void> {
    await this.pool.query('UPDATE users SET confirmed = TRUE WHERE user_id = $1', [userId]);
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      'SELECT user_id, email, password_hash, display_name, rating, confirmed FROM users WHERE email = $1',
      [email.trim().toLowerCase()],
    );
    if (res.rows.length === 0) return null;
    return this.mapUser(res.rows[0]);
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      'SELECT user_id, email, password_hash, display_name, rating, confirmed FROM users WHERE user_id = $1',
      [userId],
    );
    if (res.rows.length === 0) return null;
    return this.mapUser(res.rows[0]);
  }

  async createSession(userId: string): Promise<string> {
    const token = crypto.randomBytes(24).toString('hex');
    await this.pool.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, userId]);
    return token;
  }

  async getUserBySessionToken(token: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      `
      SELECT u.user_id, u.email, u.password_hash, u.display_name, u.rating, u.confirmed
      FROM sessions s
      JOIN users u ON u.user_id = s.user_id
      WHERE s.token = $1
      `,
      [token],
    );
    if (res.rows.length === 0) return null;
    return this.mapUser(res.rows[0]);
  }

  async updateUserPasswordAndInvalidateSessions(userId: string, passwordHash: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, passwordHash]);
      await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // --- Email Codes ---

  async createEmailCode(
    email: string,
    purpose: 'signup' | 'reset',
    code: string,
    expiresAt: Date,
  ): Promise<EmailCodeRecord> {
    const norm = email.trim().toLowerCase();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE email_codes SET used = TRUE WHERE email = $1 AND purpose = $2 AND used = FALSE',
        [norm, purpose],
      );
      const res = await client.query(
        `
        INSERT INTO email_codes (email, purpose, code, expires_at)
        VALUES ($1, $2, $3, $4)
        RETURNING email, purpose, code, wrong_tries, used, expires_at
        `,
        [norm, purpose, code, expiresAt],
      );
      await client.query('COMMIT');
      const r = res.rows[0];
      return {
        email: r.email,
        purpose: r.purpose,
        code: r.code,
        wrongTries: Number(r.wrong_tries),
        used: Boolean(r.used),
        expiresAt: new Date(r.expires_at),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async verifyAndConsumeEmailCode(email: string, purpose: 'signup' | 'reset', code: string): Promise<boolean> {
    const norm = email.trim().toLowerCase();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `
        SELECT id, code, wrong_tries
        FROM email_codes
        WHERE email = $1 AND purpose = $2 AND used = FALSE AND expires_at > NOW() AND wrong_tries < 5
        ORDER BY id DESC
        LIMIT 1
        FOR UPDATE
        `,
        [norm, purpose],
      );
      if (res.rows.length === 0) {
        await client.query('COMMIT');
        return false;
      }
      const row = res.rows[0];
      if (row.code === code) {
        await client.query('UPDATE email_codes SET used = TRUE WHERE id = $1', [row.id]);
        await client.query('COMMIT');
        return true;
      }
      await client.query('UPDATE email_codes SET wrong_tries = wrong_tries + 1 WHERE id = $1', [row.id]);
      await client.query('COMMIT');
      return false;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // --- Invitations & Rate Limiting ---

  async addInvitation(tableId: string, userId: string): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO invitations (table_id, user_id)
      VALUES ($1, $2)
      ON CONFLICT (table_id, user_id) DO NOTHING
      `,
      [tableId, userId],
    );
  }

  async isInvited(tableId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      'SELECT 1 FROM invitations WHERE table_id = $1 AND user_id = $2 LIMIT 1',
      [tableId, userId],
    );
    return res.rows.length > 0;
  }

  async listInvitationsForUser(userId: string): Promise<InvitationItem[]> {
    const res = await this.pool.query(
      `
      SELECT i.table_id, t.creator_id, u.display_name AS creator_name
      FROM invitations i
      JOIN tables t ON t.table_id = i.table_id
      JOIN users u ON u.user_id = t.creator_id
      WHERE i.user_id = $1 AND t.is_private = TRUE AND t.started = FALSE
      ORDER BY i.created_at DESC
      `,
      [userId],
    );
    return res.rows.map((r) => ({
      tableId: r.table_id,
      creatorId: r.creator_id,
      creatorName: r.creator_name,
    }));
  }

  async recordInvitationEmail(senderUserId: string, recipientEmail: string, tableId: string): Promise<void> {
    await this.pool.query(
      `
      INSERT INTO invitation_emails (sender_user_id, recipient_email, table_id)
      VALUES ($1, $2, $3)
      `,
      [senderUserId, recipientEmail.trim().toLowerCase(), tableId],
    );
  }

  async countRecentInvitationEmails(senderUserId: string, windowMinutes: number): Promise<number> {
    const res = await this.pool.query(
      `
      SELECT COUNT(*)::int AS cnt
      FROM invitation_emails
      WHERE sender_user_id = $1 AND sent_at > NOW() - ($2 * INTERVAL '1 minute')
      `,
      [senderUserId, windowMinutes],
    );
    return Number(res.rows[0]?.cnt ?? 0);
  }

  // --- Matches & Ratings ---

  private mapMatch(row: any): MatchRecord {
    return {
      matchId: row.match_id,
      tableId: row.table_id,
      status: row.status,
      winner: row.winner === null || row.winner === undefined ? null : (Number(row.winner) as Team),
      rated: Boolean(row.rated),
      seats: row.seats,
      ratingChanges: row.rating_changes ?? [],
    };
  }

  async createMatch(input: {
    matchId: string;
    tableId: string;
    rated: boolean;
    seats: [MatchSeatRecord, MatchSeatRecord, MatchSeatRecord, MatchSeatRecord];
  }): Promise<MatchRecord> {
    const res = await this.pool.query(
      `
      INSERT INTO matches (match_id, table_id, status, winner, rated, seats, rating_changes)
      VALUES ($1, $2, 'playing', NULL, $3, $4::jsonb, '[]'::jsonb)
      ON CONFLICT (match_id) DO UPDATE SET
        rated = EXCLUDED.rated,
        seats = EXCLUDED.seats
      RETURNING match_id, table_id, status, winner, rated, seats, rating_changes
      `,
      [input.matchId, input.tableId, input.rated, JSON.stringify(input.seats)],
    );
    return this.mapMatch(res.rows[0]);
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const res = await this.pool.query(
      'SELECT match_id, table_id, status, winner, rated, seats, rating_changes FROM matches WHERE match_id = $1',
      [matchId],
    );
    if (res.rows.length === 0) return null;
    return this.mapMatch(res.rows[0]);
  }

  async finalizeMatch(matchId: string, winner: Team): Promise<MatchRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        'SELECT match_id, table_id, status, winner, rated, seats, rating_changes FROM matches WHERE match_id = $1 FOR UPDATE',
        [matchId],
      );
      if (res.rows.length === 0) {
        await client.query('COMMIT');
        return null;
      }
      const match = this.mapMatch(res.rows[0]);
      if (match.status === 'finished') {
        await client.query('COMMIT');
        return match;
      }

      let changes: RatingChange[] = [];
      if (match.rated && match.seats.every((s) => s.kind === 'user' && s.userId)) {
        const userIds = match.seats.map((s) => s.userId!);
        const uRes = await client.query(
          'SELECT user_id, rating FROM users WHERE user_id = ANY($1::text[]) FOR UPDATE',
          [userIds],
        );
        const ratingMap = new Map<string, number>();
        for (const r of uRes.rows) {
          ratingMap.set(r.user_id, Number(r.rating));
        }
        const inputs = userIds.map((uid) => ({
          userId: uid,
          rating: ratingMap.get(uid) ?? 1500,
        })) as [
          { userId: string; rating: number },
          { userId: string; rating: number },
          { userId: string; rating: number },
          { userId: string; rating: number },
        ];
        changes = computeMatchRatingChanges(inputs, winner);
        for (const ch of changes) {
          await client.query('UPDATE users SET rating = $2 WHERE user_id = $1', [ch.userId, ch.after]);
        }
      }

      const upd = await client.query(
        `
        UPDATE matches
        SET status = 'finished', winner = $2, rating_changes = $3::jsonb, finished_at = NOW()
        WHERE match_id = $1
        RETURNING match_id, table_id, status, winner, rated, seats, rating_changes
        `,
        [matchId, winner, JSON.stringify(changes)],
      );
      await client.query('COMMIT');
      return this.mapMatch(upd.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
