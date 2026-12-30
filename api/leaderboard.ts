import { get, put } from '@vercel/blob';

interface LeaderboardPlayer {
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

interface LeaderboardRun {
  id: string;
  name: string;
  location: string;
  score: number;
  shotsMade: number;
  shotsAttempted: number;
  bestStreak: number;
  playedAt: string;
}

interface StoredBoard {
  players: LeaderboardPlayer[];
  recentRuns: LeaderboardRun[];
}

const BLOB_PATH = 'leaderboard/v1.json';
const MAX_PLAYERS = 200;
const MAX_RECENT_RUNS = 50;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function clampInt(raw: unknown, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

async function readBoard(): Promise<StoredBoard> {
  try {
    const res = await get(BLOB_PATH, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return { players: [], recentRuns: [] };
    }
    const parsed = (await new Response(res.stream).json()) as Partial<StoredBoard>;
    return {
      players: Array.isArray(parsed.players) ? parsed.players : [],
      recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns : [],
    };
  } catch (err) {
    // Missing blob on first boot returns empty board; log unexpected storage errors
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.toLowerCase().includes('not found')) {
      console.error('[leaderboard] read error:', err);
    }
    return { players: [], recentRuns: [] };
  }
}

export async function GET(): Promise<Response> {
  try {
    const board = await readBoard();
    return new Response(JSON.stringify(board), { status: 200, headers: JSON_HEADERS });
  } catch (err) {
    console.error('[leaderboard] GET failed:', err);
    return new Response(JSON.stringify({ error: 'Unable to load leaderboard' }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const name = sanitizeText(body.name, 20);
    if (!name) {
      return new Response(JSON.stringify({ error: 'Player name is required' }), {
        status: 400,
        headers: JSON_HEADERS,
      });
    }

    const location = sanitizeText(body.location, 32);
    const runId = sanitizeText(body.runId, 48) || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const shotsMade = clampInt(body.shotsMade, 0, 80);
    const shotsAttempted = clampInt(body.shotsAttempted, shotsMade, 120);
    // Enforce score consistency with 2-point baskets (prevents spoofed arbitrary scores)
    const rawScore = clampInt(body.score, 0, 160);
    const score = Math.min(rawScore, shotsMade * 2);
    const bestStreak = clampInt(body.bestStreak, 0, shotsMade);
    const nowIso = new Date().toISOString();

    const board = await readBoard();

    // Idempotency check so duplicate round submissions are ignored
    if (board.recentRuns.some((r) => r.id === runId)) {
      return new Response(JSON.stringify(board), { status: 200, headers: JSON_HEADERS });
    }

    const key = name.toLowerCase();
    const players = board.players.map((p) => ({ ...p }));
    const existing = players.find((p) => p.key === key);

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
      players.push({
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

    players.sort(
      (a, b) =>
        b.bestScore - a.bestScore ||
        b.totalMade - a.totalMade ||
        b.gamesPlayed - a.gamesPlayed ||
        b.lastPlayedAt.localeCompare(a.lastPlayedAt),
    );

    const nextBoard: StoredBoard = {
      players: players.slice(0, MAX_PLAYERS),
      recentRuns: [
        {
          id: runId,
          name,
          location,
          score,
          shotsMade,
          shotsAttempted,
          bestStreak,
          playedAt: nowIso,
        },
        ...board.recentRuns,
      ].slice(0, MAX_RECENT_RUNS),
    };

    // shortcut: single-blob read-modify-write can drop a concurrent update under heavy load, upgrade to Upstash Redis sorted sets if traffic grows
    await put(BLOB_PATH, JSON.stringify(nextBoard), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
    });

    return new Response(JSON.stringify(nextBoard), { status: 200, headers: JSON_HEADERS });
  } catch (err) {
    console.error('[leaderboard] POST failed:', err);
    return new Response(JSON.stringify({ error: 'Unable to save leaderboard score' }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }
}
