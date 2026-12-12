import { describe, it, expect, vi } from 'vitest';
import { createModelPlayer, getAiFallbackAction } from '../../src/server/aiPlayer.js';
import type { ClientStateMessage } from '../../src/server/tableManager.js';
import { createMatchState, dealNextHand, createDeck } from '../../src/rules/index.js';

function makePlayState(overrides: Partial<ClientStateMessage> = {}): ClientStateMessage {
  return {
    type: 'state',
    tableId: 't1',
    matchId: 'm1',
    seat: 0,
    hand: ['3S', '4H', '5C', '2D'],
    phase: 'play',
    pending: [0],
    turn: 0,
    levels: ['2', '2'],
    handLevel: '2',
    trick: { leader: 0, top: null },
    lastPlays: [null, null, null, null],
    finished: [],
    cardsLeft: [4, 27, 27, 27],
    winner: null,
    lastFinished: null,
    tribute: null,
    timeout: null,
    turnDeadline: Date.now() + 30000,
    clockSeconds: 30,
    ...overrides,
  };
}

describe('AI player interface and adapters (R40-R42)', () => {
  it('fake model returns Hint play when leading, and pass when following with no beat', async () => {
    const fake = createModelPlayer('fake');
    const ac = new AbortController();

    const leadAction = await fake.chooseAction(makePlayState(), ac.signal);
    expect(leadAction.type).toBe('play');

    const followImpossible = await fake.chooseAction(
      makePlayState({
        hand: ['3S', '4H'],
        trick: { leader: 1, top: { seat: 1, cards: ['BJ'] } },
      }),
      ac.signal,
    );
    expect(followImpossible).toEqual({ type: 'pass' });
  });

  it('fake-illegal model always returns an illegal play', async () => {
    const illegal = createModelPlayer('fake-illegal');
    const ac = new AbortController();
    const action = await illegal.chooseAction(makePlayState(), ac.signal);
    expect(action).toEqual({ type: 'play', cards: ['INVALID'] });
  });

  it('Anthropic adapter calls Messages API and parses JSON action', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        content: [{ type: 'text', text: '```json\n{"type":"play","cards":["3S"]}\n```' }],
      }),
    }));

    const player = createModelPlayer('claude-haiku-5-5', {
      apiKey: 'test-key',
      fetchFn: mockFetch as any,
    });
    const action = await player.chooseAction(makePlayState(), new AbortController().signal);
    expect(action).toEqual({ type: 'play', cards: ['3S'] });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as any;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers['x-api-key']).toBe('test-key');
    expect(JSON.parse(init.body).model).toBe('claude-haiku-5-5');
  });

  it('getAiFallbackAction plays lowest single card by R2.1 when leading, passes when following', () => {
    const state = createMatchState({ levels: ['2', '2'], firstLeader: 0 });
    dealNextHand(state, createDeck());
    // At handLevel 2, 3 is lowest and 2 is above A
    state.hands[0] = ['2S', 'AS', '3D', '9C'];
    const leadFallback = getAiFallbackAction(state, 0);
    expect(leadFallback).toEqual({ type: 'play', cards: ['3D'] });

    state.trick.top = { seat: 1, cards: ['BJ'], reading: { type: 'single', count: 1, rankStrength: 100, bombTier: 0 } };
    const followFallback = getAiFallbackAction(state, 0);
    expect(followFallback).toEqual({ type: 'pass' });
  });
});
