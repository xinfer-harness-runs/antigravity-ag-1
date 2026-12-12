import {
  type CardCode,
  type CardRank,
  type Rank,
  type Suit,
  RANKS,
  SUITS,
  parseCard,
  isWildHeart,
  getRankStrength,
} from './cards.js';

export type CombinationType =
  | 'single'
  | 'pair'
  | 'triple'
  | 'fullHouse'
  | 'straight'
  | 'threeConsecutivePairs'
  | 'twoConsecutiveTriples'
  | 'bomb'
  | 'straightFlush'
  | 'fourJokers';

export interface PlayReading {
  type: CombinationType;
  size: number;
  /** For rank-based combinations (single, pair, triple, fullHouse, bomb). */
  primaryRank?: CardRank;
  /** R2.1 strength for rank-based combinations. */
  rankStrength: number;
  /** Natural highest value for sequence combinations (A-2-3-4-5 => 5, 10-J-Q-K-A => 14). */
  highNatural?: number;
  /** 0 for non-bombs; 1..9 for bomb tiers per R3.3. */
  bombTier: number;
}

const NATURAL_SEQ: readonly Rank[] = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
];

function getBombTier(type: CombinationType, size: number): number {
  if (type === 'fourJokers') return 9;
  if (type === 'straightFlush') return 3;
  if (type === 'bomb') {
    if (size === 4) return 1;
    if (size === 5) return 2;
    if (size >= 6 && size <= 10) return size - 2; // 6->4, 7->5, 8->6, 9->7, 10->8
  }
  return 0;
}

export function isBombTier(reading: PlayReading): boolean {
  return reading.bombTier > 0;
}

export function canBeat(candidate: PlayReading, top: PlayReading): boolean {
  if (candidate.bombTier > 0) {
    if (top.bombTier === 0) return true;
    if (candidate.bombTier !== top.bombTier) {
      return candidate.bombTier > top.bombTier;
    }
    // Same bomb tier
    if (candidate.type === 'straightFlush') {
      return (candidate.highNatural ?? 0) > (top.highNatural ?? 0);
    }
    if (candidate.type === 'bomb') {
      return candidate.rankStrength > top.rankStrength;
    }
    return false;
  }

  if (top.bombTier > 0) return false;
  if (candidate.type !== top.type || candidate.size !== top.size) return false;

  if (
    candidate.type === 'straight' ||
    candidate.type === 'threeConsecutivePairs' ||
    candidate.type === 'twoConsecutiveTriples'
  ) {
    return (candidate.highNatural ?? 0) > (top.highNatural ?? 0);
  }
  return candidate.rankStrength > top.rankStrength;
}

const TYPE_PRIORITY: Record<CombinationType, number> = {
  fourJokers: 100,
  bomb: 90,
  straightFlush: 85,
  twoConsecutiveTriples: 60,
  threeConsecutivePairs: 50,
  fullHouse: 40,
  straight: 30,
  triple: 20,
  pair: 10,
  single: 5,
};

function compareReadingsForHighest(a: PlayReading, b: PlayReading): number {
  if (a.bombTier !== b.bombTier) return a.bombTier - b.bombTier;
  if (a.type !== b.type) return TYPE_PRIORITY[a.type] - TYPE_PRIORITY[b.type];
  if (a.highNatural !== undefined && b.highNatural !== undefined) {
    return a.highNatural - b.highNatural;
  }
  return a.rankStrength - b.rankStrength;
}

export function getAllReadings(cards: readonly CardCode[], handLevel: Rank): PlayReading[] {
  const n = cards.length;
  if (n === 0 || n > 10) return [];

  const readings: PlayReading[] = [];
  const wilds: CardCode[] = [];
  const nonWilds: { code: CardCode; rank: CardRank; suit: Suit | null }[] = [];

  for (const code of cards) {
    if (isWildHeart(code, handLevel)) {
      wilds.push(code);
    } else {
      const parsed = parseCard(code);
      nonWilds.push({ code, rank: parsed.rank, suit: parsed.suit });
    }
  }

  const w = wilds.length;
  const hasJoker = nonWilds.some((c) => c.rank === 'SJ' || c.rank === 'BJ');

  // 1. Single
  if (n === 1) {
    const rank = parseCard(cards[0]).rank;
    readings.push({
      type: 'single',
      size: 1,
      primaryRank: rank,
      rankStrength: getRankStrength(rank, handLevel),
      bombTier: 0,
    });
    return readings;
  }

  // 2. Pair
  if (n === 2) {
    if (w === 0) {
      if (nonWilds[0].rank === nonWilds[1].rank) {
        const rank = nonWilds[0].rank;
        readings.push({
          type: 'pair',
          size: 2,
          primaryRank: rank,
          rankStrength: getRankStrength(rank, handLevel),
          bombTier: 0,
        });
      }
    } else if (w === 1) {
      if (!hasJoker) {
        const rank = nonWilds[0].rank;
        readings.push({
          type: 'pair',
          size: 2,
          primaryRank: rank,
          rankStrength: getRankStrength(rank, handLevel),
          bombTier: 0,
        });
      }
    } else if (w === 2) {
      readings.push({
        type: 'pair',
        size: 2,
        primaryRank: handLevel,
        rankStrength: getRankStrength(handLevel, handLevel),
        bombTier: 0,
      });
    }
    return readings;
  }

  // 3. Triple
  if (n === 3) {
    if (!hasJoker) {
      const ranks = new Set(nonWilds.map((c) => c.rank));
      if (ranks.size === 1) {
        const rank = nonWilds[0].rank;
        readings.push({
          type: 'triple',
          size: 3,
          primaryRank: rank,
          rankStrength: getRankStrength(rank, handLevel),
          bombTier: 0,
        });
      }
    }
    return readings;
  }

  // 10. Four jokers
  if (n === 4 && w === 0) {
    let sj = 0;
    let bj = 0;
    for (const c of nonWilds) {
      if (c.rank === 'SJ') sj++;
      else if (c.rank === 'BJ') bj++;
    }
    if (sj === 2 && bj === 2) {
      readings.push({
        type: 'fourJokers',
        size: 4,
        rankStrength: 100,
        bombTier: 9,
      });
      return readings;
    }
  }

  if (hasJoker) {
    return readings;
  }

  // Count non-wild ranks
  const rankCounts = new Map<Rank, number>();
  for (const c of nonWilds) {
    const r = c.rank as Rank;
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
  }

  // 8. Bomb (4 to 10 cards of one rank)
  if (n >= 4 && n <= 10 && rankCounts.size === 1) {
    const rank = nonWilds[0].rank as Rank;
    readings.push({
      type: 'bomb',
      size: n,
      primaryRank: rank,
      rankStrength: getRankStrength(rank, handLevel),
      bombTier: getBombTier('bomb', n),
    });
  }

  // 4. Full house (5 cards)
  if (n === 5 && rankCounts.size <= 2) {
    for (const tripleRank of RANKS) {
      for (const pairRank of RANKS) {
        if (tripleRank === pairRank) continue;
        let valid = true;
        for (const r of rankCounts.keys()) {
          if (r !== tripleRank && r !== pairRank) {
            valid = false;
            break;
          }
        }
        if (!valid) continue;
        const tc = rankCounts.get(tripleRank) ?? 0;
        const pc = rankCounts.get(pairRank) ?? 0;
        if (tc <= 3 && pc <= 2 && 3 - tc + (2 - pc) === w) {
          readings.push({
            type: 'fullHouse',
            size: 5,
            primaryRank: tripleRank,
            rankStrength: getRankStrength(tripleRank, handLevel),
            bombTier: 0,
          });
        }
      }
    }
  }

  // 5 & 9. Straight and Straight Flush (5 cards)
  if (n === 5) {
    const suits = new Set(nonWilds.map((c) => c.suit));
    const canBeFlush = suits.size <= 1;

    for (let start = 0; start <= NATURAL_SEQ.length - 5; start++) {
      const windowRanks = new Set(NATURAL_SEQ.slice(start, start + 5));
      let valid = true;
      for (const [r, cnt] of rankCounts) {
        if (!windowRanks.has(r) || cnt > 1) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;
      const highNatural = start + 5; // start=0 (A-2-3-4-5) => 5; start=9 (10-J-Q-K-A) => 14
      if (canBeFlush) {
        readings.push({
          type: 'straightFlush',
          size: 5,
          rankStrength: highNatural,
          highNatural,
          bombTier: 3,
        });
      } else {
        readings.push({
          type: 'straight',
          size: 5,
          rankStrength: highNatural,
          highNatural,
          bombTier: 0,
        });
      }
    }
  }

  // 6. Three consecutive pairs (6 cards)
  if (n === 6) {
    for (let start = 0; start <= NATURAL_SEQ.length - 3; start++) {
      const windowRanks = new Set(NATURAL_SEQ.slice(start, start + 3));
      let valid = true;
      for (const [r, cnt] of rankCounts) {
        if (!windowRanks.has(r) || cnt > 2) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;
      const highNatural = start + 3; // start=0 (A-2-3) => 3; start=11 (Q-K-A) => 14
      readings.push({
        type: 'threeConsecutivePairs',
        size: 6,
        rankStrength: highNatural,
        highNatural,
        bombTier: 0,
      });
    }
  }

  // 7. Two consecutive triples (6 cards)
  if (n === 6) {
    for (let start = 0; start <= NATURAL_SEQ.length - 2; start++) {
      const windowRanks = new Set(NATURAL_SEQ.slice(start, start + 2));
      let valid = true;
      for (const [r, cnt] of rankCounts) {
        if (!windowRanks.has(r) || cnt > 3) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;
      const highNatural = start + 2; // start=0 (A-2) => 2; start=12 (K-A) => 14
      readings.push({
        type: 'twoConsecutiveTriples',
        size: 6,
        rankStrength: highNatural,
        highNatural,
        bombTier: 0,
      });
    }
  }

  return readings;
}

/**
 * Resolve a play per R4.1:
 * - Leading (topPlay is null/undefined): returns the highest valid reading.
 * - Following (topPlay provided): only readings of the combination being followed count,
 *   unless a bomb-tier reading beats topPlay. Returns the highest reading that beats topPlay,
 *   or null if no reading beats topPlay.
 */
export function resolvePlay(
  cards: readonly CardCode[],
  handLevel: Rank,
  topPlay?: PlayReading | null,
): PlayReading | null {
  const readings = getAllReadings(cards, handLevel);
  if (readings.length === 0) return null;

  if (!topPlay) {
    readings.sort(compareReadingsForHighest);
    return readings[readings.length - 1];
  }

  const beating = readings.filter((r) => canBeat(r, topPlay));
  if (beating.length === 0) return null;
  beating.sort(compareReadingsForHighest);
  return beating[beating.length - 1];
}

function getOrderedRanks(handLevel: Rank): CardRank[] {
  const all: CardRank[] = [...RANKS, 'SJ', 'BJ'];
  return all.sort((a, b) => getRankStrength(a, handLevel) - getRankStrength(b, handLevel));
}

function findSequenceCards(
  nonWildsByRank: Map<CardRank, CardCode[]>,
  wilds: CardCode[],
  windowRanks: readonly Rank[],
  mult: number,
  requireNonFlush: boolean,
): CardCode[] | null {
  const picked: CardCode[] = [];
  let wildsNeeded = 0;

  for (const r of windowRanks) {
    const avail = nonWildsByRank.get(r) ?? [];
    const take = Math.min(avail.length, mult);
    for (let i = 0; i < take; i++) {
      picked.push(avail[i]);
    }
    wildsNeeded += mult - take;
  }

  if (wildsNeeded > wilds.length) return null;

  if (requireNonFlush && mult === 1) {
    // Check if picked non-wilds are all one suit; if so, try swapping one rank to another suit
    const suits = new Set(picked.map((c) => parseCard(c).suit));
    if (suits.size === 1) {
      let swapped = false;
      for (let idx = 0; idx < picked.length; idx++) {
        const r = parseCard(picked[idx]).rank;
        const avail = nonWildsByRank.get(r) ?? [];
        const alt = avail.find((c) => parseCard(c).suit !== parseCard(picked[idx]).suit);
        if (alt) {
          picked[idx] = alt;
          swapped = true;
          break;
        }
      }
      if (!swapped) {
        // Would be a straight flush rather than a plain straight
        return null;
      }
    }
  }

  for (let i = 0; i < wildsNeeded; i++) {
    picked.push(wilds[i]);
  }
  return picked;
}

function findBombBeating(
  nonWildsByRank: Map<CardRank, CardCode[]>,
  wilds: CardCode[],
  handLevel: Rank,
  topPlay: PlayReading,
): CardCode[] | null {
  const orderedNonJokerRanks = RANKS.slice().sort(
    (a, b) => getRankStrength(a, handLevel) - getRankStrength(b, handLevel),
  );

  // Helper to check bombs of exact size `size`
  const tryBombSize = (size: number): CardCode[] | null => {
    for (const r of orderedNonJokerRanks) {
      const avail = nonWildsByRank.get(r) ?? [];
      if (avail.length === 0) continue;
      if (avail.length + wilds.length < size) continue;
      // Avoid using wilds if we can use pure cards, and avoid splitting larger bombs if possible
      const takeNonWild = Math.min(avail.length, size);
      const needWild = size - takeNonWild;
      const cards = [...avail.slice(0, takeNonWild), ...wilds.slice(0, needWild)];
      const reading = resolvePlay(cards, handLevel, topPlay);
      if (reading && reading.type === 'bomb' && reading.size === size) {
        return cards;
      }
    }
    return null;
  };

  // Tier 1: 4-card bomb
  const b4 = tryBombSize(4);
  if (b4) return b4;

  // Tier 2: 5-card bomb
  const b5 = tryBombSize(5);
  if (b5) return b5;

  // Tier 3: Straight flush
  for (let start = 0; start <= NATURAL_SEQ.length - 5; start++) {
    const windowRanks = NATURAL_SEQ.slice(start, start + 5);
    for (const suit of SUITS) {
      const picked: CardCode[] = [];
      let wildsNeeded = 0;
      for (const r of windowRanks) {
        const avail = (nonWildsByRank.get(r) ?? []).filter((c) => parseCard(c).suit === suit);
        if (avail.length > 0) {
          picked.push(avail[0]);
        } else {
          wildsNeeded++;
        }
      }
      if (wildsNeeded <= wilds.length && picked.length > 0) {
        const cards = [...picked, ...wilds.slice(0, wildsNeeded)];
        const reading = resolvePlay(cards, handLevel, topPlay);
        if (reading && reading.type === 'straightFlush') {
          return cards;
        }
      }
    }
  }

  // Tiers 4..8: 6..10-card bombs
  for (let size = 6; size <= 10; size++) {
    const b = tryBombSize(size);
    if (b) return b;
  }

  // Tier 9: Four jokers
  const sjs = nonWildsByRank.get('SJ') ?? [];
  const bjs = nonWildsByRank.get('BJ') ?? [];
  if (sjs.length === 2 && bjs.length === 2) {
    const cards: CardCode[] = ['SJ', 'SJ', 'BJ', 'BJ'];
    if (resolvePlay(cards, handLevel, topPlay)) {
      return cards;
    }
  }

  return null;
}

/**
 * Find a legal play for "Hint" (R21) and built-in bots (R12).
 * Returns null only when following and no legal play beats topPlay.
 */
export function findHint(
  hand: readonly CardCode[],
  handLevel: Rank,
  topPlay: PlayReading | null,
): CardCode[] | null {
  if (hand.length === 0) return null;

  // If the whole hand is a single legal play (and beats topPlay if following), play it to finish!
  const wholeReading = resolvePlay(hand, handLevel, topPlay);
  if (wholeReading) {
    return [...hand];
  }

  const wilds: CardCode[] = [];
  const nonWildsByRank = new Map<CardRank, CardCode[]>();
  for (const c of hand) {
    if (isWildHeart(c, handLevel)) {
      wilds.push(c);
    } else {
      const r = parseCard(c).rank;
      const list = nonWildsByRank.get(r) ?? [];
      list.push(c);
      nonWildsByRank.set(r, list);
    }
  }

  const orderedRanks = getOrderedRanks(handLevel);

  if (!topPlay) {
    // Leading: pick lowest non-bomb group (1, 2, or 3 of a kind) to avoid breaking bombs
    for (const r of orderedRanks) {
      const avail = nonWildsByRank.get(r);
      if (avail && avail.length > 0 && avail.length < 4) {
        if (r === 'SJ' || r === 'BJ') {
          return avail.length === 2 ? [avail[0], avail[1]] : [avail[0]];
        }
        return [...avail];
      }
    }
    // Otherwise play lowest bomb or wild heart
    for (const r of orderedRanks) {
      const avail = nonWildsByRank.get(r);
      if (avail && avail.length > 0) {
        return [...avail];
      }
    }
    return [wilds[0]];
  }

  // Following: try same non-bomb combination first
  if (!isBombTier(topPlay)) {
    if (topPlay.type === 'single') {
      // Prefer exact singletons first, then any card
      for (const preferSingle of [true, false]) {
        for (const r of orderedRanks) {
          if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
          const avail = nonWildsByRank.get(r);
          if (avail && avail.length > 0 && (!preferSingle || avail.length === 1)) {
            return [avail[0]];
          }
        }
      }
      if (wilds.length > 0 && getRankStrength(handLevel, handLevel) > topPlay.rankStrength) {
        return [wilds[0]];
      }
    } else if (topPlay.type === 'pair') {
      // Prefer natural pairs (without wilds) first
      for (const r of orderedRanks) {
        if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
        const avail = nonWildsByRank.get(r);
        if (avail && avail.length >= 2 && avail.length < 4) {
          return [avail[0], avail[1]];
        }
      }
      // Natural pairs even from >=4
      for (const r of orderedRanks) {
        if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
        const avail = nonWildsByRank.get(r);
        if (avail && avail.length >= 2) {
          return [avail[0], avail[1]];
        }
      }
      // With 1 wild
      if (wilds.length >= 1) {
        for (const r of orderedRanks) {
          if (r === 'SJ' || r === 'BJ') continue;
          if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
          const avail = nonWildsByRank.get(r);
          if (avail && avail.length >= 1) {
            return [avail[0], wilds[0]];
          }
        }
      }
      if (wilds.length === 2 && getRankStrength(handLevel, handLevel) > topPlay.rankStrength) {
        return [wilds[0], wilds[1]];
      }
    } else if (topPlay.type === 'triple') {
      for (const useWilds of [false, true]) {
        for (const r of orderedRanks) {
          if (r === 'SJ' || r === 'BJ') continue;
          if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
          const avail = nonWildsByRank.get(r) ?? [];
          if (!useWilds && avail.length >= 3) {
            return [avail[0], avail[1], avail[2]];
          }
          if (useWilds && avail.length >= 1 && avail.length + wilds.length >= 3) {
            const need = 3 - Math.min(avail.length, 3);
            return [...avail.slice(0, 3 - need), ...wilds.slice(0, need)];
          }
        }
      }
    } else if (topPlay.type === 'fullHouse') {
      for (const r of orderedRanks) {
        if (r === 'SJ' || r === 'BJ') continue;
        if (getRankStrength(r, handLevel) <= topPlay.rankStrength) continue;
        const tAvail = nonWildsByRank.get(r) ?? [];
        if (tAvail.length === 0) continue;
        const tTake = Math.min(tAvail.length, 3);
        const tNeed = 3 - tTake;
        if (tNeed > wilds.length) continue;
        const remWilds = wilds.slice(tNeed);

        // Find lowest distinct pair
        for (const pr of orderedRanks) {
          if (pr === r || pr === 'SJ' || pr === 'BJ') continue;
          const pAvail = nonWildsByRank.get(pr) ?? [];
          if (pAvail.length === 0) continue;
          const pTake = Math.min(pAvail.length, 2);
          const pNeed = 2 - pTake;
          if (pNeed <= remWilds.length) {
            const cards = [
              ...tAvail.slice(0, tTake),
              ...wilds.slice(0, tNeed),
              ...pAvail.slice(0, pTake),
              ...remWilds.slice(0, pNeed),
            ];
            if (resolvePlay(cards, handLevel, topPlay)) {
              return cards;
            }
          }
        }
      }
    } else if (topPlay.type === 'straight') {
      for (let start = 0; start <= NATURAL_SEQ.length - 5; start++) {
        if (start + 5 <= (topPlay.highNatural ?? 0)) continue;
        const found = findSequenceCards(
          nonWildsByRank,
          wilds,
          NATURAL_SEQ.slice(start, start + 5),
          1,
          true,
        );
        if (found && resolvePlay(found, handLevel, topPlay)) return found;
      }
    } else if (topPlay.type === 'threeConsecutivePairs') {
      for (let start = 0; start <= NATURAL_SEQ.length - 3; start++) {
        if (start + 3 <= (topPlay.highNatural ?? 0)) continue;
        const found = findSequenceCards(
          nonWildsByRank,
          wilds,
          NATURAL_SEQ.slice(start, start + 3),
          2,
          false,
        );
        if (found && resolvePlay(found, handLevel, topPlay)) return found;
      }
    } else if (topPlay.type === 'twoConsecutiveTriples') {
      for (let start = 0; start <= NATURAL_SEQ.length - 2; start++) {
        if (start + 2 <= (topPlay.highNatural ?? 0)) continue;
        const found = findSequenceCards(
          nonWildsByRank,
          wilds,
          NATURAL_SEQ.slice(start, start + 2),
          3,
          false,
        );
        if (found && resolvePlay(found, handLevel, topPlay)) return found;
      }
    }
  }

  // Otherwise try bombs
  return findBombBeating(nonWildsByRank, wilds, handLevel, topPlay);
}
