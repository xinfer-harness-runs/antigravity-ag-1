import type WebSocket from 'ws';
import type { Seat } from '../rules/index.js';

export const VOICE_FRAME_AUDIO = 0x01;
const MAX_VOICE_PACKET_BYTES = 4096;
const MAX_VOICE_BUFFERED_BYTES = 256_000;

export interface VoiceRelayOptions {
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
}

export class VoiceRelayManager {
  private readonly rooms = new Map<string, Map<Seat, Set<WebSocket>>>();
  private readonly lastPongAt = new WeakMap<WebSocket, number>();
  private readonly pingIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private pingTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(options: VoiceRelayOptions = {}) {
    this.pingIntervalMs = options.pingIntervalMs ?? 25_000;
    this.pongTimeoutMs = options.pongTimeoutMs ?? 60_000;
    this.startPingLoop();
  }

  private startPingLoop(): void {
    this.pingTimer = setInterval(() => {
      if (this.closed) return;
      const now = Date.now();
      for (const [tableId, seats] of this.rooms.entries()) {
        for (const [seat, conns] of seats.entries()) {
          for (const ws of [...conns]) {
            const last = this.lastPongAt.get(ws) ?? now;
            if (now - last >= this.pongTimeoutMs) {
              this.unregister(tableId, seat, ws);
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

  register(tableId: string, seat: Seat, ws: WebSocket): void {
    let tableRoom = this.rooms.get(tableId);
    if (!tableRoom) {
      tableRoom = new Map();
      this.rooms.set(tableId, tableRoom);
    }
    let seatConns = tableRoom.get(seat);
    if (!seatConns) {
      seatConns = new Set();
      tableRoom.set(seat, seatConns);
    }
    seatConns.add(ws);
    this.lastPongAt.set(ws, Date.now());

    ws.on('pong', () => {
      this.lastPongAt.set(ws, Date.now());
    });

    ws.on('message', (data, isBinary) => {
      this.lastPongAt.set(ws, Date.now());
      if (!isBinary) return;
      this.handleBinaryFrame(tableId, seat, data);
    });

    ws.on('close', () => {
      this.unregister(tableId, seat, ws);
    });

    ws.on('error', () => {
      this.unregister(tableId, seat, ws);
    });
  }

  unregister(tableId: string, seat: Seat, ws: WebSocket): void {
    const tableRoom = this.rooms.get(tableId);
    if (!tableRoom) return;
    const seatConns = tableRoom.get(seat);
    if (!seatConns) return;
    seatConns.delete(ws);
    if (seatConns.size === 0) tableRoom.delete(seat);
    if (tableRoom.size === 0) this.rooms.delete(tableId);
  }

  private handleBinaryFrame(tableId: string, senderSeat: Seat, data: WebSocket.RawData): void {
    const buf = Buffer.isBuffer(data)
      ? Buffer.from(data)
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data as ArrayBuffer);

    if (buf.length < 3 || buf.length > MAX_VOICE_PACKET_BYTES) return;
    if (buf[0] !== VOICE_FRAME_AUDIO) return;

    // Stamp authenticated sender seat in byte 1 so clients cannot spoof seats
    buf[1] = senderSeat & 0x03;

    const tableRoom = this.rooms.get(tableId);
    if (!tableRoom) return;

    // Relay ONLY to other seats at the same table (R56: never echo back to sender)
    for (const [otherSeat, conns] of tableRoom.entries()) {
      if (otherSeat === senderSeat) continue;
      for (const ws of [...conns]) {
        if (ws.readyState !== ws.OPEN) continue;
        if (ws.bufferedAmount > MAX_VOICE_BUFFERED_BYTES) {
          // Drop voice packet for congested receiver rather than buffering endlessly
          continue;
        }
        try {
          ws.send(buf, { binary: true });
        } catch {
          // ignore send errors
        }
      }
    }
  }

  closeTable(tableId: string): void {
    const tableRoom = this.rooms.get(tableId);
    if (!tableRoom) return;
    for (const conns of tableRoom.values()) {
      for (const ws of conns) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    }
    this.rooms.delete(tableId);
  }

  closeAllRooms(): void {
    for (const tableRoom of this.rooms.values()) {
      for (const conns of tableRoom.values()) {
        for (const ws of conns) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      }
    }
    this.rooms.clear();
  }

  closeAll(): void {
    this.closed = true;
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.closeAllRooms();
  }
}
