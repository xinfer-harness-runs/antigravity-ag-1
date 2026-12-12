import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer } from 'ws';
import { isValidCardCode, RANKS, type CardCode, type Rank, type Seat, type Team } from '../rules/index.js';
import { MemoryTableStore, type TableStore, type UserRecord } from './store.js';
import { PostgresStore } from './pgStore.js';
import { TableManager } from './tableManager.js';
import { hashPassword, verifyPassword, generateSixDigitCode } from './auth.js';
import { createEmailService } from './email.js';
import { createTurnstileVerifier } from './turnstile.js';
import type { ModelPlayerOptions } from './aiPlayer.js';
import { VoiceRelayManager } from './voiceRelay.js';
import { ResourceMonitor, type ResourceLoad } from './metrics.js';

export interface ServerOptions {
  port?: number;
  copyName?: string;
  internalAddress?: string;
  testMode?: boolean;
  buildLabel?: string;
  databaseUrl?: string;
  store?: TableStore;
  clientDistDir?: string;
  aiModel?: string;
  modelPlayerOptions?: ModelPlayerOptions;
  emailProvider?: string;
  smtpUrl?: string;
  emailFrom?: string;
  turnstileSiteKey?: string;
  turnstileSecretKey?: string;
  turnstileVerifyUrl?: string;
  turnstileVerifyFn?: (token: string) => Promise<boolean>;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  leaseTimeoutMs?: number;
  loadOverride?: ResourceLoad | null;
}

export interface ServerInstance {
  port: number;
  copyName: string;
  server: http.Server;
  manager: TableManager;
  store: TableStore;
  resourceMonitor: ResourceMonitor;
  markStopping: () => void;
  close: () => Promise<void>;
}

const INVITE_LIMIT_PER_HOUR = 16;
const CODE_EXPIRY_MS = 10 * 60_000;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

function paramStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

function asyncRoute(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };
}

export async function createServerInstance(options: ServerOptions = {}): Promise<ServerInstance> {
  const testMode = options.testMode ?? process.env.TEST_MODE === '1';
  const buildLabel = options.buildLabel ?? process.env.BUILD_LABEL ?? '';
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL ?? '';
  const ownsStore = !options.store;
  const store: TableStore =
    options.store ?? (databaseUrl ? new PostgresStore(databaseUrl, 10) : new MemoryTableStore());

  await store.init();

  const copyName = options.copyName || process.env.COPY_NAME || os.hostname() || `copy-${process.pid}`;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 2000;
  const leaseTimeoutMs = options.leaseTimeoutMs ?? 6000;
  const resourceMonitor = new ResourceMonitor({ initialOverride: options.loadOverride });

  const emailService = createEmailService({
    provider: options.emailProvider,
    smtpUrl: options.smtpUrl,
    emailFrom: options.emailFrom,
    store,
  });

  const turnstile = createTurnstileVerifier({
    siteKey: options.turnstileSiteKey,
    secretKey: options.turnstileSecretKey,
    verifyUrl: options.turnstileVerifyUrl,
    verifyFn: options.turnstileVerifyFn,
  });

  const voiceRelay = new VoiceRelayManager({
    pingIntervalMs: options.pingIntervalMs,
    pongTimeoutMs: options.pongTimeoutMs,
  });

  const manager = new TableManager(store, {
    copyName,
    leaseTimeoutMs,
    onEvictTable: (tableId) => voiceRelay.closeTable(tableId),
    defaultAiModel: options.aiModel,
    modelPlayerOptions: options.modelPlayerOptions,
    pingIntervalMs: options.pingIntervalMs,
    pongTimeoutMs: options.pongTimeoutMs,
  });

  let stopping = false;

  async function forwardHttpRequest(
    targetAddress: string,
    req: Request,
    res: Response,
    extraHeaders: Record<string, string>,
  ): Promise<boolean> {
    try {
      const headers: Record<string, string> = {
        ...extraHeaders,
      };
      if (req.headers.authorization) {
        headers.authorization = req.headers.authorization;
      }
      if (req.headers['content-type']) {
        headers['content-type'] = req.headers['content-type'];
      }
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const upstreamRes = await fetch(`${targetAddress}${req.originalUrl}`, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
        signal: AbortSignal.timeout(5000),
      });
      const text = await upstreamRes.text();
      const ct = upstreamRes.headers.get('content-type');
      if (ct) res.setHeader('content-type', ct);
      res.status(upstreamRes.status).send(text);
      return true;
    } catch {
      return false;
    }
  }

  async function routeTableCreation(req: Request, res: Response): Promise<boolean> {
    if (req.headers['x-guandan-placed'] === '1') {
      return false;
    }
    const target = await store.pickPlacementCopy(leaseTimeoutMs, 0.8);
    if (!target) {
      res.status(503).json({
        error: 'busy',
        message: 'All servers are currently busy. Please try again shortly.',
      });
      return true;
    }
    if (target.copyName === copyName) {
      return false;
    }
    const forwarded = await forwardHttpRequest(target.address, req, res, { 'x-guandan-placed': '1' });
    if (forwarded) return true;

    // Target copy became unreachable; fall back to local if this copy is not busy
    const load = resourceMonitor.getLoad();
    if (!stopping && load.cpu <= 0.8 && load.memory <= 0.8) {
      return false;
    }
    res.status(503).json({
      error: 'busy',
      message: 'All servers are currently busy. Please try again shortly.',
    });
    return true;
  }

  async function routeToTableOwner(tableId: string, req: Request, res: Response): Promise<boolean> {
    if (manager.getOwnedTable(tableId)) {
      return false;
    }
    if (req.headers['x-guandan-forwarded'] === '1') {
      const claimed = await store.claimTable(tableId, copyName, leaseTimeoutMs);
      if (claimed) await manager.adoptTable(claimed);
      return false;
    }
    const owner = await store.getTableOwner(tableId);
    if (!owner) return false;
    if (owner.ownerCopy && owner.ownerCopy !== copyName) {
      const copy = await store.getCopy(owner.ownerCopy);
      if (copy && !copy.stopping && Date.now() - copy.lastHeartbeat.getTime() < leaseTimeoutMs) {
        const forwarded = await forwardHttpRequest(copy.address, req, res, { 'x-guandan-forwarded': '1' });
        if (forwarded) return true;
      }
    }
    const claimed = await store.claimTable(tableId, copyName, leaseTimeoutMs);
    if (claimed) {
      await manager.adoptTable(claimed);
    }
    return false;
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    const load = resourceMonitor.getLoad();
    const tables = manager.getOwnedTableCount();
    if (stopping) {
      res.status(503).json({ ok: false, copy: copyName, cpu: load.cpu, memory: load.memory, tables });
      return;
    }
    res.status(200).json({ ok: true, copy: copyName, cpu: load.cpu, memory: load.memory, tables });
  });

  app.get('/api/config', (_req, res) => {
    res.status(200).json({ buildLabel });
  });

  app.get('/api/auth/config', (_req, res) => {
    res.status(200).json({
      emailEnabled: emailService.enabled,
      turnstileSiteKey: turnstile.siteKey,
    });
  });

  async function requireAuth(req: Request, res: Response): Promise<UserRecord | null> {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    const user = await store.getUserBySessionToken(token);
    if (!user || !user.confirmed) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    return user;
  }

  // --- Accounts & Auth (Section 4.4) ---

  app.post(
    '/api/signup',
    asyncRoute(async (req, res) => {
      if (turnstile.enabled) {
        const ok = await turnstile.verify(req.body?.turnstileToken);
        if (!ok) {
          res.status(403).json({ error: 'Turnstile verification failed' });
          return;
        }
      }

      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (!rawEmail || !rawEmail.includes('@') || !displayName || password.length < 8) {
        res.status(400).json({ error: 'Valid email, displayName, and password (at least 8 characters) are required' });
        return;
      }

      const existing = await store.getUserByEmail(rawEmail);
      if (existing && existing.confirmed) {
        res.status(409).json({ error: 'Email is already taken' });
        return;
      }

      const passwordHash = await hashPassword(password);
      let user: UserRecord;
      if (existing && !existing.confirmed) {
        user = await store.updateUnconfirmedUser({
          userId: existing.userId,
          passwordHash,
          displayName,
        });
        if (!emailService.enabled) {
          await store.confirmUser(user.userId);
        }
      } else {
        try {
          user = await store.createUser({
            email: rawEmail,
            passwordHash,
            displayName,
            confirmed: !emailService.enabled,
          });
        } catch (err: any) {
          if (err?.code === '23505') {
            res.status(409).json({ error: 'Email is already taken' });
            return;
          }
          throw err;
        }
      }

      if (emailService.enabled) {
        const code = generateSixDigitCode();
        await store.createEmailCode(rawEmail, 'signup', code, new Date(Date.now() + CODE_EXPIRY_MS));
        await emailService.send({
          to: rawEmail,
          subject: 'Guandan sign-up verification code',
          text: `Your Guandan verification code is ${code}. It expires in 10 minutes.`,
        });
      }

      res.status(201).json({ userId: user.userId });
    }),
  );

  app.post(
    '/api/signup/confirm',
    asyncRoute(async (req, res) => {
      if (!emailService.enabled) {
        res.status(404).json({ error: 'Email provider not configured' });
        return;
      }
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!rawEmail || !code) {
        res.status(400).json({ error: 'Email and code are required' });
        return;
      }
      const user = await store.getUserByEmail(rawEmail);
      if (!user) {
        res.status(400).json({ error: 'Invalid code' });
        return;
      }
      const ok = await store.verifyAndConsumeEmailCode(rawEmail, 'signup', code);
      if (!ok) {
        res.status(400).json({ error: 'Invalid, expired, or used code' });
        return;
      }
      await store.confirmUser(user.userId);
      res.status(200).json({ ok: true });
    }),
  );

  app.post(
    '/api/signin',
    asyncRoute(async (req, res) => {
      if (turnstile.enabled) {
        const ok = await turnstile.verify(req.body?.turnstileToken);
        if (!ok) {
          res.status(403).json({ error: 'Turnstile verification failed' });
          return;
        }
      }

      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!rawEmail || !password) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const user = await store.getUserByEmail(rawEmail);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      if (!user.confirmed) {
        res.status(403).json({ error: 'Account is not confirmed' });
        return;
      }

      const token = await store.createSession(user.userId);
      res.status(200).json({ token, userId: user.userId });
    }),
  );

  app.post(
    '/api/password/forgot',
    asyncRoute(async (req, res) => {
      if (!emailService.enabled) {
        res.status(404).json({ error: 'Email provider not configured' });
        return;
      }
      if (turnstile.enabled) {
        const ok = await turnstile.verify(req.body?.turnstileToken);
        if (!ok) {
          res.status(403).json({ error: 'Turnstile verification failed' });
          return;
        }
      }

      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (rawEmail) {
        const user = await store.getUserByEmail(rawEmail);
        if (user) {
          const code = generateSixDigitCode();
          await store.createEmailCode(rawEmail, 'reset', code, new Date(Date.now() + CODE_EXPIRY_MS));
          await emailService.send({
            to: rawEmail,
            subject: 'Guandan password reset code',
            text: `Your Guandan password reset code is ${code}. It expires in 10 minutes.`,
          });
        }
      }
      // R37: Answer the same whether or not the email belongs to an account
      res.status(200).json({ ok: true });
    }),
  );

  app.post(
    '/api/password/reset',
    asyncRoute(async (req, res) => {
      if (!emailService.enabled) {
        res.status(404).json({ error: 'Email provider not configured' });
        return;
      }
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!rawEmail || !code || password.length < 8) {
        res.status(400).json({ error: 'Valid email, code, and password (at least 8 characters) are required' });
        return;
      }
      const user = await store.getUserByEmail(rawEmail);
      if (!user) {
        res.status(400).json({ error: 'Invalid code' });
        return;
      }
      const ok = await store.verifyAndConsumeEmailCode(rawEmail, 'reset', code);
      if (!ok) {
        res.status(400).json({ error: 'Invalid, expired, or used code' });
        return;
      }
      const newHash = await hashPassword(password);
      await store.updateUserPasswordAndInvalidateSessions(user.userId, newHash);
      res.status(200).json({ ok: true });
    }),
  );

  app.get(
    '/api/me',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      res.status(200).json({
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
        rating: user.rating,
      });
    }),
  );

  // --- Tables, Invitations, Matches, Users (Section 4.4) ---

  app.post(
    '/api/tables',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      if (await routeTableCreation(req, res)) return;

      const isPrivate = req.body?.private !== false;
      if (isPrivate) {
        const roomVoice = req.body?.roomVoice !== false;
        const table = await manager.createTable({
          seats: [{ userId: user.userId }, 'empty', 'empty', 'empty'],
          displayNames: [user.displayName, '', '', ''],
          clockSeconds: 30,
          botDelayMs: 600,
          isTest: false,
          isPrivate: true,
          roomVoice,
          creatorId: user.userId,
        });
        res.status(201).json({
          tableId: table.tableId,
          seat: 0,
          seatToken: table.seats[0].token,
        });
        return;
      }

      // Signed-in start a table with three bots (R54: never has room voice)
      const table = await manager.createTable({
        seats: [{ userId: user.userId }, 'bot', 'bot', 'bot'],
        displayNames: [user.displayName, 'Bot 2', 'Bot 3', 'Bot 4'],
        clockSeconds: 30,
        botDelayMs: 600,
        isTest: false,
        isPrivate: false,
        roomVoice: false,
        creatorId: user.userId,
      });
      await manager.startNextHand(table.tableId);
      res.status(201).json({
        tableId: table.tableId,
        matchId: table.matchId,
        seat: 0,
        seatToken: table.seats[0].token,
      });
    }),
  );

  app.get(
    '/api/tables/:id',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const table = await manager.getTable(paramStr(req.params.id));
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      const seated = table.seats.find((s) => s.userId === user.userId) ?? null;
      const isCreator = table.creatorId === user.userId;
      const invited = isCreator || Boolean(seated) || (await store.isInvited(table.tableId, user.userId));
      if (table.isPrivate && !invited) {
        res.status(403).json({ error: 'Not invited to this private table' });
        return;
      }
      res.status(200).json({
        tableId: table.tableId,
        matchId: table.matchId,
        isPrivate: table.isPrivate,
        roomVoice: table.roomVoice,
        creatorId: table.creatorId,
        started: table.started,
        seats: table.seats.map((s) => ({
          seat: s.seat,
          kind: s.kind,
          userId: s.userId,
          displayName: s.displayName,
        })),
        mySeat: seated ? seated.seat : null,
        mySeatToken: seated ? seated.token : null,
      });
    }),
  );

  app.post(
    '/api/tables/:id/invite',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;

      // R39 / 4.4: Turnstile checked right after sign-in token when both email provider and Turnstile are set
      if (emailService.enabled && turnstile.enabled) {
        const ok = await turnstile.verify(req.body?.turnstileToken);
        if (!ok) {
          res.status(403).json({ error: 'Turnstile verification failed' });
          return;
        }
      }

      const table = await manager.getTable(paramStr(req.params.id));
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      if (table.creatorId !== user.userId) {
        res.status(403).json({ error: 'Only the creator can invite players' });
        return;
      }

      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (!rawEmail) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      const invitee = await store.getUserByEmail(rawEmail);
      if (!invitee || !invitee.confirmed) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      if (emailService.enabled) {
        const recentCount = await store.countRecentInvitationEmails(user.userId, 60);
        if (recentCount >= INVITE_LIMIT_PER_HOUR) {
          res.status(429).json({ error: 'Invitation email rate limit exceeded (16 per hour)' });
          return;
        }
      }

      await store.addInvitation(table.tableId, invitee.userId);

      if (emailService.enabled) {
        await store.recordInvitationEmail(user.userId, invitee.email, table.tableId);
        await emailService.send({
          to: invitee.email,
          subject: `Guandan invitation from ${user.displayName}`,
          text: `${user.displayName} invited you to a private Guandan table: /tables/${table.tableId}`,
        });
      }

      res.status(200).json({ ok: true });
    }),
  );

  app.post(
    '/api/tables/:id/join',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const tableId = paramStr(req.params.id);
      if (await routeToTableOwner(tableId, req, res)) return;

      const table = await manager.getTable(tableId);
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }

      const already = table.seats.find((s) => s.userId === user.userId);
      if (already) {
        res.status(200).json({ seat: already.seat, seatToken: already.token });
        return;
      }

      if (table.isPrivate) {
        const allowed = table.creatorId === user.userId || (await store.isInvited(table.tableId, user.userId));
        if (!allowed) {
          res.status(403).json({ error: 'You are not invited to this private table' });
          return;
        }
      }

      const emptySeat = table.seats.find((s) => s.kind === 'empty');
      if (!emptySeat) {
        res.status(409).json({ error: 'Table is full' });
        return;
      }

      const seatToken = crypto.randomBytes(16).toString('hex');
      emptySeat.kind = 'user';
      emptySeat.userId = user.userId;
      emptySeat.displayName = user.displayName;
      emptySeat.token = seatToken;
      await manager.saveTable(table);

      res.status(200).json({ seat: emptySeat.seat, seatToken });
    }),
  );

  app.post(
    '/api/tables/:id/seats/:seat/ai',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const tableId = paramStr(req.params.id);
      if (await routeToTableOwner(tableId, req, res)) return;

      const table = await manager.getTable(tableId);
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      if (table.creatorId !== user.userId) {
        res.status(403).json({ error: 'Only the creator can fill seats' });
        return;
      }

      const seatNum = Number(req.params.seat);
      if (!Number.isInteger(seatNum) || seatNum < 0 || seatNum > 3) {
        res.status(400).json({ error: 'Invalid seat number' });
        return;
      }

      const kind = req.body?.kind;
      if (kind !== 'bot' && kind !== 'model') {
        res.status(400).json({ error: 'kind must be "bot" or "model"' });
        return;
      }

      const target = table.seats[seatNum];
      if (target.kind !== 'empty') {
        res.status(409).json({ error: 'Seat is already taken' });
        return;
      }

      target.kind = kind;
      target.userId = null;
      target.token = null;
      target.displayName = kind === 'bot' ? 'bot' : 'AI player';
      await manager.saveTable(table);

      res.status(200).json({ ok: true });
    }),
  );

  app.post(
    '/api/tables/:id/start',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const tableId = paramStr(req.params.id);
      if (await routeToTableOwner(tableId, req, res)) return;

      const table = await manager.getTable(tableId);
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      if (table.creatorId !== user.userId) {
        res.status(403).json({ error: 'Only the creator can start the match' });
        return;
      }
      if (table.seats.some((s) => s.kind === 'empty')) {
        res.status(409).json({ error: 'All four seats must be filled before starting' });
        return;
      }

      if (!table.started) {
        await manager.startNextHand(table.tableId);
      }

      res.status(200).json({ matchId: table.matchId });
    }),
  );

  app.get(
    '/api/matches/:id',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const match = await store.getMatch(paramStr(req.params.id));
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }
      res.status(200).json(match);
    }),
  );

  app.get(
    '/api/users/:id',
    asyncRoute(async (req, res) => {
      const caller = await requireAuth(req, res);
      if (!caller) return;
      const target = await store.getUserById(paramStr(req.params.id));
      if (!target) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.status(200).json({
        userId: target.userId,
        displayName: target.displayName,
        rating: target.rating,
      });
    }),
  );

  app.get(
    '/api/invitations',
    asyncRoute(async (req, res) => {
      const user = await requireAuth(req, res);
      if (!user) return;
      const items = await store.listInvitationsForUser(user.userId);
      res.status(200).json(items);
    }),
  );

  // Quick-start: requires auth in production; also permits unauthenticated calls in TEST_MODE for Group 1 compatibility
  app.post(
    '/api/quick-start',
    asyncRoute(async (req, res) => {
      const token = extractBearerToken(req);
      let user: UserRecord | null = null;
      if (token) {
        user = await store.getUserBySessionToken(token);
      }
      if (!user && !testMode) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      if (await routeTableCreation(req, res)) return;

      const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
      const displayName = user?.displayName || rawName || 'Player';
      const table = await manager.createTable({
        seats: [user ? { userId: user.userId } : 'open', 'bot', 'bot', 'bot'],
        displayNames: [displayName, 'Bot 2', 'Bot 3', 'Bot 4'],
        clockSeconds: 30,
        botDelayMs: 600,
        isTest: false,
        creatorId: user?.userId ?? null,
      });
      await manager.startNextHand(table.tableId);
      res.status(201).json({
        tableId: table.tableId,
        matchId: table.matchId,
        seat: 0,
        seatToken: table.seats[0].token,
      });
    }),
  );

  // --- Test setup interface (section 4.3): only enabled when TEST_MODE=1 ---
  app.use('/test', (_req, res, next) => {
    if (!testMode) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    next();
  });

  app.get(
    '/test/emails',
    asyncRoute(async (req, res) => {
      if (emailService.mode !== 'test') {
        res.status(404).json({ error: 'Test email provider not enabled' });
        return;
      }
      const to = typeof req.query.to === 'string' ? req.query.to : undefined;
      const list = await emailService.listTestEmails(to);
      res.status(200).json(list);
    }),
  );

  app.get(
    '/test/tables/:id',
    asyncRoute(async (req, res) => {
      const owner = await store.getTableOwner(paramStr(req.params.id));
      if (!owner) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      res.status(200).json({ copy: owner.ownerCopy });
    }),
  );

  app.post('/test/load', (req, res) => {
    const cpu = req.body?.cpu;
    const memory = req.body?.memory;
    if (cpu === null && memory === null) {
      resourceMonitor.setOverride(null);
    } else if (typeof cpu === 'number' && typeof memory === 'number') {
      resourceMonitor.setOverride({ cpu, memory });
    } else {
      res.status(400).json({ error: 'cpu and memory numbers (or both null) are required' });
      return;
    }
    res.status(200).json({ ok: true, ...resourceMonitor.getLoad() });
  });

  app.post(
    '/test/tables',
    asyncRoute(async (req, res) => {
      const body = req.body ?? {};
      if (!Array.isArray(body.seats) || body.seats.length !== 4) {
        res.status(400).json({ error: 'seats must be an array of 4 entries' });
        return;
      }

      if (await routeTableCreation(req, res)) return;

      let levels: [Rank, Rank] | undefined;
      if (Array.isArray(body.levels) && body.levels.length === 2) {
        if (RANKS.includes(body.levels[0]) && RANKS.includes(body.levels[1])) {
          levels = [body.levels[0], body.levels[1]];
        }
      }

      let deck: CardCode[] | undefined;
      if (Array.isArray(body.deck)) {
        if (body.deck.length !== 108 || !body.deck.every((c: unknown) => typeof c === 'string' && isValidCardCode(c))) {
          res.status(400).json({ error: 'deck must contain 108 valid card codes' });
          return;
        }
        deck = body.deck as CardCode[];
      }

      const levelTeam: Team | undefined = body.levelTeam === 0 || body.levelTeam === 1 ? body.levelTeam : undefined;
      const firstLeader: Seat | undefined =
        typeof body.firstLeader === 'number' && body.firstLeader >= 0 && body.firstLeader <= 3
          ? (body.firstLeader as Seat)
          : undefined;

      const displayNames: string[] = [];
      for (let i = 0; i < 4; i++) {
        const entry = body.seats[i];
        if (entry && typeof entry === 'object' && typeof entry.userId === 'string') {
          const u = await store.getUserById(entry.userId);
          displayNames.push(u?.displayName ?? `Player ${i + 1}`);
        } else {
          displayNames.push('');
        }
      }

      const table = await manager.createTable({
        seats: body.seats,
        displayNames,
        levels,
        levelTeam,
        deck,
        firstLeader,
        clockSeconds: typeof body.clockSeconds === 'number' ? body.clockSeconds : 30,
        botDelayMs: typeof body.botDelayMs === 'number' ? body.botDelayMs : 800,
        isTest: true,
        aiModel: typeof body.aiModel === 'string' ? body.aiModel : null,
      });

      res.status(200).json({
        tableId: table.tableId,
        matchId: table.matchId,
        seatTokens: table.seats.map((s) => s.token),
      });
    }),
  );

  app.post(
    '/test/tables/:id/deck',
    asyncRoute(async (req, res) => {
      const deck = req.body?.deck;
      if (!Array.isArray(deck) || deck.length !== 108 || !deck.every((c: unknown) => typeof c === 'string' && isValidCardCode(c))) {
        res.status(400).json({ error: 'deck must contain 108 valid card codes' });
        return;
      }
      const tableId = paramStr(req.params.id);
      if (await routeToTableOwner(tableId, req, res)) return;
      const ok = await manager.setNextDeck(tableId, deck as CardCode[]);
      if (!ok) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      res.status(200).json({ ok: true });
    }),
  );

  app.post(
    '/test/tables/:id/start',
    asyncRoute(async (req, res) => {
      const tableId = paramStr(req.params.id);
      if (await routeToTableOwner(tableId, req, res)) return;
      const ok = await manager.startNextHand(tableId);
      if (!ok) {
        res.status(404).json({ error: 'Table not found or match over' });
        return;
      }
      res.status(200).json({ ok: true });
    }),
  );

  // Serve built React client if present
  const clientDir = options.clientDistDir ?? path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/test/') || req.path === '/health') {
        next();
        return;
      }
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled server error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    if (stopping) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws' && url.pathname !== '/ws/voice') {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token');
    if (!token) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.close(4000, 'Missing token');
      });
      return;
    }

    const isVoice = url.pathname === '/ws/voice';

    void (async () => {
      const found = await manager.getTableByToken(token);
      if (!found) {
        wss.handleUpgrade(request, socket, head, (ws) => {
          ws.close(4000, 'Unknown token');
        });
        return;
      }

      let liveTable = manager.getOwnedTable(found.table.tableId);
      const seat = found.seat;

      if (!liveTable) {
        const ownerCopy = found.table.ownerCopy;
        if (ownerCopy && ownerCopy !== copyName) {
          const copy = await store.getCopy(ownerCopy);
          if (copy && !copy.stopping && Date.now() - copy.lastHeartbeat.getTime() < leaseTimeoutMs) {
            wss.handleUpgrade(request, socket, head, (ws) => {
              ws.send(JSON.stringify({ type: 'moved', copy: ownerCopy }));
              ws.close(4002, 'Table runs on another copy');
            });
            return;
          }
        }
        // Owner is dead/stopping/null or this copy: claim atomically on demand
        const claimed = await store.claimTable(found.table.tableId, copyName, leaseTimeoutMs);
        if (claimed) {
          await manager.adoptTable(claimed);
          liveTable = manager.getOwnedTable(found.table.tableId) ?? claimed;
        } else {
          // Another copy claimed it concurrently
          const latestOwner = await store.getTableOwner(found.table.tableId);
          wss.handleUpgrade(request, socket, head, (ws) => {
            if (latestOwner?.ownerCopy && latestOwner.ownerCopy !== copyName) {
              ws.send(JSON.stringify({ type: 'moved', copy: latestOwner.ownerCopy }));
              ws.close(4002, 'Table runs on another copy');
            } else {
              ws.close(1013, 'Try again');
            }
          });
          return;
        }
      }

      const table = liveTable;
      wss.handleUpgrade(request, socket, head, (ws) => {
        if (stopping) {
          ws.close(1001, 'Server stopping');
          return;
        }
        if (isVoice) {
          if (!table.roomVoice) {
            ws.close(4003, 'Room voice is not enabled on this table');
            return;
          }
          voiceRelay.register(table.tableId, seat, ws);
          return;
        }

        manager.registerConnection(table, seat, ws);

        ws.on('message', (data) => {
          manager.handleRawMessage(table, seat, data.toString(), ws);
        });
        ws.on('close', () => {
          manager.unregisterConnection(table.tableId, seat, ws);
        });
      });
    })().catch(() => {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
    });
  });

  const requestedPort = options.port ?? (process.env.PORT ? Number(process.env.PORT) : 3000);
  await new Promise<void>((resolve) => {
    server.listen(requestedPort, '0.0.0.0', () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

  const useContainerHostname =
    process.env.DOCKER === '1' && !options.copyName && !process.env.COPY_NAME && copyName === os.hostname();
  const internalAddress =
    options.internalAddress ??
    process.env.INTERNAL_ADDRESS ??
    (useContainerHostname ? `http://${copyName}:${actualPort}` : `http://127.0.0.1:${actualPort}`);

  let closedOnce = false;
  let heartbeatRunning = false;

  const sendHeartbeatAndSweep = async () => {
    if (closedOnce || heartbeatRunning) return;
    heartbeatRunning = true;
    try {
      // R72: If this copy was frozen longer than the lease, evict all owned tables immediately
      if (!manager.isLeaseValid()) {
        manager.evictAllTables();
        voiceRelay.closeAllRooms();
      }
      const load = resourceMonitor.getLoad();
      await store.upsertCopyHeartbeat({
        copyName,
        address: internalAddress,
        cpu: load.cpu,
        memory: load.memory,
        tablesCount: manager.getOwnedTableCount(),
        stopping,
      });
      manager.recordHeartbeatSuccess();

      if (!stopping && !closedOnce) {
        const claimed = await store.claimOrphanedTables(copyName, leaseTimeoutMs, 100);
        for (const t of claimed) {
          if (stopping || closedOnce) break;
          await manager.adoptTable(t);
        }
      }
    } catch {
      // Heartbeat failure will naturally expire lease if prolonged
    } finally {
      heartbeatRunning = false;
    }
  };

  // Register initial heartbeat before restoring/claiming orphaned tables
  await sendHeartbeatAndSweep();
  await manager.restoreTables();
  // Refresh heartbeat with restored table count
  await sendHeartbeatAndSweep();

  const heartbeatTimer = setInterval(() => {
    void sendHeartbeatAndSweep();
  }, heartbeatIntervalMs);
  heartbeatTimer.unref();

  const markStopping = () => {
    stopping = true;
    void store.markCopyStopping(copyName).catch(() => {});
    void store.releaseOwnedTables(copyName).catch(() => {});
  };

  const close = async () => {
    if (closedOnce) return;
    closedOnce = true;
    stopping = true;
    clearInterval(heartbeatTimer);
    resourceMonitor.stop();
    voiceRelay.closeAll();
    manager.closeAll();
    wss.close();
    try {
      await store.markCopyStopping(copyName);
      await store.releaseOwnedTables(copyName);
    } catch {
      // ignore if store is already closed
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    if (ownsStore) {
      await store.close();
    }
  };

  return { port: actualPort, copyName, server, manager, store, resourceMonitor, markStopping, close };
}
