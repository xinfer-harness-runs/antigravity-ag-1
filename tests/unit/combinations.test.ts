import { describe, it, expect } from 'vitest';
import {
  getAllReadings,
  resolvePlay,
  canBeat,
  findHint,
  isBombTier,
} from '../../src/rules/combinations.js';
import type { CardCode } from '../../src/rules/cards.js';

describe('combination recognition and comparison', () => {
  it('recognizes singles and compares by hand level', () => {
    const a = resolvePlay(['AS'], '2');
    const two = resolvePlay(['2C'], '2');
    const sj = resolvePlay(['SJ'], '2');
    const bj = resolvePlay(['BJ'], '2');
    expect(a?.type).toBe('single');
    expect(two?.type).toBe('single');
    expect(canBeat(two!, a!)).toBe(true);
    expect(canBeat(a!, two!)).toBe(false);
    expect(canBeat(sj!, two!)).toBe(true);
    expect(canBeat(bj!, sj!)).toBe(true);
  });

  it('recognizes pairs including joker pairs and wild hearts, rejects SJ+BJ and wild+joker', () => {
    expect(resolvePlay(['9S', '9D'], '2')?.type).toBe('pair');
    expect(resolvePlay(['SJ', 'SJ'], '2')?.type).toBe('pair');
    expect(resolvePlay(['BJ', 'BJ'], '2')?.type).toBe('pair');
    expect(resolvePlay(['SJ', 'BJ'], '2')).toBeNull();
    expect(resolvePlay(['5H', 'SJ'], '5')).toBeNull();
    expect(resolvePlay(['5H', 'BJ'], '5')).toBeNull();

    const wildPair = resolvePlay(['5H', '9S'], '5');
    expect(wildPair?.type).toBe('pair');
    expect(wildPair?.primaryRank).toBe('9');

    const levelPair = resolvePlay(['5H', '5H'], '5');
    expect(levelPair?.type).toBe('pair');
    expect(levelPair?.primaryRank).toBe('5');
    expect(canBeat(levelPair!, resolvePlay(['AS', 'AD'], '5')!)).toBe(true);
  });

  it('recognizes triples with and without wild hearts', () => {
    const t1 = resolvePlay(['7S', '7D', '7C'], '2');
    const t2 = resolvePlay(['8S', '8D', '2H'], '2');
    expect(t1?.type).toBe('triple');
    expect(t2?.type).toBe('triple');
    expect(canBeat(t2!, t1!)).toBe(true);
    expect(resolvePlay(['SJ', 'SJ', '2H'], '2')).toBeNull();
  });

  it('recognizes full houses and compares by triple rank', () => {
    const fh1 = resolvePlay(['6S', '6D', '6C', 'AS', 'AD'], '2');
    const fh2 = resolvePlay(['7S', '7D', '7C', '3S', '3D'], '2');
    expect(fh1?.type).toBe('fullHouse');
    expect(fh2?.type).toBe('fullHouse');
    expect(canBeat(fh2!, fh1!)).toBe(true);
    expect(canBeat(fh1!, fh2!)).toBe(false);

    // Wild heart completes higher triple: 9S 9D 5H 4C 4D at level 5 -> triple 9s + pair 4s
    const fhWild = resolvePlay(['9S', '9D', '5H', '4C', '4D'], '5');
    expect(fhWild?.type).toBe('fullHouse');
    expect(fhWild?.primaryRank).toBe('9');
  });

  it('recognizes straights in natural order (A-2-3-4-5 lowest, 10-J-Q-K-A highest, no wrap)', () => {
    const low = resolvePlay(['AS', '2D', '3C', '4H', '5S'], '2');
    const mid = resolvePlay(['2S', '3D', '4C', '5H', '6S'], '2');
    const high = resolvePlay(['10S', 'JD', 'QC', 'KH', 'AS'], '2');
    expect(low?.type).toBe('straight');
    expect(mid?.type).toBe('straight');
    expect(high?.type).toBe('straight');
    expect(canBeat(mid!, low!)).toBe(true);
    expect(canBeat(high!, mid!)).toBe(true);

    // Wrapping is illegal
    expect(resolvePlay(['JS', 'QD', 'KC', 'AH', '2S'], '2')).toBeNull();

    // Wild heart picks highest reading: 5H + 6C-7D-8S-9H at level 5 -> 6-7-8-9-10
    const wildStraight = resolvePlay(['5H', '6C', '7D', '8S', '9H'], '5');
    expect(wildStraight?.type).toBe('straight');
    expect(wildStraight?.highNatural).toBe(10); // 10 high, beats 5-6-7-8-9
    expect(canBeat(wildStraight!, resolvePlay(['5S', '6C', '7D', '8S', '9C'], '5')!)).toBe(true);
  });

  it('recognizes three consecutive pairs', () => {
    const low = resolvePlay(['AS', 'AD', '2C', '2H', '3S', '3D'], '5');
    const high = resolvePlay(['QS', 'QD', 'KC', 'KH', 'AS', 'AD'], '5');
    expect(low?.type).toBe('threeConsecutivePairs');
    expect(high?.type).toBe('threeConsecutivePairs');
    expect(canBeat(high!, low!)).toBe(true);
    expect(resolvePlay(['KS', 'KD', 'AC', 'AH', '2S', '2D'], '5')).toBeNull();
  });

  it('recognizes two consecutive triples', () => {
    const low = resolvePlay(['AS', 'AD', 'AC', '2S', '2D', '2C'], '5');
    const high = resolvePlay(['KS', 'KD', 'KC', 'AS', 'AD', 'AC'], '5');
    expect(low?.type).toBe('twoConsecutiveTriples');
    expect(high?.type).toBe('twoConsecutiveTriples');
    expect(canBeat(high!, low!)).toBe(true);
  });

  it('handles dual readings when following (R4.1)', () => {
    // At level 5, 6S 6D 7S 7D 5H 5H can be read as 3 consecutive pairs (6-6-7-7-8-8) OR 2 consecutive triples (6-6-6-7-7-7)
    const cards: CardCode[] = ['6S', '6D', '7S', '7D', '5H', '5H'];
    const readings = getAllReadings(cards, '5');
    expect(readings.some((r) => r.type === 'threeConsecutivePairs')).toBe(true);
    expect(readings.some((r) => r.type === 'twoConsecutiveTriples')).toBe(true);

    const topTriples = resolvePlay(['4S', '4D', '4C', '5S', '5D', '5C'], '5')!;
    const followTriples = resolvePlay(cards, '5', topTriples);
    expect(followTriples?.type).toBe('twoConsecutiveTriples');
    expect(canBeat(followTriples!, topTriples)).toBe(true);

    const topPairs = resolvePlay(['3S', '3D', '4C', '4H', '5S', '5D'], '5')!;
    const followPairs = resolvePlay(cards, '5', topPairs);
    expect(followPairs?.type).toBe('threeConsecutivePairs');
    expect(canBeat(followPairs!, topPairs)).toBe(true);
  });

  it('ranks bombs, straight flushes, and four jokers per R3.3', () => {
    const bomb4A = resolvePlay(['AS', 'AD', 'AC', 'AH'], '2')!;
    const bomb4Level = resolvePlay(['2S', '2D', '2C', '2H'], '2')!;
    const bomb5 = resolvePlay(['9S', '9D', '9C', '9H', '9S'], '2')!;
    const sfLow = resolvePlay(['3H', '4H', '5H', '6H', '7H'], '2')!;
    const sfHigh = resolvePlay(['10S', 'JS', 'QS', 'KS', 'AS'], '2')!;
    const bomb6 = resolvePlay(['4S', '4D', '4C', '4H', '4S', '4D'], '2')!;
    const bomb10 = resolvePlay(['9S', '9D', '9C', '9H', '9S', '9D', '9C', '9H', '2H', '2H'], '2')!;
    const fourJokers = resolvePlay(['SJ', 'SJ', 'BJ', 'BJ'], '2')!;

    expect(bomb4A.type).toBe('bomb');
    expect(bomb4Level.type).toBe('bomb');
    expect(bomb5.type).toBe('bomb');
    expect(sfLow.type).toBe('straightFlush');
    expect(sfHigh.type).toBe('straightFlush');
    expect(bomb6.type).toBe('bomb');
    expect(bomb10.type).toBe('bomb');
    expect(fourJokers.type).toBe('fourJokers');

    expect(isBombTier(bomb4A)).toBe(true);
    expect(isBombTier(sfLow)).toBe(true);
    expect(isBombTier(fourJokers)).toBe(true);

    // Order check
    expect(canBeat(bomb4Level, bomb4A)).toBe(true);
    expect(canBeat(bomb5, bomb4Level)).toBe(true);
    expect(canBeat(sfLow, bomb5)).toBe(true);
    expect(canBeat(sfHigh, sfLow)).toBe(true);
    expect(canBeat(bomb6, sfHigh)).toBe(true);
    expect(canBeat(bomb10, bomb6)).toBe(true);
    expect(canBeat(fourJokers, bomb10)).toBe(true);
    expect(canBeat(bomb10, fourJokers)).toBe(false);

    // Bomb beats non-bomb
    const singleBJ = resolvePlay(['BJ'], '2')!;
    expect(canBeat(bomb4A, singleBJ)).toBe(true);
    expect(canBeat(sfLow, singleBJ)).toBe(true);
    expect(canBeat(fourJokers, singleBJ)).toBe(true);
  });

  it('recognizes wild heart in straight flush and 4-card bomb', () => {
    const sfWild = resolvePlay(['5H', '6S', '7S', '8S', '9S'], '5');
    expect(sfWild?.type).toBe('straightFlush');
    expect(sfWild?.highNatural).toBe(10);

    const bombWild = resolvePlay(['5H', '9S', '9H', '9C'], '5');
    expect(bombWild?.type).toBe('bomb');
    expect(bombWild?.size).toBe(4);
    expect(bombWild?.primaryRank).toBe('9');
  });

  it('finds a legal hint when leading and when following', () => {
    const hand: CardCode[] = ['3S', '3D', '5C', '8H', 'AS', 'BJ'];
    const leadHint = findHint(hand, '2', null);
    expect(leadHint).not.toBeNull();
    expect(resolvePlay(leadHint!, '2')).not.toBeNull();

    const topPair = resolvePlay(['4S', '4D'], '2')!;
    const noBeatHint = findHint(['3S', '3D', '5C'], '2', topPair);
    expect(noBeatHint).toBeNull();

    const beatHint = findHint(['3S', '3D', '7S', '7D'], '2', topPair);
    expect(beatHint).toEqual(['7S', '7D']);

    // Bomb hint when only a bomb beats top play
    const bombHand: CardCode[] = ['3S', '3D', '3C', '3H'];
    const bombHint = findHint(bombHand, '2', resolvePlay(['BJ'], '2')!);
    expect(bombHint).toHaveLength(4);
    expect(resolvePlay(bombHint!, '2')?.type).toBe('bomb');
  });
});
