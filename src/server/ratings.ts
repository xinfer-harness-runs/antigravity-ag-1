import type { Team } from '../rules/index.js';

export interface SeatRatingInput {
  userId: string;
  rating: number;
}

export interface RatingChange {
  userId: string;
  before: number;
  after: number;
}

/**
 * R35: d = round(32 * (1 - E)), with E = 1 / (1 + 10^((R_losers - R_winners) / 400)).
 * Halves round up.
 */
export function calculateRatingDelta(winnersAvg: number, losersAvg: number): number {
  const expected = 1 / (1 + Math.pow(10, (losersAvg - winnersAvg) / 400));
  const raw = 32 * (1 - expected);
  return Math.floor(raw + 0.5);
}

/**
 * Seats 0 and 2 are team 0; seats 1 and 3 are team 1.
 */
export function computeMatchRatingChanges(
  seats: [SeatRatingInput, SeatRatingInput, SeatRatingInput, SeatRatingInput],
  winner: Team,
): RatingChange[] {
  const team0Avg = (seats[0].rating + seats[2].rating) / 2;
  const team1Avg = (seats[1].rating + seats[3].rating) / 2;
  const winnersAvg = winner === 0 ? team0Avg : team1Avg;
  const losersAvg = winner === 0 ? team1Avg : team0Avg;
  const d = calculateRatingDelta(winnersAvg, losersAvg);

  return seats.map((s, idx) => {
    const team: Team = idx % 2 === 0 ? 0 : 1;
    const after = team === winner ? s.rating + d : s.rating - d;
    return {
      userId: s.userId,
      before: s.rating,
      after,
    };
  });
}
