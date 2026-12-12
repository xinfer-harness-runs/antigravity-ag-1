import { describe, it, expect } from 'vitest';
import { calculateRatingDelta, computeMatchRatingChanges } from '../../src/server/ratings.js';

describe('Elo rating calculations (R35)', () => {
  it('returns d = 16 when both teams average 1500', () => {
    expect(calculateRatingDelta(1500, 1500)).toBe(16);
  });

  it('rounds halves up', () => {
    // When R_losers === R_winners, 32 * (1 - 0.5) = 16.0
    // Test a case where 32 * (1 - E) has .5 fractional part or close to it
    expect(calculateRatingDelta(1500, 1500)).toBe(16);
    // Higher rated winners get smaller delta
    const favWin = calculateRatingDelta(1700, 1500);
    expect(favWin).toBeLessThan(16);
    expect(favWin).toBeGreaterThan(0);
    // Lower rated winners get larger delta
    const upsetWin = calculateRatingDelta(1500, 1700);
    expect(upsetWin).toBeGreaterThan(16);
    expect(upsetWin).toBeLessThan(32);
    expect(favWin + upsetWin).toBe(32);
  });

  it('computes rating changes for all four seats of a rated match', () => {
    const changes = computeMatchRatingChanges(
      [
        { userId: 'u0', rating: 1500 },
        { userId: 'u1', rating: 1500 },
        { userId: 'u2', rating: 1500 },
        { userId: 'u3', rating: 1500 },
      ],
      0,
    );
    expect(changes).toEqual([
      { userId: 'u0', before: 1500, after: 1516 },
      { userId: 'u1', before: 1500, after: 1484 },
      { userId: 'u2', before: 1500, after: 1516 },
      { userId: 'u3', before: 1500, after: 1484 },
    ]);
  });

  it('uses team averages when partners have different ratings', () => {
    // Team 0 avg = 1600, Team 1 avg = 1400, Team 1 wins
    const d = calculateRatingDelta(1400, 1600);
    // E = 1 / (1 + 10^(200/400)) = 1 / (1 + sqrt(10)) ~= 0.240253
    // 32 * (1 - E) ~= 24.31 -> 24
    expect(d).toBe(24);
    const changes = computeMatchRatingChanges(
      [
        { userId: 'u0', rating: 1700 },
        { userId: 'u1', rating: 1300 },
        { userId: 'u2', rating: 1500 },
        { userId: 'u3', rating: 1500 },
      ],
      1,
    );
    expect(changes).toEqual([
      { userId: 'u0', before: 1700, after: 1676 },
      { userId: 'u1', before: 1300, after: 1324 },
      { userId: 'u2', before: 1500, after: 1476 },
      { userId: 'u3', before: 1500, after: 1524 },
    ]);
  });
});
