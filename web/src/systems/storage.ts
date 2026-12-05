import { isValidName, type NameIndexes } from '../logic/names';

/** localStorage can be missing or blocked; the game works without it. */
const BEST_KEY = 'kimallus.best';

/**
 * The best run in this browser: the score, the level reached and whether the ride got home.
 * It belongs to the name it was played with: a new name starts from nothing.
 */
export interface BestRun {
  score: number;
  level: number;
  home: boolean;
}

/** The leaderboard starts over every UTC year, and so does the own best. Bests saved before the year was stored are from 2026. */
const thisYear = () => new Date().getUTCFullYear();
const FIRST_YEAR = 2026;

export function loadBest(): BestRun {
  try {
    const name = loadName();
    const v: unknown = JSON.parse(localStorage.getItem(BEST_KEY) ?? '0');
    // Earlier versions stored the score alone, as a number.
    if (typeof v === 'number' && Number.isFinite(v) && thisYear() === FIRST_YEAR) return { score: v, level: 1, home: false };
    const run = v as (Partial<BestRun> & { year?: number; name?: unknown }) | null;
    // Bests saved before the name was stored belong to the name in use.
    const sameName = run?.name === undefined || (name !== null && sameNames(run.name, name));
    if (run && sameName && Number.isFinite(run.score) && Number.isFinite(run.level) && (run.year ?? FIRST_YEAR) === thisYear()) {
      return { score: Number(run.score), level: Number(run.level), home: run.home === true };
    }
  } catch {
    // Unreadable: start from nothing.
  }
  return { score: 0, level: 1, home: false };
}

/** A new name is a new player: its best starts from nothing, whatever was stored before. */
export function clearBest(): void {
  try {
    localStorage.removeItem(BEST_KEY);
  } catch {
    // Nothing stored.
  }
}

export function saveBest(run: BestRun): void {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify({ ...run, year: thisYear(), name: loadName() }));
  } catch {
    // Not saved; nothing else to do.
  }
}

const NAME_KEY = 'kimallus.name';

export function sameNames(a: unknown, b: NameIndexes): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The player's drawn name, or null when there is none yet (or it is no longer valid). */
export function loadName(): NameIndexes | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(NAME_KEY) ?? 'null');
    return isValidName(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveName(name: NameIndexes): void {
  try {
    localStorage.setItem(NAME_KEY, JSON.stringify(name));
  } catch {
    // Not saved; a new name is drawn next time.
  }
}

const SESSION_KEY = 'kimallus.session';

/**
 * A random id for this browser tab, kept until the tab is closed. The server keeps one score per id: the best run.
 * Not personal data: it is not tied to the player, the device or the address.
 */
export function sessionId(): string {
  try {
    const stored = sessionStorage.getItem(SESSION_KEY);
    if (stored) return stored;
    const id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    // No storage: a new id per page load is fine.
    return (fallbackId ??= crypto.randomUUID());
  }
}
let fallbackId: string | undefined;

/**
 * Forgets the session id, so the next score gets a new one. Called when the name changes: the server keeps one
 * row per session, and a new name must not inherit the old name's row (or lose to its higher score).
 */
export function newSession(): void {
  fallbackId = undefined;
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // No storage: the fallback id is enough.
  }
}
