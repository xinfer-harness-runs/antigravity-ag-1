import { describe, it, expect } from 'vitest';
import {
  createDeck,
  shuffleDeck,
  dealDeck,
  isValidCardCode,
  parseCard,
  isWildHeart,
  getRankStrength,
  compareCardRank,
  nextLevel,
  RANKS,
  SUITS,
} from '../../src/rules/cards.js';

describe('cards, deck, and deal', () => {
  it('creates a 108-card deck with two copies of each 54-card standard deck', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(108);

    const counts = new Map<string, number>();
    for (const card of deck) {
      expect(isValidCardCode(card)).toBe(true);
      counts.set(card, (counts.get(card) ?? 0) + 1);
    }
    expect(counts.size).toBe(54);
    for (const [card, count] of counts) {
      expect(count, `card ${card}`).toBe(2);
    }
    expect(counts.get('SJ')).toBe(2);
    expect(counts.get('BJ')).toBe(2);
    expect(counts.get('10H')).toBe(2);
    expect(counts.get('AS')).toBe(2);
  });

  it('validates card codes accurately', () => {
    expect(isValidCardCode('2S')).toBe(true);
    expect(isValidCardCode('10D')).toBe(true);
    expect(isValidCardCode('KH')).toBe(true);
    expect(isValidCardCode('AC')).toBe(true);
    expect(isValidCardCode('SJ')).toBe(true);
    expect(isValidCardCode('BJ')).toBe(true);

    expect(isValidCardCode('1S')).toBe(false);
    expect(isValidCardCode('11H')).toBe(false);
    expect(isValidCardCode('2X')).toBe(false);
    expect(isValidCardCode('joker')).toBe(false);
    expect(isValidCardCode('')).toBe(false);
    expect(isValidCardCode('2s')).toBe(false);
  });

  it('parses card codes into rank and suit', () => {
    expect(parseCard('10H')).toEqual({ rank: '10', suit: 'H' });
    expect(parseCard('QS')).toEqual({ rank: 'Q', suit: 'S' });
    expect(parseCard('SJ')).toEqual({ rank: 'SJ', suit: null });
    expect(parseCard('BJ')).toEqual({ rank: 'BJ', suit: null });
  });

  it('shuffles without losing or duplicating cards', () => {
    const deck = createDeck();
    const shuffled = shuffleDeck(deck);
    expect(shuffled).toHaveLength(108);
    expect([...shuffled].sort()).toEqual([...deck].sort());
  });

  it('deals 27 cards to each of 4 seats with card i going to seat i % 4', () => {
    const deck = createDeck();
    const hands = dealDeck(deck);
    expect(hands).toHaveLength(4);
    for (let s = 0; s < 4; s++) {
      expect(hands[s]).toHaveLength(27);
    }
    expect(hands[0][0]).toBe(deck[0]);
    expect(hands[1][0]).toBe(deck[1]);
    expect(hands[2][0]).toBe(deck[2]);
    expect(hands[3][0]).toBe(deck[3]);
    expect(hands[0][1]).toBe(deck[4]);
  });

  it('identifies wild hearts at a given hand level', () => {
    expect(isWildHeart('2H', '2')).toBe(true);
    expect(isWildHeart('2S', '2')).toBe(false);
    expect(isWildHeart('5H', '5')).toBe(true);
    expect(isWildHeart('5H', '2')).toBe(false);
    expect(isWildHeart('AH', 'A')).toBe(true);
    expect(isWildHeart('SJ', '2')).toBe(false);
    expect(isWildHeart('BJ', 'A')).toBe(false);
  });

  it('orders ranks per R2.1 at hand level 2', () => {
    const order = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'SJ', 'BJ'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(getRankStrength(order[i], '2')).toBeLessThan(getRankStrength(order[i + 1], '2'));
    }
    expect(compareCardRank('2S', 'AS', '2')).toBeGreaterThan(0);
    expect(compareCardRank('SJ', '2H', '2')).toBeGreaterThan(0);
    expect(compareCardRank('BJ', 'SJ', '2')).toBeGreaterThan(0);
    expect(compareCardRank('3C', '3D', '2')).toBe(0);
  });

  it('orders ranks per R2.1 at hand level 8', () => {
    const order = ['2', '3', '4', '5', '6', '7', '9', '10', 'J', 'Q', 'K', 'A', '8', 'SJ', 'BJ'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(getRankStrength(order[i], '8')).toBeLessThan(getRankStrength(order[i + 1], '8'));
    }
    expect(compareCardRank('9S', '7D', '8')).toBeGreaterThan(0);
    expect(compareCardRank('8C', 'AS', '8')).toBeGreaterThan(0);
  });

  it('orders ranks per R2.1 at hand level A', () => {
    const order = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', 'SJ', 'BJ'] as const;
    for (let i = 0; i < order.length - 1; i++) {
      expect(getRankStrength(order[i], 'A')).toBeLessThan(getRankStrength(order[i + 1], 'A'));
    }
  });

  it('advances levels capped at A (R6.3)', () => {
    expect(nextLevel('2', 1)).toBe('3');
    expect(nextLevel('2', 2)).toBe('4');
    expect(nextLevel('2', 3)).toBe('5');
    expect(nextLevel('Q', 3)).toBe('A');
    expect(nextLevel('K', 2)).toBe('A');
    expect(nextLevel('A', 3)).toBe('A');
  });

  it('exports RANKS and SUITS constants', () => {
    expect(RANKS).toEqual(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
    expect(SUITS).toEqual(['S', 'H', 'C', 'D']);
  });
});
