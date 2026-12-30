import type { HandSide } from '../cv/types';

export type ShotDifficulty = 'easy' | 'medium' | 'hard';
export type PowerMode = 'velocity' | 'charge';

export interface PlayerSettings {
  shootingHand: HandSide; // Dominant shooting hand ('Right' default); guide hand never hijacks shots
  difficulty: ShotDifficulty; // Controls sweet-spot width, speed tolerance & aim discipline
  powerMode: PowerMode; // 'velocity' = pure flick speed, 'charge' = dip/hold rhythmic meter + flick
  shotSensitivity: number; // 0.65 (lighter flick) .. 1.35 (stronger flick)
  aimSensitivity: number; // 0.6 (steady) .. 1.4 (snappy)
  gyroEnabled: boolean; // Hardware deviceorientation + smooth first-person head parallax
  mirrorCamera: boolean; // Horizontal camera mirror
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  shootingHand: 'Right',
  difficulty: 'easy',
  powerMode: 'velocity',
  shotSensitivity: 1.0,
  aimSensitivity: 1.0,
  gyroEnabled: true,
  mirrorCamera: true,
};

export interface DifficultyTuning {
  label: string;
  description: string;
  speedSpan: number; // Total m/s range from 0% to 100% centered on exact ballistic swish speed (50%)
  aimScale: number; // Lateral aim sensitivity multiplier (higher = tighter aim required)
  sweetSpotMin: number;
  sweetSpotMax: number;
}

export const DIFFICULTY_PRESETS: Record<ShotDifficulty, DifficultyTuning> = {
  easy: {
    label: 'Easy',
    description: 'Forgiving sweet spot (36–64%) — smooth makes with earned flick effort',
    speedSpan: 2.15,
    aimScale: 1.0,
    sweetSpotMin: 0.36,
    sweetSpotMax: 0.64,
  },
  medium: {
    label: 'Medium',
    description: 'Balanced precision sweet spot (41–59%) with realistic rim rattles',
    speedSpan: 2.75,
    aimScale: 1.08,
    sweetSpotMin: 0.41,
    sweetSpotMax: 0.59,
  },
  hard: {
    label: 'Hard',
    description: 'Pro precision sweet spot (45–55%) — tight power & aim discipline',
    speedSpan: 3.55,
    aimScale: 1.2,
    sweetSpotMin: 0.45,
    sweetSpotMax: 0.55,
  },
};

function normalizeDifficulty(raw: unknown): ShotDifficulty {
  if (raw === 'easy' || raw === 'arcade') return 'easy';
  if (raw === 'medium' || raw === 'pro') return 'medium';
  if (raw === 'hard' || raw === 'simulation') return 'hard';
  return 'easy';
}

const SETTINGS_STORAGE_KEY = 'hoopvision_player_settings_v3';

export function loadPlayerSettings(): PlayerSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_PLAYER_SETTINGS };
    }
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLAYER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PlayerSettings>;
    return {
      shootingHand: parsed.shootingHand === 'Left' ? 'Left' : 'Right',
      difficulty: normalizeDifficulty(parsed.difficulty),
      powerMode: parsed.powerMode === 'charge' ? 'charge' : 'velocity',
      shotSensitivity:
        typeof parsed.shotSensitivity === 'number'
          ? Math.max(0.65, Math.min(1.35, parsed.shotSensitivity))
          : 1.0,
      aimSensitivity:
        typeof parsed.aimSensitivity === 'number'
          ? Math.max(0.6, Math.min(1.4, parsed.aimSensitivity))
          : 1.0,
      gyroEnabled: typeof parsed.gyroEnabled === 'boolean' ? parsed.gyroEnabled : true,
      mirrorCamera: typeof parsed.mirrorCamera === 'boolean' ? parsed.mirrorCamera : true,
    };
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

export function savePlayerSettings(settings: PlayerSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}
