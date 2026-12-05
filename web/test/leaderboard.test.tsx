// @vitest-environment jsdom
import { TOP, type NameIndexes, type ScoreRow } from '@kimallus/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Leaderboard } from '../src/leaderboard/Leaderboard';
import { rankRows } from '../src/leaderboard/rows';
import { refreshLeaderboard } from '../src/leaderboard/store';
import { clearBest, loadBest, newSession, saveBest, saveName, sessionId } from '../src/systems/storage';

const NAME: NameIndexes = [0, 0, 1, 0];
const row = (score: number): ScoreRow => ({ name: [1, 1, 2, 1], score, level: 1, home: false });

describe('rankRows', () => {
  it('places the own best where its score puts it', () => {
    const ranked = rankRows([row(300), row(100)], row(200));
    expect(ranked.map((r) => [r.rank, r.row.score, r.own])).toEqual([
      ['1.', 300, false],
      ['2.', 200, true],
      ['3.', 100, false],
    ]);
  });

  it('shows the own best last, without a rank, when it is below a full top', () => {
    const top = Array.from({ length: TOP }, (_, i) => row(1000 - i));
    const ranked = rankRows(top, row(5));
    expect(ranked).toHaveLength(TOP + 1);
    expect(ranked.at(-1)).toMatchObject({ rank: '–', own: true });
  });

  it('is empty with no rows and no own best', () => {
    expect(rankRows([], null)).toEqual([]);
  });

  it('marks the own best on the server as the own row instead of showing it twice', () => {
    const ranked = rankRows([row(300), row(200), row(100)], row(200));
    expect(ranked.map((r) => [r.rank, r.row.score, r.own])).toEqual([
      ['1.', 300, false],
      ['2.', 200, true],
      ['3.', 100, false],
    ]);
  });

  it('keeps a server row with the same score but another name apart from the own row', () => {
    const other: ScoreRow = { ...row(200), name: NAME };
    expect(rankRows([other], row(200)).filter((r) => r.own)).toHaveLength(1);
    expect(rankRows([other], row(200))).toHaveLength(2);
  });
});

describe('the best belongs to its name', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('starts from nothing after a new name, and the old best is not shown for it', () => {
    saveName(NAME);
    saveBest({ score: 120, level: 2, home: false });
    expect(loadBest().score).toBe(120);
    saveName([1, 1, 2, 1]);
    expect(loadBest()).toEqual({ score: 0, level: 1, home: false });
  });

  it('keeps a best saved before names were stored with it, until the name changes', () => {
    saveName(NAME);
    localStorage.setItem('kimallus.best', JSON.stringify({ score: 90, level: 1, home: false, year: new Date().getUTCFullYear() }));
    expect(loadBest().score).toBe(90);
    // What a new name does (main.ts): without clearing, the old best would follow every new name.
    clearBest();
    saveName([1, 1, 2, 1]);
    expect(loadBest().score).toBe(0);
  });

  it('gives a new name a new session, so the server keeps its scores on their own row', () => {
    const first = sessionId();
    expect(sessionId()).toBe(first);
    newSession();
    expect(sessionId()).not.toBe(first);
  });
});

describe('Leaderboard island', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('asks to play when there is nothing to show', async () => {
    refreshLeaderboard();
    render(<Leaderboard load={async () => []} />);
    expect(await screen.findByText(/Pelaa, niin paras tuloksesi/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('follows the game: a finished round updates the own row without remounting', async () => {
    saveName(NAME);
    saveBest({ score: 120, level: 2, home: false });
    refreshLeaderboard();
    render(<Leaderboard load={async () => []} />);
    expect(await screen.findByText('120')).toBeTruthy();
    expect(screen.getByText(/Tässä näkyy tämän laitteen paras tulos/)).toBeTruthy();

    // The game saves a new best and tells the store; React re-renders from the new snapshot.
    saveBest({ score: 260, level: 3, home: true });
    act(() => refreshLeaderboard());
    expect(await screen.findByText('260')).toBeTruthy();
    expect(screen.queryByText('120')).toBeNull();
  });

  it('fetches the server rows again after every round', async () => {
    let calls = 0;
    const load = async () => {
      calls += 1;
      return [row(500)];
    };
    refreshLeaderboard();
    render(<Leaderboard load={load} />);
    expect(await screen.findByText('500')).toBeTruthy();
    const before = calls;

    await act(async () => refreshLeaderboard());
    expect(calls).toBe(before + 1);
  });
});
