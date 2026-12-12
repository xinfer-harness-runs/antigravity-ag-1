import {
  type CardCode,
  type Rank,
  isValidCardCode,
  parseCard,
  isWildHeart,
  getRankStrength,
  compareCardRank,
  dealDeck,
  nextLevel,
  isReturnTributeRank,
  sortHand,
} from './cards.js';
import { type PlayReading, resolvePlay } from './combinations.js';

export type Seat = 0 | 1 | 2 | 3;
export type Team = 0 | 1;
export type Phase = 'waiting' | 'tribute' | 'returnTribute' | 'play' | 'handOver' | 'matchOver';

export interface TributeExchange {
  from: Seat;
  to: Seat;
  card: CardCode;
  returned: CardCode | null;
}

export interface TributeState {
  givers: Seat[];
  refused: boolean;
  exchanges: TributeExchange[];
}

export interface TrickTop {
  seat: Seat;
  cards: CardCode[];
  reading: PlayReading;
}

export interface TrickState {
  leader: Seat;
  top: TrickTop | null;
}

export type SeatLastPlay = { cards: CardCode[] } | 'pass' | null;

export interface TimeoutInfo {
  seat: Seat;
  action: 'pass' | 'tribute' | 'returnTribute' | 'wait';
}

export interface MatchState {
  phase: Phase;
  levels: [Rank, Rank];
  levelTeam: Team;
  handLevel: Rank | null;
  firstLeader: Seat;
  hands: [CardCode[], CardCode[], CardCode[], CardCode[]];
  pending: Seat[];
  turn: Seat | null;
  trick: TrickState;
  lastPlays: [SeatLastPlay, SeatLastPlay, SeatLastPlay, SeatLastPlay];
  passedSinceTop: Set<Seat>;
  finished: Seat[];
  lastFinished: Seat[] | null;
  tribute: TributeState | null;
  pendingTributeCards: Map<Seat, CardCode>;
  winner: Team | null;
  timeout: TimeoutInfo | null;
}

export type ActionErrorCode = 'notYourTurn' | 'badCards' | 'illegal';

export type ActionResult =
  | { ok: true }
  | { ok: false; code: ActionErrorCode; message: string };

export interface CreateMatchOptions {
  levels?: [Rank, Rank];
  levelTeam?: Team;
  firstLeader?: Seat;
}

export function createMatchState(options: CreateMatchOptions = {}): MatchState {
  const firstLeader =
    options.firstLeader !== undefined
      ? options.firstLeader
      : (Math.floor(Math.random() * 4) as Seat);

  return {
    phase: 'waiting',
    levels: options.levels ? [options.levels[0], options.levels[1]] : ['2', '2'],
    levelTeam: options.levelTeam ?? 0,
    handLevel: null,
    firstLeader,
    hands: [[], [], [], []],
    pending: [],
    turn: null,
    trick: { leader: firstLeader, top: null },
    lastPlays: [null, null, null, null],
    passedSinceTop: new Set(),
    finished: [],
    lastFinished: null,
    tribute: null,
    pendingTributeCards: new Map(),
    winner: null,
    timeout: null,
  };
}

export function getAllowedTributeCards(hand: readonly CardCode[], handLevel: Rank): CardCode[] {
  const eligible = hand.filter((c) => !isWildHeart(c, handLevel));
  if (eligible.length === 0) return [...hand];

  let maxStrength = -1;
  for (const c of eligible) {
    const s = getRankStrength(parseCard(c).rank, handLevel);
    if (s > maxStrength) maxStrength = s;
  }
  return eligible.filter((c) => getRankStrength(parseCard(c).rank, handLevel) === maxStrength);
}

export function getAllowedReturnTributeCards(hand: readonly CardCode[], handLevel: Rank): CardCode[] {
  const lowCards = hand.filter((c) => isReturnTributeRank(parseCard(c).rank));
  if (lowCards.length > 0) return lowCards;

  // R7.5 fallback: lowest card(s) by R2.1
  let minStrength = Infinity;
  for (const c of hand) {
    const s = getRankStrength(parseCard(c).rank, handLevel);
    if (s < minStrength) minStrength = s;
  }
  return hand.filter((c) => getRankStrength(parseCard(c).rank, handLevel) === minStrength);
}

function removeCardsFromHand(hand: CardCode[], toRemove: readonly CardCode[]): CardCode[] | null {
  const copy = [...hand];
  for (const card of toRemove) {
    const idx = copy.indexOf(card);
    if (idx === -1) return null;
    copy.splice(idx, 1);
  }
  return copy;
}

export function dealNextHand(state: MatchState, deck: readonly CardCode[]): void {
  if (state.phase === 'matchOver') {
    throw new Error('Cannot deal after match is over');
  }

  const isFirstHand = state.phase === 'waiting';
  if (!isFirstHand) {
    state.lastFinished = [...state.finished];
  }

  const handLevel: Rank = isFirstHand
    ? state.levels[state.levelTeam]
    : state.levels[(state.lastFinished![0] % 2) as Team];

  state.handLevel = handLevel;
  const dealt = dealDeck(deck);
  state.hands = [
    sortHand(dealt[0], handLevel),
    sortHand(dealt[1], handLevel),
    sortHand(dealt[2], handLevel),
    sortHand(dealt[3], handLevel),
  ];
  state.finished = [];
  state.lastPlays = [null, null, null, null];
  state.passedSinceTop = new Set();
  state.pendingTributeCards = new Map();
  state.timeout = null;

  if (isFirstHand) {
    state.tribute = null;
    state.phase = 'play';
    state.turn = state.firstLeader;
    state.pending = [state.firstLeader];
    state.trick = { leader: state.firstLeader, top: null };
    return;
  }

  // Subsequent hand: check tribute (R7.1 - R7.6)
  const [f1, f2, f3, f4] = state.lastFinished!;
  const isDouble = f1 % 2 === f2 % 2;
  const givers: Seat[] = isDouble ? [f3, f4] : [f4];

  let bjCount = 0;
  for (const g of givers) {
    for (const c of state.hands[g]) {
      if (c === 'BJ') bjCount++;
    }
  }

  if (bjCount === 2) {
    // R7.4: tribute refused; R7.6: previous hand's 1st finisher leads
    state.tribute = { givers, refused: true, exchanges: [] };
    state.phase = 'play';
    state.turn = f1;
    state.pending = [f1];
    state.trick = { leader: f1, top: null };
  } else {
    state.tribute = { givers, refused: false, exchanges: [] };
    state.phase = 'tribute';
    state.turn = null;
    state.pending = [...givers];
    state.trick = { leader: f1, top: null };
  }
}

export function applyTribute(state: MatchState, seat: Seat, card: string): ActionResult {
  if (state.phase !== 'tribute' || !state.pending.includes(seat)) {
    return { ok: false, code: 'notYourTurn', message: 'Not waiting for your tribute' };
  }
  if (!isValidCardCode(card) || !state.hands[seat].includes(card)) {
    return { ok: false, code: 'badCards', message: 'Card not held' };
  }

  const handLevel = state.handLevel!;
  const allowed = getAllowedTributeCards(state.hands[seat], handLevel);
  if (!allowed.includes(card)) {
    return { ok: false, code: 'illegal', message: 'Must give highest non-wild card' };
  }

  const nextHand = removeCardsFromHand(state.hands[seat], [card])!;
  state.hands[seat] = nextHand;
  state.pendingTributeCards.set(seat, card);
  state.pending = state.pending.filter((s) => s !== seat);
  state.timeout = null;

  if (state.pending.length === 0) {
    const [f1, f2] = state.lastFinished!;
    const givers = state.tribute!.givers;

    if (givers.length === 1) {
      const giver = givers[0];
      const givenCard = state.pendingTributeCards.get(giver)!;
      state.hands[f1] = sortHand([...state.hands[f1], givenCard], handLevel);
      state.tribute!.exchanges = [{ from: giver, to: f1, card: givenCard, returned: null }];
      state.phase = 'returnTribute';
      state.pending = [f1];
    } else {
      const [gA, gB] = givers;
      const cA = state.pendingTributeCards.get(gA)!;
      const cB = state.pendingTributeCards.get(gB)!;
      const cmp = compareCardRank(cA, cB, handLevel);

      let highGiver: Seat;
      let highCard: CardCode;
      let lowGiver: Seat;
      let lowCard: CardCode;

      if (cmp > 0) {
        highGiver = gA;
        highCard = cA;
        lowGiver = gB;
        lowCard = cB;
      } else if (cmp < 0) {
        highGiver = gB;
        highCard = cB;
        lowGiver = gA;
        lowCard = cA;
      } else {
        // R7.2 tie-break: giver sitting next after 1st finisher in turn order
        const distA = (gA - f1 + 4) % 4;
        const distB = (gB - f1 + 4) % 4;
        if (distA < distB) {
          highGiver = gA;
          highCard = cA;
          lowGiver = gB;
          lowCard = cB;
        } else {
          highGiver = gB;
          highCard = cB;
          lowGiver = gA;
          lowCard = cA;
        }
      }

      state.hands[f1] = sortHand([...state.hands[f1], highCard], handLevel);
      state.hands[f2] = sortHand([...state.hands[f2], lowCard], handLevel);
      state.tribute!.exchanges = [
        { from: highGiver, to: f1, card: highCard, returned: null },
        { from: lowGiver, to: f2, card: lowCard, returned: null },
      ];
      state.phase = 'returnTribute';
      state.pending = [f1, f2];
    }
  }

  return { ok: true };
}

export function applyReturnTribute(state: MatchState, seat: Seat, card: string): ActionResult {
  if (state.phase !== 'returnTribute' || !state.pending.includes(seat)) {
    return { ok: false, code: 'notYourTurn', message: 'Not waiting for your return tribute' };
  }
  if (!isValidCardCode(card) || !state.hands[seat].includes(card)) {
    return { ok: false, code: 'badCards', message: 'Card not held' };
  }

  const handLevel = state.handLevel!;
  const allowed = getAllowedReturnTributeCards(state.hands[seat], handLevel);
  if (!allowed.includes(card)) {
    return { ok: false, code: 'illegal', message: 'Returned card must be 2 to 10 (or lowest card if none)' };
  }

  const exchange = state.tribute!.exchanges.find((e) => e.to === seat && e.returned === null);
  if (!exchange) {
    return { ok: false, code: 'notYourTurn', message: 'No pending return tribute for seat' };
  }

  state.hands[seat] = removeCardsFromHand(state.hands[seat], [card])!;
  state.hands[exchange.from] = sortHand([...state.hands[exchange.from], card], handLevel);
  exchange.returned = card;
  state.pending = state.pending.filter((s) => s !== seat);
  state.timeout = null;

  if (state.pending.length === 0) {
    // R7.6: exchanges[0].from is the single giver or the higher-card / tie-break giver
    const leader = state.tribute!.exchanges[0].from;
    state.phase = 'play';
    state.turn = leader;
    state.pending = [leader];
    state.trick = { leader, top: null };
    state.lastPlays = [null, null, null, null];
  }

  return { ok: true };
}

function nextActiveSeat(state: MatchState, after: Seat): Seat {
  for (let offset = 1; offset <= 4; offset++) {
    const s = ((after + offset) % 4) as Seat;
    if (state.hands[s].length > 0) return s;
  }
  return after;
}

export function applyPlay(state: MatchState, seat: Seat, cards: readonly string[]): ActionResult {
  if (state.phase !== 'play' || state.turn !== seat) {
    return { ok: false, code: 'notYourTurn', message: 'Not your turn' };
  }
  if (cards.length === 0) {
    return { ok: false, code: 'illegal', message: 'Must play at least one card' };
  }
  for (const c of cards) {
    if (!isValidCardCode(c)) {
      return { ok: false, code: 'badCards', message: `Invalid card code: ${c}` };
    }
  }
  const typedCards = cards as CardCode[];
  const nextHand = removeCardsFromHand(state.hands[seat], typedCards);
  if (!nextHand) {
    return { ok: false, code: 'badCards', message: 'You do not hold those cards' };
  }

  const handLevel = state.handLevel!;
  const topReading = state.trick.top ? state.trick.top.reading : null;
  const reading = resolvePlay(typedCards, handLevel, topReading);
  if (!reading) {
    return { ok: false, code: 'illegal', message: 'Illegal combination or does not beat top play' };
  }

  state.hands[seat] = nextHand;
  state.trick.top = { seat, cards: [...typedCards], reading };
  state.lastPlays[seat] = { cards: [...typedCards] };
  state.passedSinceTop.clear();
  state.timeout = null;

  if (nextHand.length === 0) {
    state.finished.push(seat);
    const partner = ((seat + 2) % 4) as Seat;
    if (state.finished.includes(partner)) {
      // R6.1: Hand ends; remaining players finish in turn order after the last finisher
      for (let offset = 1; offset <= 3; offset++) {
        const s = ((seat + offset) % 4) as Seat;
        if (!state.finished.includes(s)) {
          state.finished.push(s);
        }
      }
      const winSeat = state.finished[0];
      const winTeam = (winSeat % 2) as Team;
      const winPartner = ((winSeat + 2) % 4) as Seat;
      const partnerPlace = state.finished.indexOf(winPartner) + 1;

      // R8.1 - R8.3
      if (
        state.handLevel === 'A' &&
        state.levels[winTeam] === 'A' &&
        (partnerPlace === 2 || partnerPlace === 3)
      ) {
        state.winner = winTeam;
        state.phase = 'matchOver';
        state.turn = null;
        state.pending = [];
      } else {
        const delta = partnerPlace === 2 ? 3 : partnerPlace === 3 ? 2 : 1;
        state.levels[winTeam] = nextLevel(state.levels[winTeam], delta);
        state.phase = 'handOver';
        state.turn = null;
        state.pending = [];
      }
      return { ok: true };
    }
  }

  const next = nextActiveSeat(state, seat);
  state.turn = next;
  state.pending = [next];
  return { ok: true };
}

export function applyPass(state: MatchState, seat: Seat): ActionResult {
  if (state.phase !== 'play' || state.turn !== seat) {
    return { ok: false, code: 'notYourTurn', message: 'Not your turn' };
  }
  if (state.trick.top === null) {
    return { ok: false, code: 'illegal', message: 'Leader cannot pass' };
  }

  state.lastPlays[seat] = 'pass';
  state.passedSinceTop.add(seat);
  state.timeout = null;

  const topSeat = state.trick.top.seat;
  let allOtherActivePassed = true;
  for (let s = 0; s < 4; s++) {
    const seatNum = s as Seat;
    if (seatNum !== topSeat && state.hands[seatNum].length > 0 && !state.passedSinceTop.has(seatNum)) {
      allOtherActivePassed = false;
      break;
    }
  }

  if (allOtherActivePassed) {
    // R5.3 & R5.4: Trick ends
    const newLeader =
      state.hands[topSeat].length > 0 ? topSeat : (((topSeat + 2) % 4) as Seat);
    state.trick = { leader: newLeader, top: null };
    state.lastPlays = [null, null, null, null];
    state.passedSinceTop.clear();
    state.turn = newLeader;
    state.pending = [newLeader];
  } else {
    const next = nextActiveSeat(state, seat);
    state.turn = next;
    state.pending = [next];
  }

  return { ok: true };
}
