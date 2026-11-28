import { pushCloudSnapshot } from './cloudSync';
import { accountSession } from './accountStorage';
import type { GameState } from '../types/game';
import { isValidRemoteGameState } from '../../shared/game-state-schema.mjs';

const SNAPSHOT_KEY = 'couple-spin-active-game';

export function saveSnapshot(game: GameState, syncCloud = true): void {
  if ((game.screen !== 'game' && !game.paused) || game.finishEventId) return;
  const snapshot = { ...game, screen: 'game' as const };
  try {
    accountSession.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    if (syncCloud) void pushCloudSnapshot(snapshot);
  } catch {}
}

export function loadSnapshot(): GameState | null {
  try {
    const raw = accountSession.getItem(SNAPSHOT_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    const snapshot = readLocalSnapshot(value);
    return snapshot ? prepareLocalResume(snapshot) : null;
  } catch {
    return null;
  }
}

export function prepareLocalResume(game: GameState): GameState {
  return {
    ...game, screen: 'game', paused: false, isSpinning: false, uiBlocked: false, wheelLanded: false,
    timeDeadlineMs: game.timeLimitSeconds != null && !game.currentTask
      ? Date.now() + (game.timeRemainingSeconds ?? game.timeLimitSeconds) * 1000 : null,
  };
}

export function isValidLocalSnapshot(value: unknown): value is GameState {
  return isValidRemoteGameState(value) && value.screen === 'game' && !value.finishEventId;
}

export function readLocalSnapshot(value: unknown): GameState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // Older releases saved games before the deadline and finish ID were introduced.
  const snapshot = { timeDeadlineMs: null, finishEventId: null, ...value };
  return isValidLocalSnapshot(snapshot) ? snapshot : null;
}

export function clearSnapshot(): void {
  try {
    accountSession.removeItem(SNAPSHOT_KEY);
  } catch {}
}
