import crypto from 'node:crypto';
import type WebSocket from 'ws';
import {
  type CardCode,
  type Rank,
  type Seat,
  type Team,
  createDeck,
  shuffleDeck,
  createMatchState,
  dealNextHand,
  applyPlay,
  applyPass,
  applyTribute,
  applyReturnTribute,
  getAllowedTributeCards,
  getAllowedReturnTributeCards,
  compareCardRank,
} from '../rules/index.js';
import type { TableRecord, TableStore, SeatInfo, SeatKind, MatchSeatRecord } from './store.js';
import { chooseBotAction, type SeatActionMessage } from './bot.js';
import { createModelPlayer, getAiFallbackAction, type ModelPlayerOptions } from './aiPlayer.js';

export interface CreateTableOptions {
  seats: (SeatKind | { userId: string })[];
  displayNames?: string[];
  levels?: [Rank, Rank];
  levelTeam?: Team;
  deck?: CardCode[];
  firstLeader?: Seat;
  clockSeconds?: number;
  botDelayMs?: number;
  isTest?: boolean;
  isPrivate?: boolean;
  roomVoice?: boolean;
  creatorId?: string | null;
  aiModel?: string | null;
}

export interface TableManagerOptions {
  copyName?: string;
  leaseTimeoutMs?: number;
  onEvictTable?: (tableId: string) => void;
  defaultAiModel?: string;
  modelPlayerOptions?: ModelPlayerOptions;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
}

export interface ClientStateMessage {
  type: 'state';
  tableId: string;
  matchId: string;
  seat: Seat;
  hand: CardCode[];
  phase: string;
  pending: Seat[];
  turn: Seat | null;
  levels: [Rank, Rank];
  handLevel: Rank | null;
  trick: {
    leader: Seat;
    top: { seat: Seat; cards: CardCode[] } | null;
  };
  lastPlays: ({ cards: CardCode[] } | 'pass' | null)[];
  finished: Seat[];
  cardsLeft: [number, number, number, number];
  winner: Team | null;
  lastFinished: Seat[] | null;
  tribute: {
    givers: Seat[];
    refused: boolean;
    exchanges: { from: Seat; to: Seat; card: CardCode; returned: CardCode | null }[];
  } | null;
  timeout: { seat: Seat; action: 'pass' | 'tribute' | 'returnTribute' | 'wait' } | null;
  turnDeadline: number | null;
  clockSeconds: number;
  roomVoice: boolean;
}

const MAX_WS_BUFFERED_BYTES = 1_000_000;

export class TableManager {
  private readonly tables = new Map<string, TableRecord>();
  private readonly tableLocks = new Map<string, Promise<unknown>>();
  private readonly connections = new Map<string, Map<Seat, Set<WebSocket>>>();
  private readonly lastPongAt = new WeakMap<WebSocket, number>();
  private readonly clockTimers = new Map<string, NodeJS.Timeout>();
  private readonly botTimers = new Map<string, Map<Seat, NodeJS.Timeout>>();
  private readonly aiAborts = new Map<string, Map<Seat, AbortController>>();
  private readonly nextHandTimers = new Map<string, NodeJS.Timeout>();
  private pingTimer: NodeJS.Timeout | null = null;
  private closed = false;

  private readonly copyName: string;
  private readonly leaseTimeoutMs: number;
  private readonly onEvictTable?: (tableId: string) => void;
  private lastHeartbeatSuccessAt = Date.now();

  private readonly defaultAiModel: string;
  private readonly modelPlayerOptions: ModelPlayerOptions;
  private readonly pingIntervalMs: number;
  private readonly pongTimeoutMs: number;

  constructor(
    private readonly store: TableStore,
    options: TableManagerOptions = {},
  ) {
    this.copyName = options.copyName ?? 'default';
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? 6000;
    this.onEvictTable = options.onEvictTable;
    this.defaultAiModel = options.defaultAiModel ?? process.env.AI_MODEL ?? 'fake';
    this.modelPlayerOptions = options.modelPlayerOptions ?? {};
    this.pingIntervalMs = options.pingIntervalMs ?? 25_000;
    this.pongTimeoutMs = options.pongTimeoutMs ?? 60_000;
    this.startPingLoop();
  }

  recordHeartbeatSuccess(): void {
    this.lastHeartbeatSuccessAt = Date.now();
  }

  isLeaseValid(): boolean {
    return Date.now() - this.lastHeartbeatSuccessAt <= this.leaseTimeoutMs;
  }

  evictTable(tableId: string): void {
    this.clearTableTimers(tableId);
    this.tables.delete(tableId);
    const tableConns = this.connections.get(tableId);
    if (tableConns) {
      for (const seatConns of tableConns.values()) {
        for (const ws of [...seatConns]) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      }
      this.connections.delete(tableId);
    }
    this.onEvictTable?.(tableId);
  }

  evictAllTables(): void {
    for (const tableId of [...this.tables.keys()]) {
      this.evictTable(tableId);
    }
  }

  private startPingLoop(): void {
    this.pingTimer = setInterval(() => {
      if (this.closed) return;
      const now = Date.now();
      for (const [tableId, tableConns] of this.connections.entries()) {
        for (const [seat, seatConns] of tableConns.entries()) {
          for (const ws of [...seatConns]) {
            const last = this.lastPongAt.get(ws) ?? now;
            if (now - last >= this.pongTimeoutMs) {
              this.unregisterConnection(tableId, seat, ws);
              try {
                ws.terminate();
              } catch {
                // ignore
              }
              continue;
            }
            if (ws.readyState === ws.OPEN) {
              try {
                ws.ping();
              } catch {
                // ignore
              }
            }
          }
        }
      }
    }, this.pingIntervalMs);
    this.pingTimer.unref();
  }

  private runTableLocked<T>(tableId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tableLocks.get(tableId) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    this.tableLocks.set(tableId, next);
    next.finally(() => {
      if (this.tableLocks.get(tableId) === next) {
        this.tableLocks.delete(tableId);
      }
    });
    return next;
  }

  async adoptTable(table: TableRecord): Promise<void> {
    if (this.closed) return;
    table.ownerCopy = this.copyName;
    if (!table.ownerEpoch) table.ownerEpoch = 1;
    this.tables.set(table.tableId, table);
    this.clearTableTimers(table.tableId);

    if (
      table.state.phase === 'play' ||
      table.state.phase === 'tribute' ||
      table.state.phase === 'returnTribute'
    ) {
      // R46 / R67: After a restart or takeover, the seat whose turn it was gets a full turn
      this.scheduleTurnClock(table);
      this.scheduleBotsAndAi(table);
      await this.persistTable(table);
    } else if (table.state.phase === 'handOver' && !table.isTest && !this.closed) {
      const timer = setTimeout(() => {
        this.nextHandTimers.delete(table.tableId);
        if (!this.closed) {
          void this.startNextHand(table.tableId);
        }
      }, 5000);
      this.nextHandTimers.set(table.tableId, timer);
    } else if (table.state.phase === 'matchOver' && table.state.winner !== null) {
      await this.store.finalizeMatch(table.matchId, table.state.winner);
    }
  }

  async restoreTables(): Promise<void> {
    // 1. Claim any orphaned tables (no live owner)
    const claimed = await this.store.claimOrphanedTables(this.copyName, this.leaseTimeoutMs, 200);
    for (const table of claimed) {
      await this.adoptTable(table);
    }
    // 2. Also reload any active tables already owned by this copyName (e.g. same-hostname restart)
    const all = await this.store.listTables();
    for (const table of all) {
      if (table.ownerCopy === this.copyName && !this.tables.has(table.tableId)) {
        await this.adoptTable(table);
      }
    }
  }

  async createTable(options: CreateTableOptions): Promise<TableRecord> {
    const tableId = 't_' + crypto.randomBytes(6).toString('hex');
    const matchId = 'm_' + crypto.randomBytes(6).toString('hex');

    const seats = options.seats.map((entry, idx) => {
      const seat = idx as Seat;
      const isUserObj = typeof entry === 'object' && entry !== null && 'userId' in entry;
      const kind: SeatKind = isUserObj ? 'user' : entry;
      const userId = isUserObj ? entry.userId : null;
      const token = kind === 'open' || kind === 'user' ? crypto.randomBytes(16).toString('hex') : null;
      const defaultName =
        kind === 'bot' ? `Bot ${idx + 1}` : kind === 'model' ? `AI ${idx + 1}` : kind === 'empty' ? '' : `Player ${idx + 1}`;
      const displayName = options.displayNames?.[idx] || defaultName;
      return { seat, kind, token, userId, displayName } satisfies SeatInfo;
    }) as [SeatInfo, SeatInfo, SeatInfo, SeatInfo];

    const state = createMatchState({
      levels: options.levels,
      levelTeam: options.levelTeam,
      firstLeader: options.firstLeader,
    });

    const table: TableRecord = {
      tableId,
      matchId,
      isTest: Boolean(options.isTest),
      isPrivate: Boolean(options.isPrivate),
      roomVoice: Boolean(options.isPrivate && options.roomVoice),
      creatorId: options.creatorId ?? null,
      started: false,
      aiModel: options.aiModel ?? null,
      seats,
      state,
      nextDeck: options.deck ? [...options.deck] : null,
      clockSeconds: options.clockSeconds ?? 30,
      botDelayMs: options.botDelayMs ?? 800,
      turnDeadline: null,
      ownerCopy: this.copyName,
      ownerEpoch: 1,
    };

    this.tables.set(table.tableId, table);
    await this.store.saveTable(table, 1);

    // If all 4 seats are already filled (e.g. test table or quick-start), create the match record
    if (!table.isPrivate && table.seats.every((s) => s.kind !== 'empty')) {
      await this.ensureMatchRecord(table);
    }

    return table;
  }

  async ensureMatchRecord(table: TableRecord): Promise<void> {
    const existing = await this.store.getMatch(table.matchId);
    if (existing) return;
    const matchSeats = table.seats.map((s): MatchSeatRecord => ({
      kind: s.kind === 'bot' ? 'bot' : s.kind === 'model' ? 'model' : 'user',
      userId: s.userId,
    })) as [MatchSeatRecord, MatchSeatRecord, MatchSeatRecord, MatchSeatRecord];
    const rated = table.seats.every((s) => s.kind === 'user' && Boolean(s.userId));
    await this.store.createMatch({
      matchId: table.matchId,
      tableId: table.tableId,
      rated,
      seats: matchSeats,
    });
  }

  getOwnedTable(tableId: string): TableRecord | null {
    return this.tables.get(tableId) ?? null;
  }

  async getTable(tableId: string): Promise<TableRecord | null> {
    const cached = this.tables.get(tableId);
    if (cached) return cached;
    return this.store.getTable(tableId);
  }

  async getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null> {
    const found = await this.store.getTableByToken(token);
    if (!found) return null;
    const cached = this.tables.get(found.table.tableId);
    if (cached) {
      return { table: cached, seat: found.seat };
    }
    return found;
  }

  private async persistTable(table: TableRecord): Promise<boolean> {
    if (!this.isLeaseValid()) {
      this.evictAllTables();
      return false;
    }
    const ok = await this.store.saveTable(table, table.ownerEpoch ?? 1);
    if (!ok) {
      // R72: Fenced out by another copy — evict and do not broadcast
      this.evictTable(table.tableId);
      return false;
    }
    return true;
  }

  async saveTable(table: TableRecord): Promise<boolean> {
    if (!this.tables.has(table.tableId)) {
      this.tables.set(table.tableId, table);
    }
    return this.persistTable(table);
  }

  getOwnedTableCount(): number {
    let count = 0;
    for (const t of this.tables.values()) {
      if (t.state.phase !== 'matchOver') {
        count++;
      }
    }
    return count;
  }

  async setNextDeck(tableId: string, deck: CardCode[]): Promise<boolean> {
    return this.runTableLocked(tableId, async () => {
      const table = this.tables.get(tableId);
      if (!table) return false;
      table.nextDeck = [...deck];
      return this.persistTable(table);
    });
  }

  async startNextHand(tableId: string): Promise<boolean> {
    return this.runTableLocked(tableId, async () => {
      const table = this.tables.get(tableId);
      if (!table) return false;
      if (table.state.phase === 'matchOver') return false;

      table.started = true;
      await this.ensureMatchRecord(table);

      this.clearTableTimers(tableId);
      const deck = table.nextDeck ?? shuffleDeck(createDeck());
      table.nextDeck = null;
      dealNextHand(table.state, deck);
      await this.afterStateChange(table);
      return true;
    });
  }

  registerConnection(table: TableRecord, seat: Seat, ws: WebSocket): void {
    let tableConns = this.connections.get(table.tableId);
    if (!tableConns) {
      tableConns = new Map();
      this.connections.set(table.tableId, tableConns);
    }
    let seatConns = tableConns.get(seat);
    if (!seatConns) {
      seatConns = new Set();
      tableConns.set(seat, seatConns);
    }

    // R70: Close any older open connection for this seat with code 4001
    for (const existing of [...seatConns]) {
      if (existing !== ws) {
        seatConns.delete(existing);
        try {
          existing.close(4001, 'Replaced by newer connection');
        } catch {
          // ignore
        }
      }
    }

    seatConns.add(ws);
    this.lastPongAt.set(ws, Date.now());

    ws.on('pong', () => {
      this.lastPongAt.set(ws, Date.now());
    });

    // Send initial state immediately on connect
    const live = this.tables.get(table.tableId) ?? table;
    this.sendJson(ws, this.buildStateMessage(live, seat));
  }

  unregisterConnection(tableId: string, seat: Seat, ws: WebSocket): void {
    const tableConns = this.connections.get(tableId);
    if (!tableConns) return;
    const seatConns = tableConns.get(seat);
    if (!seatConns) return;
    seatConns.delete(ws);
    if (seatConns.size === 0) {
      tableConns.delete(seat);
    }
    if (tableConns.size === 0) {
      this.connections.delete(tableId);
    }
  }

  handleRawMessage(table: TableRecord, seat: Seat, raw: string, ws?: WebSocket): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.sendError(ws, 'badMessage', 'Message must be valid JSON');
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.sendError(ws, 'badMessage', 'Message must be a JSON object');
      return;
    }

    const msg = parsed as Record<string, unknown>;
    const type = msg.type;
    if (type === 'play') {
      if (!Array.isArray(msg.cards) || !msg.cards.every((c) => typeof c === 'string')) {
        this.sendError(ws, 'badMessage', 'play message requires cards string array');
        return;
      }
      void this.processAction(table.tableId, seat, { type: 'play', cards: msg.cards }, ws);
    } else if (type === 'pass') {
      void this.processAction(table.tableId, seat, { type: 'pass' }, ws);
    } else if (type === 'tribute') {
      if (typeof msg.card !== 'string') {
        this.sendError(ws, 'badMessage', 'tribute message requires card string');
        return;
      }
      void this.processAction(table.tableId, seat, { type: 'tribute', card: msg.card }, ws);
    } else if (type === 'returnTribute') {
      if (typeof msg.card !== 'string') {
        this.sendError(ws, 'badMessage', 'returnTribute message requires card string');
        return;
      }
      void this.processAction(table.tableId, seat, { type: 'returnTribute', card: msg.card }, ws);
    } else {
      this.sendError(ws, 'badMessage', `Unknown message type: ${String(type)}`);
    }
  }

  async processAction(
    tableId: string,
    seat: Seat,
    action: SeatActionMessage,
    ws?: WebSocket,
  ): Promise<boolean> {
    return this.runTableLocked(tableId, async () => {
      if (!this.isLeaseValid()) {
        this.evictAllTables();
        return false;
      }
      const table = this.tables.get(tableId);
      if (!table) return false;

      let result;
      if (action.type === 'play') {
        result = applyPlay(table.state, seat, action.cards);
      } else if (action.type === 'pass') {
        result = applyPass(table.state, seat);
      } else if (action.type === 'tribute') {
        result = applyTribute(table.state, seat, action.card);
      } else {
        result = applyReturnTribute(table.state, seat, action.card);
      }

      if (!result.ok) {
        this.sendError(ws, result.code, result.message);
        return false;
      }

      return this.afterStateChange(table);
    });
  }

  private async afterStateChange(table: TableRecord): Promise<boolean> {
    this.clearTableTimers(table.tableId);

    const isActiveTurnPhase =
      table.state.phase === 'play' ||
      table.state.phase === 'tribute' ||
      table.state.phase === 'returnTribute';

    if (isActiveTurnPhase) {
      const ms = Math.max(100, table.clockSeconds * 1000);
      table.turnDeadline = Date.now() + ms;
    } else {
      table.turnDeadline = null;
    }

    // Persist with epoch fencing BEFORE broadcasting or triggering side effects (R68, R72)
    const saved = await this.persistTable(table);
    if (!saved) return false;

    if (isActiveTurnPhase) {
      this.scheduleTurnClock(table, true);
      this.scheduleBotsAndAi(table);
    } else if (table.state.phase === 'matchOver' && table.state.winner !== null) {
      await this.store.finalizeMatch(table.matchId, table.state.winner);
    } else if (table.state.phase === 'handOver' && !table.isTest && !this.closed) {
      // R15: deal next hand 5 seconds later
      const timer = setTimeout(() => {
        this.nextHandTimers.delete(table.tableId);
        if (!this.closed) {
          void this.startNextHand(table.tableId);
        }
      }, 5000);
      this.nextHandTimers.set(table.tableId, timer);
    }

    this.broadcastState(table);
    return true;
  }

  private scheduleTurnClock(table: TableRecord, keepExistingDeadline = false): void {
    if (this.closed) return;
    const ms = Math.max(100, table.clockSeconds * 1000);
    if (!keepExistingDeadline || !table.turnDeadline) {
      table.turnDeadline = Date.now() + ms;
    }
    const delay = Math.max(50, table.turnDeadline - Date.now());

    const timer = setTimeout(() => {
      this.clockTimers.delete(table.tableId);
      if (this.closed) return;
      void this.handleTurnTimeout(table.tableId);
    }, delay);
    this.clockTimers.set(table.tableId, timer);
  }

  private async handleTurnTimeout(tableId: string): Promise<void> {
    await this.runTableLocked(tableId, async () => {
      if (!this.isLeaseValid()) {
        this.evictAllTables();
        return;
      }
      const table = this.tables.get(tableId);
      if (!table || this.closed) return;
      const state = table.state;

      if (state.phase === 'play' && state.turn !== null) {
        const seat = state.turn;
        if (state.trick.top === null) {
          // If AI player is leading and timed out, R42 plays lowest single card so it never waits
          if (table.seats[seat].kind === 'model') {
            const fb = getAiFallbackAction(state, seat);
            if (fb && fb.type === 'play') {
              applyPlay(state, seat, fb.cards);
              await this.afterStateChange(table);
              return;
            }
          }
          // R13: Human leader — server doesn't play, table waits without end
          state.timeout = { seat, action: 'wait' };
          const saved = await this.persistTable(table);
          if (saved) this.broadcastState(table);
          return;
        }
        // Following — server passes for the player
        applyPass(state, seat);
        state.timeout = { seat, action: 'pass' };
        await this.afterStateChange(table);
        return;
      }

      if (state.phase === 'tribute' && state.pending.length > 0 && state.handLevel) {
        const pendingSeats = [...state.pending];
        let lastSeat: Seat = pendingSeats[0];
        for (const seat of pendingSeats) {
          const allowed = getAllowedTributeCards(state.hands[seat], state.handLevel);
          applyTribute(state, seat, allowed[0]);
          lastSeat = seat;
        }
        state.timeout = { seat: lastSeat, action: 'tribute' };
        await this.afterStateChange(table);
        return;
      }

      if (state.phase === 'returnTribute' && state.pending.length > 0 && state.handLevel) {
        const pendingSeats = [...state.pending];
        let lastSeat: Seat = pendingSeats[0];
        for (const seat of pendingSeats) {
          const allowed = getAllowedReturnTributeCards(state.hands[seat], state.handLevel);
          const sorted = [...allowed].sort((a, b) => compareCardRank(a, b, state.handLevel!));
          applyReturnTribute(state, seat, sorted[0]);
          lastSeat = seat;
        }
        state.timeout = { seat: lastSeat, action: 'returnTribute' };
        await this.afterStateChange(table);
      }
    });
  }

  private scheduleBotsAndAi(table: TableRecord): void {
    if (this.closed) return;
    let map = this.botTimers.get(table.tableId);
    if (!map) {
      map = new Map();
      this.botTimers.set(table.tableId, map);
    }

    for (const seat of table.state.pending) {
      const kind = table.seats[seat].kind;
      if (kind !== 'bot' && kind !== 'model') continue;
      if (map.has(seat)) continue;

      const timer = setTimeout(() => {
        map?.delete(seat);
        if (this.closed) return;
        if (kind === 'bot') {
          const action = chooseBotAction(table.state, seat);
          if (action) {
            void this.processAction(table.tableId, seat, action);
          }
        } else {
          void this.runAiSeatTurn(table.tableId, seat);
        }
      }, table.botDelayMs);
      map.set(seat, timer);
    }
  }

  private async runAiSeatTurn(tableId: string, seat: Seat): Promise<void> {
    const table = await this.getTable(tableId);
    if (!table || this.closed) return;
    if (!table.state.pending.includes(seat)) return;

    const stateSnapshot = this.buildStateMessage(table, seat);
    const modelName = table.aiModel ?? this.defaultAiModel;
    const player = createModelPlayer(modelName, this.modelPlayerOptions);

    const ac = new AbortController();
    let abortMap = this.aiAborts.get(tableId);
    if (!abortMap) {
      abortMap = new Map();
      this.aiAborts.set(tableId, abortMap);
    }
    abortMap.set(seat, ac);

    // Ensure AI call aborts before turn clock expires
    const remainingMs = Math.max(200, (table.turnDeadline ?? Date.now() + table.clockSeconds * 1000) - Date.now() - 100);
    const timeoutId = setTimeout(() => ac.abort(), remainingMs);

    let chosen: SeatActionMessage | null = null;
    try {
      chosen = await player.chooseAction(stateSnapshot, ac.signal);
    } catch {
      chosen = null;
    } finally {
      clearTimeout(timeoutId);
      abortMap.delete(seat);
    }

    if (this.closed) return;

    // Try applying model's action; if missing or illegal, apply R42 fallback
    if (chosen && this.isValidActionShape(chosen)) {
      const ok = await this.processAction(tableId, seat, chosen);
      if (ok) return;
    }

    // R42 fallback
    await this.runTableLocked(tableId, async () => {
      const current = await this.getTable(tableId);
      if (!current || this.closed || !current.state.pending.includes(seat)) return;
      const fallback = getAiFallbackAction(current.state, seat);
      if (!fallback) return;
      if (fallback.type === 'play') {
        applyPlay(current.state, seat, fallback.cards);
      } else if (fallback.type === 'pass') {
        applyPass(current.state, seat);
      } else if (fallback.type === 'tribute') {
        applyTribute(current.state, seat, fallback.card);
      } else {
        applyReturnTribute(current.state, seat, fallback.card);
      }
      await this.afterStateChange(current);
    });
  }

  private isValidActionShape(msg: unknown): msg is SeatActionMessage {
    if (!msg || typeof msg !== 'object') return false;
    const m = msg as Record<string, unknown>;
    if (m.type === 'pass') return true;
    if (m.type === 'play') return Array.isArray(m.cards) && m.cards.every((c) => typeof c === 'string');
    if (m.type === 'tribute' || m.type === 'returnTribute') return typeof m.card === 'string';
    return false;
  }

  private clearTableTimers(tableId: string): void {
    const ct = this.clockTimers.get(tableId);
    if (ct) {
      clearTimeout(ct);
      this.clockTimers.delete(tableId);
    }
    const bt = this.botTimers.get(tableId);
    if (bt) {
      for (const t of bt.values()) clearTimeout(t);
      bt.clear();
      this.botTimers.delete(tableId);
    }
    const ab = this.aiAborts.get(tableId);
    if (ab) {
      for (const ac of ab.values()) ac.abort();
      ab.clear();
      this.aiAborts.delete(tableId);
    }
    const nt = this.nextHandTimers.get(tableId);
    if (nt) {
      clearTimeout(nt);
      this.nextHandTimers.delete(tableId);
    }
  }

  buildStateMessage(table: TableRecord, seat: Seat): ClientStateMessage {
    const s = table.state;
    return {
      type: 'state',
      tableId: table.tableId,
      matchId: table.matchId,
      seat,
      hand: [...s.hands[seat]],
      phase: s.phase,
      pending: [...s.pending],
      turn: s.turn,
      levels: [s.levels[0], s.levels[1]],
      handLevel: s.handLevel,
      trick: {
        leader: s.trick.leader,
        top: s.trick.top ? { seat: s.trick.top.seat, cards: [...s.trick.top.cards] } : null,
      },
      lastPlays: s.lastPlays.map((lp) =>
        lp === null ? null : lp === 'pass' ? 'pass' : { cards: [...lp.cards] },
      ),
      finished: [...s.finished],
      cardsLeft: [s.hands[0].length, s.hands[1].length, s.hands[2].length, s.hands[3].length],
      winner: s.winner,
      lastFinished: s.lastFinished ? [...s.lastFinished] : null,
      tribute: s.tribute
        ? {
            givers: [...s.tribute.givers],
            refused: s.tribute.refused,
            exchanges: s.tribute.exchanges.map((e) => ({ ...e })),
          }
        : null,
      timeout: s.timeout ? { ...s.timeout } : null,
      turnDeadline: table.turnDeadline,
      clockSeconds: table.clockSeconds,
      roomVoice: table.roomVoice,
    };
  }

  private broadcastState(table: TableRecord): void {
    const tableConns = this.connections.get(table.tableId);
    if (!tableConns) return;
    for (const [seat, conns] of tableConns.entries()) {
      const msg = this.buildStateMessage(table, seat);
      const serialized = JSON.stringify(msg);
      for (const ws of [...conns]) {
        if (ws.readyState !== ws.OPEN) continue;
        if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
          // R48: A connection that stops reading must not hold up its table
          this.unregisterConnection(table.tableId, seat, ws);
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          continue;
        }
        try {
          ws.send(serialized);
        } catch {
          // ignore send errors on broken sockets
        }
      }
    }
  }

  private sendError(ws: WebSocket | undefined, code: string, message: string): void {
    if (!ws) return;
    this.sendJson(ws, { type: 'error', code, message });
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === ws.OPEN && ws.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // ignore
      }
    }
  }

  closeAll(): void {
    this.closed = true;
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const t of this.clockTimers.values()) clearTimeout(t);
    this.clockTimers.clear();
    for (const m of this.botTimers.values()) {
      for (const t of m.values()) clearTimeout(t);
    }
    this.botTimers.clear();
    for (const m of this.aiAborts.values()) {
      for (const ac of m.values()) ac.abort();
    }
    this.aiAborts.clear();
    for (const t of this.nextHandTimers.values()) clearTimeout(t);
    this.nextHandTimers.clear();
    for (const tableConns of this.connections.values()) {
      for (const seatConns of tableConns.values()) {
        for (const ws of seatConns) {
          ws.close();
        }
      }
    }
    this.connections.clear();
  }
}
