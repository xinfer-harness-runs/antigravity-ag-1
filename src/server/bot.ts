import {
  type MatchState,
  type Seat,
  compareCardRank,
  findHint,
  getAllowedTributeCards,
  getAllowedReturnTributeCards,
} from '../rules/index.js';

export type SeatActionMessage =
  | { type: 'play'; cards: string[] }
  | { type: 'pass' }
  | { type: 'tribute'; card: string }
  | { type: 'returnTribute'; card: string };

/**
 * Built-in bot decision function (R12).
 * Always produces a legal seat protocol message and never stalls a hand.
 */
export function chooseBotAction(state: MatchState, seat: Seat): SeatActionMessage | null {
  if (!state.pending.includes(seat)) return null;
  const hand = state.hands[seat];
  const handLevel = state.handLevel;
  if (!handLevel) return null;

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
    const top = state.trick.top ? state.trick.top.reading : null;
    // Simple partnership awareness: if partner currently holds the top play with a high card, pass sometimes
    if (top && state.trick.top && state.trick.top.seat === ((seat + 2) % 4)) {
      if (top.bombTier > 0 || top.rankStrength >= 12) {
        return { type: 'pass' };
      }
    }
    const hint = findHint(hand, handLevel, top);
    if (hint && hint.length > 0) {
      return { type: 'play', cards: hint };
    }
    if (top !== null) {
      return { type: 'pass' };
    }
    // Fallback when leading (should never happen since findHint always finds a lead)
    return { type: 'play', cards: [hand[hand.length - 1]] };
  }

  return null;
}
