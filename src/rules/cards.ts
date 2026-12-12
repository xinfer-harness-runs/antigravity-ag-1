export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export type Rank = (typeof RANKS)[number];

export const SUITS = ['S', 'H', 'C', 'D'] as const;
export type Suit = (typeof SUITS)[number];

export type CardRank = Rank | 'SJ' | 'BJ';
export type CardCode = `${Rank}${Suit}` | 'SJ' | 'BJ';

export interface ParsedCard {
  rank: CardRank;
  suit: Suit | null;
}

const VALID_CARD_SET = new Set<string>(['SJ', 'BJ']);
for (const rank of RANKS) {
  for (const suit of SUITS) {
    VALID_CARD_SET.add(`${rank}${suit}`);
  }
}

export function isValidCardCode(code: string): code is CardCode {
  return VALID_CARD_SET.has(code);
}

export function parseCard(code: CardCode): ParsedCard {
  if (code === 'SJ' || code === 'BJ') {
    return { rank: code, suit: null };
  }
  const suit = code.slice(-1) as Suit;
  const rank = code.slice(0, -1) as Rank;
  return { rank, suit };
}

export function createDeck(): CardCode[] {
  const deck: CardCode[] = [];
  for (let copy = 0; copy < 2; copy++) {
    for (const rank of RANKS) {
      for (const suit of SUITS) {
        deck.push(`${rank}${suit}` as CardCode);
      }
    }
    deck.push('SJ', 'BJ');
  }
  return deck;
}

export function shuffleDeck(deck: readonly CardCode[], rng: () => number = Math.random): CardCode[] {
  const result = [...deck];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function dealDeck(deck: readonly CardCode[]): [CardCode[], CardCode[], CardCode[], CardCode[]] {
  if (deck.length !== 108) {
    throw new Error(`Deck must have 108 cards, got ${deck.length}`);
  }
  const hands: [CardCode[], CardCode[], CardCode[], CardCode[]] = [[], [], [], []];
  for (let i = 0; i < 108; i++) {
    hands[i % 4].push(deck[i]);
  }
  return hands;
}

export function isWildHeart(card: CardCode, handLevel: Rank): boolean {
  return card === `${handLevel}H`;
}

/**
 * Rank strength per R2.1:
 * 2..A (excluding handLevel), then handLevel, then SJ, then BJ.
 */
export function getRankStrength(rank: CardRank, handLevel: Rank): number {
  if (rank === 'BJ') return 16;
  if (rank === 'SJ') return 15;
  if (rank === handLevel) return 14;
  return RANKS.indexOf(rank); // 0..12
}

export function compareCardRank(a: CardCode, b: CardCode, handLevel: Rank): number {
  const ra = parseCard(a).rank;
  const rb = parseCard(b).rank;
  return getRankStrength(ra, handLevel) - getRankStrength(rb, handLevel);
}

/**
 * Sort a hand from highest to lowest by R2.1 (wild hearts first among level cards, then suit order).
 */
export function sortHand(hand: readonly CardCode[], handLevel: Rank): CardCode[] {
  const suitOrder: Record<Suit, number> = { H: 0, S: 1, C: 2, D: 3 };
  return [...hand].sort((a, b) => {
    const diff = compareCardRank(b, a, handLevel);
    if (diff !== 0) return diff;
    const pa = parseCard(a);
    const pb = parseCard(b);
    if (pa.suit && pb.suit) {
      return suitOrder[pa.suit] - suitOrder[pb.suit];
    }
    return 0;
  });
}

export function nextLevel(current: Rank, delta: number): Rank {
  const idx = RANKS.indexOf(current);
  const nextIdx = Math.min(RANKS.length - 1, idx + delta);
  return RANKS[nextIdx];
}

export function isReturnTributeRank(rank: CardRank): boolean {
  // R7.5: 2, 3, 4, 5, 6, 7, 8, 9 or 10 of any suit, whatever the hand level
  const idx = RANKS.indexOf(rank as Rank);
  return idx >= 0 && idx <= 8; // '2' is 0, '10' is 8
}
