import { describe, expect, it } from 'vitest';
import { scoreStats } from '../src/logic/stats';

const NOW = new Date('2026-12-06T01:00:00Z');

describe('scoreStats', () => {
  it('counts players, homes, levels, the best and the median score', () => {
    const rows = [
      { score: 80, level: 1, home: false },
      { score: 300, level: 3, home: true },
      { score: 120, level: 2, home: false },
      { score: 100, level: 1, home: false },
    ];
    expect(scoreStats(rows, NOW)).toEqual({
      generated: '2026-12-06T01:00:00.000Z',
      year: 2026,
      players: 4,
      home: 1,
      best_score: 300,
      median_score: 110, // between 100 and 120
      highest_level: { '1': 2, '2': 1, '3': 1 },
    });
  });

  it('takes the middle score when the count is odd', () => {
    const rows = [5, 50, 500].map((score) => ({ score, level: 1, home: false }));
    expect(scoreStats(rows, NOW).median_score).toBe(50);
  });

  it('gives zeros, not errors, before anyone has played this year', () => {
    expect(scoreStats([], NOW)).toMatchObject({
      players: 0,
      home: 0,
      best_score: 0,
      median_score: 0,
      highest_level: { '1': 0, '2': 0, '3': 0 },
    });
  });
});
