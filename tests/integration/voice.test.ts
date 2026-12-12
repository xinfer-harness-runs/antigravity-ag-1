import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import WebSocket from 'ws';
import { createServerInstance, type ServerInstance } from '../../src/server/app.js';

async function apiJson(
  port: number,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

async function signUpAndSignIn(port: number, email: string, displayName: string) {
  await apiJson(port, '/api/signup', {
    method: 'POST',
    body: { email, password: 'password123', displayName },
  });
  const res = await apiJson(port, '/api/signin', {
    method: 'POST',
    body: { email, password: 'password123' },
  });
  return { token: res.json.token as string, userId: res.json.userId as string };
}

function connectWsWithFirstMessage(url: string): Promise<{ ws: WebSocket; firstMessage: any }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('message', (data) => resolve({ ws, firstMessage: JSON.parse(data.toString()) }));
    ws.once('error', reject);
  });
}

describe('Room voice API and state (R54, R59)', () => {
  let srv: ServerInstance;

  beforeEach(async () => {
    srv = await createServerInstance({ port: 0, testMode: true });
  });

  afterEach(async () => {
    await srv.close();
  });

  it('defaults roomVoice to true for private tables and false when opted out or 3-bot table', async () => {
    const alice = await signUpAndSignIn(srv.port, 'alice_v1@example.com', 'Alice');

    // Private table without roomVoice field -> roomVoice: true (R54)
    const createDefault = await apiJson(srv.port, '/api/tables', {
      method: 'POST',
      token: alice.token,
      body: { private: true },
    });
    expect(createDefault.status).toBe(201);
    expect(createDefault.json.tableId).toBeTruthy();
    expect(createDefault.json.seat).toBe(0);
    expect(createDefault.json.seatToken).toBeTruthy();

    const lobbyDefault = await apiJson(srv.port, `/api/tables/${createDefault.json.tableId}`, {
      token: alice.token,
    });
    expect(lobbyDefault.status).toBe(200);
    expect(lobbyDefault.json.roomVoice).toBe(true);

    // Private table with roomVoice: false -> roomVoice: false (R54)
    const createOff = await apiJson(srv.port, '/api/tables', {
      method: 'POST',
      token: alice.token,
      body: { private: true, roomVoice: false },
    });
    expect(createOff.status).toBe(201);

    const lobbyOff = await apiJson(srv.port, `/api/tables/${createOff.json.tableId}`, {
      token: alice.token,
    });
    expect(lobbyOff.status).toBe(200);
    expect(lobbyOff.json.roomVoice).toBe(false);

    // Table with three bots -> always roomVoice: false (R54)
    const createBots = await apiJson(srv.port, '/api/tables', {
      method: 'POST',
      token: alice.token,
      body: { private: false, roomVoice: true },
    });
    expect(createBots.status).toBe(201);

    const lobbyBots = await apiJson(srv.port, `/api/tables/${createBots.json.tableId}`, {
      token: alice.token,
    });
    expect(lobbyBots.status).toBe(200);
    expect(lobbyBots.json.roomVoice).toBe(false);

    // WS state message includes roomVoice
    const { ws, firstMessage: stateMsg } = await connectWsWithFirstMessage(
      `ws://127.0.0.1:${srv.port}/ws?token=${createDefault.json.seatToken}`,
    );
    expect(stateMsg.type).toBe('state');
    expect(stateMsg.roomVoice).toBe(true);
    ws.close();
  });

  it('rejects /ws/voice with missing/unknown token or table without roomVoice', async () => {
    const alice = await signUpAndSignIn(srv.port, 'alice_v2@example.com', 'Alice');
    const noVoice = await apiJson(srv.port, '/api/tables', {
      method: 'POST',
      token: alice.token,
      body: { private: true, roomVoice: false },
    });

    const waitCloseCode = (url: string) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(url);
        ws.once('close', (code) => resolve(code));
      });

    expect(await waitCloseCode(`ws://127.0.0.1:${srv.port}/ws/voice`)).toBe(4000);
    expect(await waitCloseCode(`ws://127.0.0.1:${srv.port}/ws/voice?token=nonexistent`)).toBe(4000);
    expect(await waitCloseCode(`ws://127.0.0.1:${srv.port}/ws/voice?token=${noVoice.json.seatToken}`)).toBe(4003);
  });

  it('relays binary voice frames to other seats with authenticated seat byte, never echoes to sender, and never sends to /ws (R56, R61)', async () => {
    const alice = await signUpAndSignIn(srv.port, 'alice_v3@example.com', 'Alice');
    const bob = await signUpAndSignIn(srv.port, 'bob_v3@example.com', 'Bob');

    const created = await apiJson(srv.port, '/api/tables', {
      method: 'POST',
      token: alice.token,
      body: { private: true, roomVoice: true },
    });
    const tableId = created.json.tableId as string;
    const aliceSeatToken = created.json.seatToken as string;

    await apiJson(srv.port, `/api/tables/${tableId}/invite`, {
      method: 'POST',
      token: alice.token,
      body: { email: 'bob_v3@example.com' },
    });
    const joined = await apiJson(srv.port, `/api/tables/${tableId}/join`, {
      method: 'POST',
      token: bob.token,
    });
    const bobSeatToken = joined.json.seatToken as string;

    // Connect Alice & Bob to /ws/voice, and Bob also to /ws (simulating seat protocol client)
    const openWs = (url: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });

    const aliceVoice = await openWs(`ws://127.0.0.1:${srv.port}/ws/voice?token=${aliceSeatToken}`);
    const bobVoice = await openWs(`ws://127.0.0.1:${srv.port}/ws/voice?token=${bobSeatToken}`);
    const { ws: bobGameWs } = await connectWsWithFirstMessage(
      `ws://127.0.0.1:${srv.port}/ws?token=${bobSeatToken}`,
    );

    const aliceReceived: Buffer[] = [];
    const bobReceived: Buffer[] = [];
    const bobGameBinary: Buffer[] = [];

    aliceVoice.on('message', (data, isBinary) => {
      if (isBinary) aliceReceived.push(Buffer.from(data as Buffer));
    });
    bobVoice.on('message', (data, isBinary) => {
      if (isBinary) bobReceived.push(Buffer.from(data as Buffer));
    });
    bobGameWs.on('message', (data, isBinary) => {
      if (isBinary) bobGameBinary.push(Buffer.from(data as Buffer));
    });

    // Alice sends a voice frame with spoofed seat byte 3 -> server must stamp seat 0
    const payloadFromAlice = Buffer.from([0x01, 0x03, 0xaa, 0xbb, 0xcc, 0xdd]);
    aliceVoice.send(payloadFromAlice, { binary: true });

    // Bob sends a voice frame -> server must stamp seat 1 and relay only to Alice
    const payloadFromBob = Buffer.from([0x01, 0x00, 0x11, 0x22, 0x33]);
    bobVoice.send(payloadFromBob, { binary: true });

    await new Promise((r) => setTimeout(r, 150));

    // Bob receives Alice's frame with seat stamped to 0
    expect(bobReceived.length).toBe(1);
    expect(Array.from(bobReceived[0])).toEqual([0x01, 0x00, 0xaa, 0xbb, 0xcc, 0xdd]);

    // Alice receives Bob's frame with seat stamped to 1 (and NOT her own frame!)
    expect(aliceReceived.length).toBe(1);
    expect(Array.from(aliceReceived[0])).toEqual([0x01, 0x01, 0x11, 0x22, 0x33]);

    // Seat protocol /ws receives zero binary frames (R61)
    expect(bobGameBinary.length).toBe(0);

    aliceVoice.close();
    bobVoice.close();
    bobGameWs.close();
  });
});
