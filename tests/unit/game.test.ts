import { describe, it, expect } from 'vitest';
import {
  createMatchState,
  dealNextHand,
  applyPlay,
  applyPass,
  applyTribute,
  applyReturnTribute,
  getAllowedTributeCards,
  getAllowedReturnTributeCards,
  type MatchState,
} from '../../src/rules/game.js';
import { createDeck, type CardCode } from '../../src/rules/cards.js';

function makeCustomDeck(hands: [CardCode[], CardCode[], CardCode[], CardCode[]]): CardCode[] {
  // Pad each hand to 27 if needed? No, for full deals we can build a valid 108-card deck
  const deck: CardCode[] = [];
  for (let i = 0; i < 27; i++) {
    for (let s = 0; s < 4; s++) {
      deck.push(hands[s][i]);
    }
  }
  return deck;
}

describe('game state machine: hand flow, level changes, tribute, and winning', () => {
  it('deals the first hand and tracks turn, trick, pass, and trick end', () => {
    const state = createMatchState({ firstLeader: 0 });
    expect(state.phase).toBe('waiting');
    expect(state.handLevel).toBeNull();

    dealNextHand(state, createDeck());
    expect(state.phase).toBe('play');
    expect(state.handLevel).toBe('2');
    expect(state.turn).toBe(0);
    expect(state.pending).toEqual([0]);
    expect(state.lastFinished).toBeNull();
    expect(state.tribute).toBeNull();
    expect(state.hands[0]).toHaveLength(27);

    // Leader cannot pass
    expect(applyPass(state, 0)).toEqual({ ok: false, code: 'illegal', message: expect.any(String) });
    // Out of turn
    expect(applyPlay(state, 1, [state.hands[1][0]])).toEqual({
      ok: false,
      code: 'notYourTurn',
      message: expect.any(String),
    });
    // Card not held
    expect(applyPlay(state, 0, ['BJ', 'BJ', 'BJ'])).toEqual({
      ok: false,
      code: 'badCards',
      message: expect.any(String),
    });

    // Seat 0 plays a card, seats 1, 2, 3 pass -> trick ends, seat 0 leads again
    const card0 = state.hands[0][0];
    expect(applyPlay(state, 0, [card0]).ok).toBe(true);
    expect(state.turn).toBe(1);
    expect(state.trick.top?.seat).toBe(0);

    expect(applyPass(state, 1).ok).toBe(true);
    expect(applyPass(state, 2).ok).toBe(true);
    expect(applyPass(state, 3).ok).toBe(true);

    expect(state.turn).toBe(0);
    expect(state.trick.leader).toBe(0);
    expect(state.trick.top).toBeNull();
    expect(state.lastPlays).toEqual([null, null, null, null]);
  });

  it('gives lead to partner when last player finishes and all others pass (R5.4)', () => {
    const state = createMatchState({ firstLeader: 0 });
    dealNextHand(state, createDeck());
    // Set small hands directly for focused rule testing
    state.hands = [['AS'], ['3S', '4S'], ['5S', '6S'], ['7S', '8S']];

    expect(applyPlay(state, 0, ['AS']).ok).toBe(true);
    expect(state.finished).toEqual([0]);
    expect(state.turn).toBe(1);

    expect(applyPass(state, 1).ok).toBe(true);
    expect(applyPass(state, 2).ok).toBe(true);
    expect(applyPass(state, 3).ok).toBe(true);

    // Seat 0 finished, so partner (seat 2) leads next trick
    expect(state.turn).toBe(2);
    expect(state.trick.leader).toBe(2);
    expect(state.trick.top).toBeNull();
  });

  it('ends hand when both teammates finish, orders remaining seats, and advances level by +3/+2/+1 (R6.1-R6.3)', () => {
    // 1st + 2nd same team -> +3
    const s1 = createMatchState({ firstLeader: 0, levels: ['Q', '2'] });
    dealNextHand(s1, createDeck());
    s1.hands = [['3S'], ['4S', '5S'], ['6S'], ['7S', '8S']];
    expect(applyPlay(s1, 0, ['3S']).ok).toBe(true);
    expect(applyPass(s1, 1).ok).toBe(true);
    expect(applyPlay(s1, 2, ['6S']).ok).toBe(true);
    expect(s1.phase).toBe('handOver');
    // Seat 2 finished last, so remaining seats in turn order after 2 are 3 then 1
    expect(s1.finished).toEqual([0, 2, 3, 1]);
    // Q + 3 caps at A (R6.3), and reaching A does not win yet (R8.3)
    expect(s1.levels).toEqual(['A', '2']);
    expect(s1.winner).toBeNull();

    // 1st + 3rd same team -> +2
    const s2 = createMatchState({ firstLeader: 0 });
    dealNextHand(s2, createDeck());
    s2.hands = [['3S'], ['4S'], ['6S'], ['7S', '8S']];
    expect(applyPlay(s2, 0, ['3S']).ok).toBe(true);
    expect(applyPlay(s2, 1, ['4S']).ok).toBe(true);
    expect(applyPlay(s2, 2, ['6S']).ok).toBe(true);
    expect(s2.phase).toBe('handOver');
    expect(s2.finished).toEqual([0, 1, 2, 3]);
    expect(s2.levels).toEqual(['4', '2']);

    // 1st + 4th same team (1st=seat 0, 2nd=seat 1, 3rd=seat 3 -> team 1 both finished!) -> team 0 gets +1
    const s3 = createMatchState({ firstLeader: 0 });
    dealNextHand(s3, createDeck());
    s3.hands = [['3S'], ['4S'], ['5S', '6S'], ['7S']];
    expect(applyPlay(s3, 0, ['3S']).ok).toBe(true);
    expect(applyPlay(s3, 1, ['4S']).ok).toBe(true);
    expect(applyPass(s3, 2).ok).toBe(true);
    expect(applyPlay(s3, 3, ['7S']).ok).toBe(true);
    expect(s3.phase).toBe('handOver');
    expect(s3.finished).toEqual([0, 1, 3, 2]);
    expect(s3.levels).toEqual(['3', '2']);
  });

  it('wins match at level A only when partner finishes 2nd or 3rd, stays at A when 4th (R8.1-R8.2)', () => {
    // At level A, partner finishes 4th -> stays at A, match continues
    const s1 = createMatchState({ firstLeader: 0, levels: ['A', '2'], levelTeam: 0 });
    dealNextHand(s1, createDeck());
    s1.hands = [['3S'], ['4S'], ['5S', '6S'], ['7S']];
    applyPlay(s1, 0, ['3S']);
    applyPlay(s1, 1, ['4S']);
    applyPass(s1, 2);
    applyPlay(s1, 3, ['7S']);
    expect(s1.phase).toBe('handOver');
    expect(s1.winner).toBeNull();
    expect(s1.levels).toEqual(['A', '2']);

    // At level A, partner finishes 3rd -> team 0 wins!
    const s2 = createMatchState({ firstLeader: 0, levels: ['A', '2'], levelTeam: 0 });
    dealNextHand(s2, createDeck());
    s2.hands = [['3S'], ['4S'], ['6S'], ['7S', '8S']];
    applyPlay(s2, 0, ['3S']);
    applyPlay(s2, 1, ['4S']);
    applyPlay(s2, 2, ['6S']);
    expect(s2.phase).toBe('matchOver');
    expect(s2.winner).toBe(0);
  });

  it('handles single tribute, return tribute, and giver leading (R7.1, R7.3, R7.5, R7.6)', () => {
    const state = createMatchState({ firstLeader: 0 });
    dealNextHand(state, createDeck());
    // Finish hand 1 as [0, 1, 2, 3] (single tribute: 3 -> 0)
    state.hands = [['3S'], ['4S'], ['6S'], ['7S', '8S']];
    applyPlay(state, 0, ['3S']);
    applyPlay(state, 1, ['4S']);
    applyPlay(state, 2, ['6S']);
    expect(state.phase).toBe('handOver');
    expect(state.levels).toEqual(['4', '2']);

    // Build a deck where seat 3 has 1 BJ (not 2, so no refusal) and seat 0 has a 9C
    const deck = createDeck();
    // Ensure seat 3 does not have both BJs
    const bjIndices = deck.reduce<number[]>((acc, c, idx) => (c === 'BJ' ? [...acc, idx] : acc), []);
    // Put first BJ at index 0 (seat 0), second BJ at index 3 (seat 3)
    [deck[0], deck[bjIndices[0]]] = [deck[bjIndices[0]], deck[0]];
    const secondBj = deck.indexOf('BJ', 1);
    [deck[3], deck[secondBj]] = [deck[secondBj], deck[3]];

    dealNextHand(state, deck);
    expect(state.handLevel).toBe('4');
    expect(state.lastFinished).toEqual([0, 1, 2, 3]);
    expect(state.phase).toBe('tribute');
    expect(state.pending).toEqual([3]);
    expect(state.tribute).toEqual({ givers: [3], refused: false, exchanges: [] });

    // Allowed tribute card for seat 3 is BJ
    expect(getAllowedTributeCards(state.hands[3], '4')).toEqual(['BJ']);
    // Trying to tribute a non-highest card fails
    const nonBj = state.hands[3].find((c) => c !== 'BJ')!;
    expect(applyTribute(state, 3, nonBj).ok).toBe(false);

    // Seat 3 gives BJ
    expect(applyTribute(state, 3, 'BJ').ok).toBe(true);
    expect(state.phase).toBe('returnTribute');
    expect(state.pending).toEqual([0]);
    expect(state.tribute?.exchanges).toEqual([{ from: 3, to: 0, card: 'BJ', returned: null }]);
    expect(state.hands[0]).toHaveLength(28);
    expect(state.hands[3]).toHaveLength(26);

    // Seat 0 cannot return BJ (above 10)
    expect(applyReturnTribute(state, 0, 'BJ').ok).toBe(false);
    const allowedReturns = getAllowedReturnTributeCards(state.hands[0], '4');
    expect(allowedReturns.length).toBeGreaterThan(0);

    // Seat 0 returns an allowed card
    const retCard = allowedReturns[0];
    expect(applyReturnTribute(state, 0, retCard).ok).toBe(true);
    expect(state.phase).toBe('play');
    expect(state.turn).toBe(3); // Giver leads (R7.6)
    expect(state.tribute?.exchanges).toEqual([{ from: 3, to: 0, card: 'BJ', returned: retCard }]);
    expect(state.hands[0]).toHaveLength(27);
    expect(state.hands[3]).toHaveLength(27);
  });

  it('handles double tribute with tie-break and refusal (R7.2, R7.4, R7.6)', () => {
    const state = createMatchState({ firstLeader: 0 });
    dealNextHand(state, createDeck());
    // Finish hand 1 as [0, 2, 3, 1] (double tribute: givers 3 and 1 -> 0 and 2)
    state.hands = [['3S'], ['4S', '5S'], ['6S'], ['7S', '8S']];
    applyPlay(state, 0, ['3S']);
    applyPass(state, 1);
    applyPlay(state, 2, ['6S']);
    expect(state.finished).toEqual([0, 2, 3, 1]);

    // Case 1: Refusal when givers (1 and 3) hold both BJs between them
    const deckRefuse = createDeck();
    const b1 = deckRefuse.indexOf('BJ');
    [deckRefuse[1], deckRefuse[b1]] = [deckRefuse[b1], deckRefuse[1]]; // seat 1 gets BJ
    const b2 = deckRefuse.indexOf('BJ', 2);
    [deckRefuse[3], deckRefuse[b2]] = [deckRefuse[b2], deckRefuse[3]]; // seat 3 gets BJ

    dealNextHand(state, deckRefuse);
    expect(state.phase).toBe('play');
    expect(state.tribute).toEqual({ givers: [3, 1], refused: true, exchanges: [] });
    expect(state.turn).toBe(0); // 1st finisher leads on refusal (R7.6)

    // Case 2: Double tribute tie — seat 1 and seat 3 both give SJ; seat 1 sits next after seat 0, so seat 0 gets seat 1's card and seat 1 leads
    state.phase = 'handOver';
    state.finished = [0, 2, 3, 1];
    const deckTie = createDeck();
    // Put both BJs in seats 0 and 2 so neither giver has BJ, and one SJ each in seats 1 and 3
    const bjs: number[] = [];
    const sjs: number[] = [];
    deckTie.forEach((c, i) => {
      if (c === 'BJ') bjs.push(i);
      if (c === 'SJ') sjs.push(i);
    });
    // Swap to fixed positions: 0->BJ, 2->BJ, 1->SJ, 3->SJ
    const swap = (i: number, j: number) => {
      [deckTie[i], deckTie[j]] = [deckTie[j], deckTie[i]];
    };
    swap(0, bjs[0]);
    const bj2Pos = deckTie.indexOf('BJ', 1);
    swap(2, bj2Pos);
    const sj1Pos = deckTie.indexOf('SJ');
    swap(1, sj1Pos);
    const sj2Pos = deckTie.indexOf('SJ', 2);
    swap(3, sj2Pos);

    dealNextHand(state, deckTie);
    expect(state.phase).toBe('tribute');
    expect(state.pending.sort()).toEqual([1, 3]);

    expect(applyTribute(state, 3, 'SJ').ok).toBe(true);
    // In double tribute, exchanges appear once both cards are given (section 4.2)
    expect(state.tribute?.exchanges).toEqual([]);
    expect(applyTribute(state, 1, 'SJ').ok).toBe(true);

    expect(state.phase).toBe('returnTribute');
    expect(state.tribute?.exchanges).toEqual([
      { from: 1, to: 0, card: 'SJ', returned: null },
      { from: 3, to: 2, card: 'SJ', returned: null },
    ]);

    const r0 = getAllowedReturnTributeCards(state.hands[0], state.handLevel!)[0];
    const r2 = getAllowedReturnTributeCards(state.hands[2], state.handLevel!)[0];
    expect(applyReturnTribute(state, 0, r0).ok).toBe(true);
    expect(applyReturnTribute(state, 2, r2).ok).toBe(true);

    expect(state.phase).toBe('play');
    expect(state.turn).toBe(1); // Giver sitting next after 1st finisher (seat 0 -> seat 1) leads
  });

  it('falls back to lowest card by R2.1 when returning tribute with no 2..10 (R7.5)', () => {
    const highHand: CardCode[] = ['JS', 'QS', 'KS', 'AS', 'SJ', 'BJ'];
    expect(getAllowedReturnTributeCards(highHand, '2')).toEqual(['JS']);
    // At hand level J, J is above A, so Q is the lowest card!
    expect(getAllowedReturnTributeCards(highHand, 'J')).toEqual(['QS']);
  });
});
