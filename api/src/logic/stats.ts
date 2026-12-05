import { LEVEL_COUNT, type ScoreRow, type ScoreStats } from '@kimallus/shared';

/** The parts of a score row the stats need: no name, no session. */
export type StatsRow = Pick<ScoreRow, 'score' | 'level' | 'home'>;

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Counts the year's best runs into the leaderboard part of stats.json. */
export function scoreStats(rows: StatsRow[], now: Date): ScoreStats {
  const scores = rows.map((r) => r.score).sort((a, b) => a - b);
  const highest_level: Record<string, number> = {};
  for (let level = 1; level <= LEVEL_COUNT; level++) highest_level[level] = 0;
  for (const r of rows) highest_level[r.level] = (highest_level[r.level] ?? 0) + 1;
  return {
    generated: now.toISOString(),
    year: now.getUTCFullYear(),
    players: rows.length,
    home: rows.filter((r) => r.home).length,
    best_score: scores.at(-1) ?? 0,
    median_score: median(scores),
    highest_level,
  };
}
