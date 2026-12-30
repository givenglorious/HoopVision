export interface PlayerProfile {
  name: string;
  location: string;
}

export interface LeaderboardPlayer {
  key: string;
  name: string;
  location: string;
  bestScore: number;
  bestMade: number;
  totalMade: number;
  totalAttempted: number;
  bestStreak: number;
  gamesPlayed: number;
  lastPlayedAt: string;
}

export interface LeaderboardRun {
  id: string;
  name: string;
  location: string;
  score: number;
  shotsMade: number;
  shotsAttempted: number;
  bestStreak: number;
  playedAt: string;
}

export interface LeaderboardData {
  players: LeaderboardPlayer[];
  recentRuns: LeaderboardRun[];
  source: 'cloud' | 'local';
}

export interface SubmitRunPayload {
  runId: string;
  name: string;
  location: string;
  score: number;
  shotsMade: number;
  shotsAttempted: number;
  bestStreak: number;
}

const PROFILE_STORAGE_KEY = 'hoopvision_player_profile_v1';
const LOCAL_BOARD_STORAGE_KEY = 'hoopvision_local_leaderboard_v1';
const MAX_RECENT_RUNS = 50;
const MAX_PLAYERS = 200;

export function sanitizePlayerName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

export function sanitizeLocation(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32);
}

export function loadPlayerProfile(): PlayerProfile {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { name: '', location: '' };
    }
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { name: '', location: '' };
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    return {
      name: typeof parsed.name === 'string' ? sanitizePlayerName(parsed.name) : '',
      location: typeof parsed.location === 'string' ? sanitizeLocation(parsed.location) : '',
    };
  } catch {
    return { name: '', location: '' };
  }
}

export function savePlayerProfile(profile: PlayerProfile): PlayerProfile {
  const clean: PlayerProfile = {
    name: sanitizePlayerName(profile.name),
    location: sanitizeLocation(profile.location),
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
  return clean;
}

export function mergeRunIntoLeaderboard(
  current: { players: LeaderboardPlayer[]; recentRuns: LeaderboardRun[] },
  payload: SubmitRunPayload,
  nowIso: string = new Date().toISOString(),
): { players: LeaderboardPlayer[]; recentRuns: LeaderboardRun[] } {
  const name = sanitizePlayerName(payload.name);
  if (!name) return current;
  const location = sanitizeLocation(payload.location);
  const key = name.toLowerCase();

  // Idempotency guard so the same round never double-submits
  if (payload.runId && current.recentRuns.some((r) => r.id === payload.runId)) {
    return current;
  }

  const shotsMade = Math.max(0, Math.min(80, Math.floor(payload.shotsMade)));
  const shotsAttempted = Math.max(shotsMade, Math.min(120, Math.floor(payload.shotsAttempted)));
  const score = Math.max(0, Math.min(160, Math.floor(payload.score)));
  const bestStreak = Math.max(0, Math.min(shotsMade, Math.floor(payload.bestStreak)));

  const nextPlayers = current.players.map((p) => ({ ...p }));
  const existing = nextPlayers.find((p) => p.key === key);

  if (existing) {
    existing.name = name;
    if (location) existing.location = location;
    existing.bestScore = Math.max(existing.bestScore, score);
    existing.bestMade = Math.max(existing.bestMade, shotsMade);
    existing.totalMade += shotsMade;
    existing.totalAttempted += shotsAttempted;
    existing.bestStreak = Math.max(existing.bestStreak, bestStreak);
    existing.gamesPlayed += 1;
    existing.lastPlayedAt = nowIso;
  } else {
    nextPlayers.push({
      key,
      name,
      location,
      bestScore: score,
      bestMade: shotsMade,
      totalMade: shotsMade,
      totalAttempted: shotsAttempted,
      bestStreak,
      gamesPlayed: 1,
      lastPlayedAt: nowIso,
    });
  }

  nextPlayers.sort(
    (a, b) =>
      b.bestScore - a.bestScore ||
      b.totalMade - a.totalMade ||
      b.gamesPlayed - a.gamesPlayed ||
      b.lastPlayedAt.localeCompare(a.lastPlayedAt),
  );

  const newRun: LeaderboardRun = {
    id: payload.runId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    location,
    score,
    shotsMade,
    shotsAttempted,
    bestStreak,
    playedAt: nowIso,
  };

  const nextRuns = [newRun, ...current.recentRuns].slice(0, MAX_RECENT_RUNS);

  return {
    players: nextPlayers.slice(0, MAX_PLAYERS),
    recentRuns: nextRuns,
  };
}

function loadLocalBoard(): { players: LeaderboardPlayer[]; recentRuns: LeaderboardRun[] } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { players: [], recentRuns: [] };
    }
    const raw = window.localStorage.getItem(LOCAL_BOARD_STORAGE_KEY);
    if (!raw) return { players: [], recentRuns: [] };
    const parsed = JSON.parse(raw) as Partial<LeaderboardData>;
    return {
      players: Array.isArray(parsed.players) ? parsed.players : [],
      recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns : [],
    };
  } catch {
    return { players: [], recentRuns: [] };
  }
}

function saveLocalBoard(data: { players: LeaderboardPlayer[]; recentRuns: LeaderboardRun[] }): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCAL_BOARD_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // Ignore storage errors
  }
}

export async function fetchLeaderboard(): Promise<LeaderboardData> {
  try {
    const res = await fetch('/api/leaderboard', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (res.ok) {
      const json = (await res.json()) as {
        players?: LeaderboardPlayer[];
        recentRuns?: LeaderboardRun[];
      };
      const board = {
        players: Array.isArray(json.players) ? json.players : [],
        recentRuns: Array.isArray(json.recentRuns) ? json.recentRuns : [],
      };
      saveLocalBoard(board);
      return { ...board, source: 'cloud' };
    }
  } catch {
    // Fall back to local cache when running offline or under plain vite dev
  }

  return { ...loadLocalBoard(), source: 'local' };
}

export async function submitLeaderboardRun(payload: SubmitRunPayload): Promise<LeaderboardData> {
  const localUpdated = mergeRunIntoLeaderboard(loadLocalBoard(), payload);
  saveLocalBoard(localUpdated);

  try {
    const res = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        players?: LeaderboardPlayer[];
        recentRuns?: LeaderboardRun[];
      };
      const board = {
        players: Array.isArray(json.players) ? json.players : localUpdated.players,
        recentRuns: Array.isArray(json.recentRuns) ? json.recentRuns : localUpdated.recentRuns,
      };
      saveLocalBoard(board);
      return { ...board, source: 'cloud' };
    }
  } catch {
    // Keep local fallback when API is unreachable
  }

  return { ...localUpdated, source: 'local' };
}

/**
 * Optional browser-permission city/country detection (only called when user explicitly taps LOCATE).
 */
export async function detectOptionalLocation(): Promise<string | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;

  try {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 600_000,
      });
    });

    const { latitude, longitude } = pos.coords;
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude.toFixed(3)}&lon=${longitude.toFixed(3)}&zoom=10`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      address?: {
        city?: string;
        town?: string;
        village?: string;
        county?: string;
        state?: string;
        country_code?: string;
      };
    };
    const addr = data.address;
    if (!addr) return null;
    const locality = addr.city || addr.town || addr.village || addr.county || addr.state || '';
    const cc = addr.country_code ? addr.country_code.toUpperCase() : '';
    const combined = locality && cc ? `${locality}, ${cc}` : locality || cc;
    return combined ? sanitizeLocation(combined) : null;
  } catch {
    return null;
  }
}
