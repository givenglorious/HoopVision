import type { HandSide } from '../cv/types';

export type ShotDifficulty = 'arcade' | 'pro' | 'simulation';
export type PowerMode = 'velocity' | 'charge';

export interface PlayerSettings {
  shootingHand: HandSide; // Dominant shooting hand ('Right' default); guide hand never hijacks shots
  difficulty: ShotDifficulty; // Controls sweet-spot width & speed tolerance
  powerMode: PowerMode; // 'velocity' = pure flick speed, 'charge' = dip/hold rhythmic meter + flick
  shotSensitivity: number; // 0.65 (lighter flick) .. 1.35 (stronger flick)
  aimSensitivity: number; // 0.6 (steady) .. 1.4 (snappy)
  gyroEnabled: boolean; // Hardware deviceorientation + smooth first-person head parallax
  mirrorCamera: boolean; // Horizontal camera mirror
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  shootingHand: 'Right',
  difficulty: 'arcade',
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
  sweetSpotMin: number;
  sweetSpotMax: number;
}

export const DIFFICULTY_PRESETS: Record<ShotDifficulty, DifficultyTuning> = {
  arcade: {
    label: 'Arcade',
    description: 'Easy logical sweet spot (34–66%) — forgiving makes, real soft/hard misses',
    speedSpan: 2.0,
    sweetSpotMin: 0.34,
    sweetSpotMax: 0.66,
  },
  pro: {
    label: 'Pro',
    description: 'Balanced precision sweet spot (40–60%)',
    speedSpan: 2.5,
    sweetSpotMin: 0.4,
    sweetSpotMax: 0.6,
  },
  simulation: {
    label: 'Sim',
    description: 'Tight NBA precision sweet spot (44–56%)',
    speedSpan: 3.1,
    sweetSpotMin: 0.44,
    sweetSpotMax: 0.56,
  },
};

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
      difficulty:
        parsed.difficulty === 'arcade' ||
        parsed.difficulty === 'pro' ||
        parsed.difficulty === 'simulation'
          ? parsed.difficulty
          : 'arcade',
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
