import {
  type MatchState,
  type Seat,
  compareCardRank,
  findHint,
  getAllowedReturnTributeCards,
  getAllowedTributeCards,
  resolvePlay,
} from '../rules/index.js';
import type { SeatActionMessage } from './bot.js';
import type { ClientStateMessage } from './tableManager.js';

export interface ModelPlayer {
  readonly modelName: string;
  chooseAction(state: ClientStateMessage, signal: AbortSignal): Promise<SeatActionMessage>;
}

export interface ModelPlayerOptions {
  apiKey?: string;
  fetchFn?: typeof fetch;
}

class FakeModelPlayer implements ModelPlayer {
  readonly modelName = 'fake';

  async chooseAction(state: ClientStateMessage, _signal: AbortSignal): Promise<SeatActionMessage> {
    const handLevel = state.handLevel;
    if (!handLevel) {
      return { type: 'pass' };
    }

    if (state.phase === 'tribute') {
      const allowed = getAllowedTributeCards(state.hand, handLevel);
      return { type: 'tribute', card: allowed[0] };
    }

    if (state.phase === 'returnTribute') {
      const allowed = getAllowedReturnTributeCards(state.hand, handLevel);
      const sorted = [...allowed].sort((a, b) => compareCardRank(a, b, handLevel));
      return { type: 'returnTribute', card: sorted[0] };
    }

    const topReading = state.trick.top ? resolvePlay(state.trick.top.cards, handLevel, null) : null;
    const hint = findHint(state.hand, handLevel, topReading);
    if (hint && hint.length > 0) {
      return { type: 'play', cards: hint };
    }
    if (state.trick.top !== null) {
      return { type: 'pass' };
    }
    const sorted = [...state.hand].sort((a, b) => compareCardRank(a, b, handLevel));
    return { type: 'play', cards: [sorted[0]] };
  }
}

class FakeIllegalModelPlayer implements ModelPlayer {
  readonly modelName = 'fake-illegal';

  async chooseAction(state: ClientStateMessage, _signal: AbortSignal): Promise<SeatActionMessage> {
    if (state.phase === 'tribute') {
      return { type: 'tribute', card: 'INVALID' };
    }
    if (state.phase === 'returnTribute') {
      return { type: 'returnTribute', card: 'INVALID' };
    }
    return { type: 'play', cards: ['INVALID'] };
  }
}

class AnthropicModelPlayer implements ModelPlayer {
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    public readonly modelName: string,
    options: ModelPlayerOptions = {},
  ) {
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '';
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async chooseAction(state: ClientStateMessage, signal: AbortSignal): Promise<SeatActionMessage> {
    if (!this.apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured');
    }

    const systemPrompt =
      'You are playing Guandan. Reply with ONLY one JSON object matching one of: ' +
      '{"type":"play","cards":["3S"]}, {"type":"pass"}, {"type":"tribute","card":"BJ"}, or {"type":"returnTribute","card":"4C"}. ' +
      'No prose, no explanation.';

    const userPrompt = JSON.stringify({
      phase: state.phase,
      seat: state.seat,
      handLevel: state.handLevel,
      hand: state.hand,
      trick: state.trick,
      cardsLeft: state.cardsLeft,
      levels: state.levels,
    });

    const res = await this.fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: this.modelName,
        max_tokens: 256,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
      signal,
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error: ${res.status}`);
    }

    const data = (await res.json()) as { content?: { type?: string; text?: string }[] };
    const textBlock = data.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
    const rawText = (textBlock?.text ?? '').trim();
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as SeatActionMessage;
    return parsed;
  }
}

export function createModelPlayer(modelName?: string | null, options: ModelPlayerOptions = {}): ModelPlayer {
  const name = (modelName || process.env.AI_MODEL || 'fake').trim();
  if (name === 'fake') {
    return new FakeModelPlayer();
  }
  if (name === 'fake-illegal') {
    return new FakeIllegalModelPlayer();
  }
  return new AnthropicModelPlayer(name, options);
}

/**
 * R42 fallback for an AI player whose answer is illegal or late:
 * - following: pass
 * - leading: lowest single card by R2.1
 * - tribute: card R7.3 picks
 * - returnTribute: lowest allowed return card by R7.5 / R2.1
 */
export function getAiFallbackAction(state: MatchState, seat: Seat): SeatActionMessage | null {
  if (!state.pending.includes(seat)) return null;
  const hand = state.hands[seat];
  const handLevel = state.handLevel;
  if (!handLevel || hand.length === 0) return null;

  if (state.phase === 'tribute') {
    const allowed = getAllowedTributeCards(hand, handLevel);
    return { type: 'tribute', card: allowed[0] };
  }

  if (state.phase === 'returnTribute') {
    const allowed = getAllowedReturnTributeCards(hand, handLevel);
    const sorted = [...allowed].sort((a, b) => compareCardRank(a, b, handLevel));
    return { type: 'returnTribute', card: sorted[0] };
  }

  if (state.phase === 'play' && state.turn === seat) {
    if (state.trick.top !== null) {
      return { type: 'pass' };
    }
    const sorted = [...hand].sort((a, b) => compareCardRank(a, b, handLevel));
    return { type: 'play', cards: [sorted[0]] };
  }

  return null;
}
