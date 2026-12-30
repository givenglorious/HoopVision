import { COURT } from '../physics/constants';
import type { ShotClassification, ShotOutcome } from '../physics/HoopScoring';
import { DIFFICULTY_PRESETS, type ShotDifficulty } from './PlayerSettings';

export type GamePhase = 'menu' | 'playing' | 'gameover';

export type PowerFeedback = 'TOO SOFT' | 'PERFECT' | 'TOO STRONG';

export interface ShotNotification {
  id: number;
  classification: ShotClassification;
  points: number;
  made: boolean;
  powerPct: number;
  powerFeedback: PowerFeedback;
  releaseQuality: number;
  isGreenRelease: boolean;
  isBuzzerBeater: boolean;
  timestampMs: number;
}

export interface GreenReleaseFlash {
  id: number;
  quality: number;
  timestampMs: number;
}

export interface GameSnapshot {
  phase: GamePhase;
  score: number;
  bestScore: number;
  timeRemaining: number;
  shotsAttempted: number;
  shotsMade: number;
  streak: number;
  bestStreak: number;
  isNewBest: boolean;
  buzzerBeaterMade: boolean;
  notification: ShotNotification | null;
  greenFlash: GreenReleaseFlash | null;
}

const BEST_SCORE_STORAGE_KEY = 'hoopvision_best_score_v1';

export function loadBestScore(): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 0;
    const raw = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveBestScore(score: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function createInitialGameSnapshot(bestScore = loadBestScore()): GameSnapshot {
  return {
    phase: 'menu',
    score: 0,
    bestScore,
    timeRemaining: COURT.ROUND_DURATION_SECONDS,
    shotsAttempted: 0,
    shotsMade: 0,
    streak: 0,
    bestStreak: 0,
    isNewBest: false,
    buzzerBeaterMade: false,
    notification: null,
    greenFlash: null,
  };
}

export function startNewRound(prev: GameSnapshot): GameSnapshot {
  return {
    phase: 'playing',
    score: 0,
    bestScore: prev.bestScore,
    timeRemaining: COURT.ROUND_DURATION_SECONDS,
    shotsAttempted: 0,
    shotsMade: 0,
    streak: 0,
    bestStreak: 0,
    isNewBest: false,
    buzzerBeaterMade: false,
    notification: null,
    greenFlash: null,
  };
}

export function recordShotAttempt(
  prev: GameSnapshot,
  releaseQuality = 0,
  isGreenRelease = false,
  nowMs = 0,
): GameSnapshot {
  if (prev.phase !== 'playing') return prev;
  return {
    ...prev,
    shotsAttempted: prev.shotsAttempted + 1,
    greenFlash: isGreenRelease
      ? {
          id: prev.shotsAttempted + 1,
          quality: releaseQuality,
          timestampMs: nowMs,
        }
      : prev.greenFlash,
  };
}

export function classifyPowerFeedback(
  powerNormalized: number,
  difficulty: ShotDifficulty = 'medium',
): PowerFeedback {
  const preset = DIFFICULTY_PRESETS[difficulty] ?? DIFFICULTY_PRESETS.medium;
  if (powerNormalized < preset.sweetSpotMin) return 'TOO SOFT';
  if (powerNormalized > preset.sweetSpotMax) return 'TOO STRONG';
  return 'PERFECT';
}

export function applyShotOutcome(
  prev: GameSnapshot,
  outcome: ShotOutcome,
  nowMs: number,
  shotPowerNormalized = 0.5,
  difficulty: ShotDifficulty = 'medium',
  releaseQuality = 0,
  isGreenRelease = false,
): GameSnapshot {
  const newScore = prev.score + outcome.points;
  const isNewBest = newScore > prev.bestScore;
  const bestScore = isNewBest ? newScore : prev.bestScore;

  if (isNewBest) {
    saveBestScore(bestScore);
  }

  const nextStreak = outcome.made ? prev.streak + 1 : 0;
  // Real NBA buzzer beater: basket scored with <= 2.5s left OR released before 0:00 while ball was in flight!
  const isBuzzerBeater = outcome.made && prev.timeRemaining <= 2.5;
  return {
    ...prev,
    score: newScore,
    bestScore,
    shotsMade: prev.shotsMade + (outcome.made ? 1 : 0),
    streak: nextStreak,
    bestStreak: Math.max(prev.bestStreak, nextStreak),
    isNewBest: prev.isNewBest || isNewBest,
    buzzerBeaterMade: prev.buzzerBeaterMade || isBuzzerBeater,
    notification: {
      id: outcome.shotId,
      classification: outcome.classification,
      points: outcome.points,
      made: outcome.made,
      powerPct: Math.round(shotPowerNormalized * 100),
      powerFeedback: classifyPowerFeedback(shotPowerNormalized, difficulty),
      releaseQuality,
      isGreenRelease,
      isBuzzerBeater,
      timestampMs: nowMs,
    },
  };
}

export function tickRoundTimer(
  prev: GameSnapshot,
  dtSeconds: number,
  ballInFlight = false,
): GameSnapshot {
  if (prev.phase !== 'playing') return prev;
  const nextTime = Math.max(0, prev.timeRemaining - dtSeconds);
  if (nextTime <= 0) {
    // Authentic NBA rule: if a shot is already in the air at 0:00, keep play live until it lands!
    return {
      ...prev,
      timeRemaining: 0,
      phase: ballInFlight ? 'playing' : 'gameover',
    };
  }
  return {
    ...prev,
    timeRemaining: nextTime,
  };
}
