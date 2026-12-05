/**
 * The leaderboard part of stats.json: what the nightly job counts from the score table and the stats page draws.
 * One row per player (a name and its session), its best run, this UTC year. No names, no session ids.
 */
export interface ScoreStats {
  generated: string;
  year: number;
  players: number;
  /** Players whose best run got home. */
  home: number;
  best_score: number;
  median_score: number;
  /** Players by the highest level of their best run: { "1": n, "2": n, "3": n }. */
  highest_level: Record<string, number>;
}
