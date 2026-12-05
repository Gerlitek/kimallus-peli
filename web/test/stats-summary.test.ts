import { describe, expect, it } from 'vitest';
import { DEMO_SUMMARY } from '../src/stats/demo';
import { isSummary, toCards, toTiles, type Summary } from '../src/stats/summary';

/** What the nightly job writes today: the leaderboard part only, no game events. */
const SCORES_ONLY: Summary = {
  generated: '2026-12-06T01:00:00Z',
  year: 2026,
  players: 8,
  home: 2,
  best_score: 420,
  median_score: 95,
  highest_level: { '1': 5, '2': 2, '3': 1 },
};

describe('stats summary', () => {
  it('shows four tiles and the level card from the leaderboard alone', () => {
    expect(toTiles(SCORES_ONLY)).toEqual([
      { value: '8', label: 'pelaajaa vuonna 2026' },
      { value: '25 %', label: 'pääsi kotiin asti' },
      { value: '95', label: 'kimallusta, mediaani' },
      { value: '420', label: 'kimallusta, paras' },
    ]);
    const cards = toCards(SCORES_ONLY);
    expect(cards.map((c) => c.title)).toEqual(['Korkein saavutettu taso']);
    expect(cards[0].bars.map((b) => b.value)).toEqual([5, 2, 1]);
  });

  it('adds the event tiles and cards when events are there', () => {
    const tiles = toTiles(DEMO_SUMMARY);
    expect(tiles).toHaveLength(7);
    expect(tiles[0]).toEqual({ value: '112', label: 'pelikertaa' });
    expect(tiles[5].value).toBe('4 min 22 s'); // 262 s
    expect(toCards(DEMO_SUMMARY)).toHaveLength(6);
  });

  it('does not divide by zero before anyone has played', () => {
    const empty = { ...SCORES_ONLY, players: 0, home: 0 };
    expect(toTiles(empty)[1].value).toBe('–');
  });

  it('sorts the favourites from most to least and drops unknown clips', () => {
    const cards = toCards({ ...DEMO_SUMMARY, events: { ...DEMO_SUMMARY.events!, clips: { star: 3, bogus: 99, bow: 7 } } });
    const clips = cards.find((c) => c.title === 'Suosituimmat klipsit')!;
    expect(clips.bars.map((b) => b.label)).toEqual(['Rusetti', 'Tähti']);
  });

  it('shows days as day.month.', () => {
    const days = toCards(DEMO_SUMMARY).find((c) => c.title === 'Pelit päivittäin')!;
    expect(days.bars[0]).toMatchObject({ label: '17.11.', value: 6 });
  });

  it('accepts only something shaped like a summary', () => {
    expect(isSummary(SCORES_ONLY)).toBe(true);
    expect(isSummary(DEMO_SUMMARY)).toBe(true);
    expect(isSummary(null)).toBe(false);
    expect(isSummary({ games: {} })).toBe(false);
    expect(isSummary('<html>')).toBe(false);
  });
});
