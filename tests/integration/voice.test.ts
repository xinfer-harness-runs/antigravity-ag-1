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
});
