import { useMemo, useState } from 'react';
import { MapPin, RefreshCw, X } from 'lucide-react';
import type { LeaderboardData } from '../game/LeaderboardService';

interface LeaderboardPanelProps {
  isOpen: boolean;
  data: LeaderboardData;
  loading: boolean;
  currentPlayerName: string;
  onRefresh: () => void;
  onClose: () => void;
}

type BoardTab = 'leaders' | 'recent';
type SortMode = 'bestScore' | 'totalMade';

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

/**
 * Restrained editorial broadcast scoreboard ledger — monochrome dark surface,
 * crisp 1px hairlines, tabular numbers, single basketball-orange highlight.
 */
export function LeaderboardPanel({
  isOpen,
  data,
  loading,
  currentPlayerName,
  onRefresh,
  onClose,
}: LeaderboardPanelProps) {
  const [tab, setTab] = useState<BoardTab>('leaders');
  const [sortBy, setSortBy] = useState<SortMode>('bestScore');

  const currentKey = currentPlayerName.trim().toLowerCase();

  const sortedPlayers = useMemo(() => {
    const list = [...data.players];
    if (sortBy === 'totalMade') {
      list.sort(
        (a, b) =>
          b.totalMade - a.totalMade ||
          b.bestScore - a.bestScore ||
          b.gamesPlayed - a.gamesPlayed,
      );
    } else {
      list.sort(
        (a, b) =>
          b.bestScore - a.bestScore ||
          b.totalMade - a.totalMade ||
          b.gamesPlayed - a.gamesPlayed,
      );
    }
    return list;
  }, [data.players, sortBy]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="HOOPVISION Leaderboard"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84vh] w-full max-w-2xl flex-col border border-white/12 bg-[#080b12]/97 text-white shadow-2xl"
      >
        {/* Top Editorial Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-black uppercase tracking-[0.08em] text-white">
              Leaderboard
            </h2>
            <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              {data.players.length} Players • {data.recentRuns.length} Recent Games
              {data.source === 'local' ? ' • Local Preview' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="cursor-pointer p-2 text-white/50 transition hover:text-white disabled:opacity-40"
              aria-label="Refresh leaderboard"
              title="Refresh"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer p-2 text-white/50 transition hover:text-white"
              aria-label="Close leaderboard"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Hairline Tabs + Sort Toggle */}
        <div className="flex items-center justify-between border-b border-white/10 px-6">
          <div className="flex gap-6">
            <button
              type="button"
              onClick={() => setTab('leaders')}
              className={`cursor-pointer border-b-2 py-3 text-[11px] font-bold uppercase tracking-[0.2em] transition ${
                tab === 'leaders'
                  ? 'border-[#ff5c16] text-white'
                  : 'border-transparent text-white/45 hover:text-white/80'
              }`}
            >
              Top Shooters
            </button>
            <button
              type="button"
              onClick={() => setTab('recent')}
              className={`cursor-pointer border-b-2 py-3 text-[11px] font-bold uppercase tracking-[0.2em] transition ${
                tab === 'recent'
                  ? 'border-[#ff5c16] text-white'
                  : 'border-transparent text-white/45 hover:text-white/80'
              }`}
            >
              Recent Activity
            </button>
          </div>

          {tab === 'leaders' && (
            <div className="flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.16em]">
              <button
                type="button"
                onClick={() => setSortBy('bestScore')}
                className={`cursor-pointer transition ${
                  sortBy === 'bestScore' ? 'text-[#ff5c16]' : 'text-white/40 hover:text-white/75'
                }`}
              >
                Best Pts
              </button>
              <span className="text-white/20">/</span>
              <button
                type="button"
                onClick={() => setSortBy('totalMade')}
                className={`cursor-pointer transition ${
                  sortBy === 'totalMade' ? 'text-[#ff5c16]' : 'text-white/40 hover:text-white/75'
                }`}
              >
                Most Made
              </button>
            </div>
          )}
        </div>

        {/* Table Body (sleek Y-scroll only, zero X-overflow) */}
        <div className="hv-scroll flex-1 px-5 py-3 sm:px-6">
          {tab === 'leaders' ? (
            sortedPlayers.length === 0 ? (
              <div className="py-16 text-center text-xs uppercase tracking-[0.2em] text-white/40">
                No scores on the board yet — be the first to shoot.
              </div>
            ) : (
              <table className="w-full table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-white/10 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
                    <th className="w-9 py-2.5 font-semibold">#</th>
                    <th className="py-2.5 font-semibold">Player</th>
                    <th className="w-16 py-2.5 text-right font-semibold">Best</th>
                    <th className="w-16 py-2.5 text-right font-semibold">Made</th>
                    <th className="hidden w-14 py-2.5 text-right font-semibold sm:table-cell">FG%</th>
                    <th className="hidden w-12 py-2.5 pr-1 text-right font-semibold sm:table-cell">GP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {sortedPlayers.map((player, idx) => {
                    const isSelf = currentKey !== '' && player.key === currentKey;
                    const fg =
                      player.totalAttempted > 0
                        ? Math.round((player.totalMade / player.totalAttempted) * 100)
                        : 0;
                    return (
                      <tr
                        key={player.key}
                        className={isSelf ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]'}
                      >
                        <td
                          className={`py-3 font-mono text-xs font-bold tabular-nums ${
                            idx === 0 ? 'text-[#ff5c16]' : 'text-white/45'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`truncate font-semibold ${
                                isSelf ? 'text-[#ff7b3a]' : 'text-white'
                              }`}
                            >
                              {player.name}
                            </span>
                            {isSelf && (
                              <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#ff5c16]">
                                YOU
                              </span>
                            )}
                          </div>
                          {player.location && (
                            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-white/45">
                              <MapPin className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{player.location}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 text-right font-mono text-base font-bold tabular-nums text-white">
                          {player.bestScore}
                        </td>
                        <td className="py-3 text-right font-mono text-sm font-semibold tabular-nums text-white/85">
                          {player.totalMade}
                        </td>
                        <td className="hidden py-3 text-right font-mono text-xs tabular-nums text-white/55 sm:table-cell">
                          {fg}%
                        </td>
                        <td className="hidden py-3 pr-1 text-right font-mono text-xs tabular-nums text-white/45 sm:table-cell">
                          {player.gamesPlayed}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : data.recentRuns.length === 0 ? (
            <div className="py-16 text-center text-xs uppercase tracking-[0.2em] text-white/40">
              No games recorded yet.
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse text-left">
              <thead>
                <tr className="border-b border-white/10 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
                  <th className="py-2.5 font-semibold">Player</th>
                  <th className="w-16 py-2.5 text-right font-semibold">Pts</th>
                  <th className="w-20 py-2.5 text-right font-semibold">Made</th>
                  <th className="w-14 py-2.5 pr-1 text-right font-semibold">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {data.recentRuns.map((run) => {
                  const isSelf =
                    currentKey !== '' && run.name.trim().toLowerCase() === currentKey;
                  return (
                    <tr
                      key={run.id}
                      className={isSelf ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]'}
                    >
                      <td className="py-3 pr-3">
                        <div
                          className={`truncate font-semibold ${
                            isSelf ? 'text-[#ff7b3a]' : 'text-white'
                          }`}
                        >
                          {run.name}
                        </div>
                        {run.location && (
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-white/45">
                            <MapPin className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{run.location}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 text-right font-mono text-base font-bold tabular-nums text-white">
                        {run.score}
                      </td>
                      <td className="py-3 text-right font-mono text-xs tabular-nums text-white/70">
                        {run.shotsMade}/{run.shotsAttempted}
                      </td>
                      <td className="py-3 pr-1 text-right font-mono text-[11px] tabular-nums text-white/45">
                        {formatRelativeTime(run.playedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
