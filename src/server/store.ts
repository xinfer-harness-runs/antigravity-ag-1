import type { CardCode, MatchState, Seat } from '../rules/index.js';

export type SeatKind = 'open' | 'bot' | 'model';

export interface SeatInfo {
  seat: Seat;
  kind: SeatKind;
  token: string | null;
  displayName: string;
}

export interface TableRecord {
  tableId: string;
  matchId: string;
  isTest: boolean;
  seats: [SeatInfo, SeatInfo, SeatInfo, SeatInfo];
  state: MatchState;
  nextDeck: CardCode[] | null;
  clockSeconds: number;
  botDelayMs: number;
  turnDeadline: number | null;
}

export interface TableStore {
  saveTable(table: TableRecord): Promise<void>;
  getTable(tableId: string): Promise<TableRecord | null>;
  getTableByToken(token: string): Promise<{ table: TableRecord; seat: Seat } | null>;
  listTables(): Promise<TableRecord[]>;
}

export class MemoryTableStore implements TableStore {
  private readonly tables = new Map<string, TableRecord>();
  private readonly tokenIndex = new Map<string, { tableId: string; seat: Seat }>();

  async saveTable(table: TableRecord): Promise<void> {
    this.tables.set(table.tableId, table);
    for (const s of table.seats) {
      if (s.token) {
        this.tokenIndex.set(s.token, { tableId: table.tableId, seat: s.seat });
      }
    }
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

  async listTables(): Promise<TableRecord[]> {
    return Array.from(this.tables.values());
  }
}
