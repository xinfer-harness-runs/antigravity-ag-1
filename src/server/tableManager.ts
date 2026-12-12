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
import type { TableRecord, TableStore, SeatInfo, SeatKind } from './store.js';
import { chooseBotAction, type SeatActionMessage } from './bot.js';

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
  creatorId?: string | null;
  aiModel?: string | null;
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
}

export class TableManager {
  private readonly connections = new Map<string, Map<Seat, Set<WebSocket>>>();
  private readonly clockTimers = new Map<string, NodeJS.Timeout>();
  private readonly botTimers = new Map<string, Map<Seat, NodeJS.Timeout>>();
  private readonly nextHandTimers = new Map<string, NodeJS.Timeout>();
  private closed = false;

  constructor(private readonly store: TableStore) {}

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
      creatorId: options.creatorId ?? null,
      started: false,
      aiModel: options.aiModel ?? null,
      seats,
      state,
      nextDeck: options.deck ? [...options.deck] : null,
      clockSeconds: options.clockSeconds ?? 30,
      botDelayMs: options.botDelayMs ?? 800,
      turnDeadline: null,
    };

    await this.store.saveTable(table);
    return table;
  }

  async getTable(tableId: string): Promise<TableRecord | null> {
    return this.store.getTable(tableId);
  }

  async getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null> {
    return this.store.getTableByToken(token);
  }

  async setNextDeck(tableId: string, deck: CardCode[]): Promise<boolean> {
    const table = await this.store.getTable(tableId);
    if (!table) return false;
    table.nextDeck = [...deck];
    await this.store.saveTable(table);
    return true;
  }

  async startNextHand(tableId: string): Promise<boolean> {
    const table = await this.store.getTable(tableId);
    if (!table) return false;
    if (table.state.phase === 'matchOver') return false;

    this.clearTableTimers(tableId);
    const deck = table.nextDeck ?? shuffleDeck(createDeck());
    table.nextDeck = null;
    dealNextHand(table.state, deck);
    this.afterStateChange(table);
    await this.store.saveTable(table);
    return true;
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
    seatConns.add(ws);

    // Send initial state immediately on connect
    this.sendJson(ws, this.buildStateMessage(table, seat));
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
      this.processAction(table, seat, { type: 'play', cards: msg.cards }, ws);
    } else if (type === 'pass') {
      this.processAction(table, seat, { type: 'pass' }, ws);
    } else if (type === 'tribute') {
      if (typeof msg.card !== 'string') {
        this.sendError(ws, 'badMessage', 'tribute message requires card string');
        return;
      }
      this.processAction(table, seat, { type: 'tribute', card: msg.card }, ws);
    } else if (type === 'returnTribute') {
      if (typeof msg.card !== 'string') {
        this.sendError(ws, 'badMessage', 'returnTribute message requires card string');
        return;
      }
      this.processAction(table, seat, { type: 'returnTribute', card: msg.card }, ws);
    } else {
      this.sendError(ws, 'badMessage', `Unknown message type: ${String(type)}`);
    }
  }

  processAction(table: TableRecord, seat: Seat, action: SeatActionMessage, ws?: WebSocket): boolean {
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

    this.afterStateChange(table);
    void this.store.saveTable(table);
    return true;
  }

  private afterStateChange(table: TableRecord): void {
    this.clearTableTimers(table.tableId);

    if (
      table.state.phase === 'play' ||
      table.state.phase === 'tribute' ||
      table.state.phase === 'returnTribute'
    ) {
      this.scheduleTurnClock(table);
      this.scheduleBots(table);
    } else {
      table.turnDeadline = null;
      if (table.state.phase === 'handOver' && !table.isTest && !this.closed) {
        // R15: deal next hand 5 seconds later
        const timer = setTimeout(() => {
          this.nextHandTimers.delete(table.tableId);
          if (!this.closed) {
            void this.startNextHand(table.tableId);
          }
        }, 5000);
        this.nextHandTimers.set(table.tableId, timer);
      }
    }

    this.broadcastState(table);
  }

  private scheduleTurnClock(table: TableRecord): void {
    if (this.closed) return;
    const ms = Math.max(100, table.clockSeconds * 1000);
    table.turnDeadline = Date.now() + ms;

    const timer = setTimeout(() => {
      this.clockTimers.delete(table.tableId);
      if (this.closed) return;
      this.handleTurnTimeout(table);
    }, ms);
    this.clockTimers.set(table.tableId, timer);
  }

  private handleTurnTimeout(table: TableRecord): void {
    const state = table.state;
    if (state.phase === 'play' && state.turn !== null) {
      const seat = state.turn;
      if (state.trick.top === null) {
        // R13: Leading — server doesn't play, table waits without end
        state.timeout = { seat, action: 'wait' };
        // Keep turnDeadline in the past so clients display 0
        void this.store.saveTable(table);
        this.broadcastState(table);
        return;
      }
      // Following — server passes for the player
      applyPass(state, seat);
      state.timeout = { seat, action: 'pass' };
      this.afterStateChange(table);
      void this.store.saveTable(table);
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
      this.afterStateChange(table);
      void this.store.saveTable(table);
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
      this.afterStateChange(table);
      void this.store.saveTable(table);
    }
  }

  private scheduleBots(table: TableRecord): void {
    if (this.closed) return;
    let map = this.botTimers.get(table.tableId);
    if (!map) {
      map = new Map();
      this.botTimers.set(table.tableId, map);
    }

    for (const seat of table.state.pending) {
      if (table.seats[seat].kind !== 'bot') continue;
      if (map.has(seat)) continue;

      const timer = setTimeout(() => {
        map?.delete(seat);
        if (this.closed) return;
        const action = chooseBotAction(table.state, seat);
        if (action) {
          this.processAction(table, seat, action);
        }
      }, table.botDelayMs);
      map.set(seat, timer);
    }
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
    };
  }

  private broadcastState(table: TableRecord): void {
    const tableConns = this.connections.get(table.tableId);
    if (!tableConns) return;
    for (const [seat, conns] of tableConns.entries()) {
      const msg = this.buildStateMessage(table, seat);
      for (const ws of conns) {
        this.sendJson(ws, msg);
      }
    }
  }

  private sendError(ws: WebSocket | undefined, code: string, message: string): void {
    if (!ws) return;
    this.sendJson(ws, { type: 'error', code, message });
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  closeAll(): void {
    this.closed = true;
    for (const t of this.clockTimers.values()) clearTimeout(t);
    this.clockTimers.clear();
    for (const m of this.botTimers.values()) {
      for (const t of m.values()) clearTimeout(t);
    }
    this.botTimers.clear();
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
