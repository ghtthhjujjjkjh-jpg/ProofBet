/**
 * app/page.tsx — TxLINE Match Dashboard
 *
 * Demo mode simulates the full match lifecycle:
 *   upcoming → live → finished
 *
 * Toggle off demo mode to use the live TxLINE API via useTxLine().
 */

import { useState, useEffect, useCallback } from 'react';
import { useTxLine, type Match, type MatchStatus } from '@/hooks/useTxLine';

// ── Mock data for demo mode ──────────────────────────────────────────────────
const INITIAL_MOCK_MATCHES: Match[] = [
  {
    id: 'demo-1',
    homeTeam: 'Manchester City',
    awayTeam: 'Liverpool',
    status: 'live',
    homeScore: 2,
    awayScore: 1,
    startTime: new Date(Date.now() - 65 * 60_000).toISOString(),
    league: 'Premier League',
  },
  {
    id: 'demo-2',
    homeTeam: 'Real Madrid',
    awayTeam: 'Barcelona',
    status: 'upcoming',
    startTime: new Date(Date.now() + 90 * 60_000).toISOString(),
    league: 'La Liga',
  },
  {
    id: 'demo-3',
    homeTeam: 'Bayern Munich',
    awayTeam: 'PSG',
    status: 'finished',
    homeScore: 3,
    awayScore: 2,
    startTime: new Date(Date.now() - 120 * 60_000).toISOString(),
    league: 'UEFA Champions League',
    result: 1,
    resolved: true,
  },
  {
    id: 'demo-4',
    homeTeam: 'Arsenal',
    awayTeam: 'Chelsea',
    status: 'upcoming',
    startTime: new Date(Date.now() + 180 * 60_000).toISOString(),
    league: 'Premier League',
  },
  {
    id: 'demo-5',
    homeTeam: 'Juventus',
    awayTeam: 'AC Milan',
    status: 'live',
    homeScore: 0,
    awayScore: 0,
    startTime: new Date(Date.now() - 30 * 60_000).toISOString(),
    league: 'Serie A',
  },
  {
    id: 'demo-6',
    homeTeam: 'Ajax',
    awayTeam: 'PSV Eindhoven',
    status: 'finished',
    homeScore: 1,
    awayScore: 1,
    startTime: new Date(Date.now() - 150 * 60_000).toISOString(),
    league: 'Eredivisie',
    result: 2,
    resolved: true,
  },
];

// ── Demo simulation hook ─────────────────────────────────────────────────────
function useDemoMatches(enabled: boolean) {
  const [matches, setMatches] = useState<Match[]>(INITIAL_MOCK_MATCHES);
  const [simIndex, setSimIndex] = useState(0);

  // Sequence of state transitions to simulate
  const transitions: Array<{
    id: string;
    patch: Partial<Match>;
    label: string;
  }> = [
    {
      id: 'demo-2',
      patch: { status: 'live', homeScore: 0, awayScore: 0 },
      label: 'Real Madrid vs Barcelona kicked off!',
    },
    {
      id: 'demo-2',
      patch: { homeScore: 1, awayScore: 0 },
      label: 'GOAL! Real Madrid 1-0 Barcelona',
    },
    {
      id: 'demo-1',
      patch: { homeScore: 2, awayScore: 2 },
      label: 'GOAL! Man City 2-2 Liverpool',
    },
    {
      id: 'demo-2',
      patch: { homeScore: 1, awayScore: 1 },
      label: 'GOAL! Real Madrid 1-1 Barcelona',
    },
    {
      id: 'demo-5',
      patch: { homeScore: 1, awayScore: 0 },
      label: 'GOAL! Juventus 1-0 AC Milan',
    },
    {
      id: 'demo-1',
      patch: { status: 'finished', homeScore: 2, awayScore: 2, result: 2, resolved: false },
      label: 'Full time: Man City 2-2 Liverpool',
    },
    {
      id: 'demo-1',
      patch: { resolved: true },
      label: 'On-chain resolved: Man City vs Liverpool',
    },
    {
      id: 'demo-2',
      patch: { status: 'finished', homeScore: 2, awayScore: 1, result: 1, resolved: false },
      label: 'Full time: Real Madrid 2-1 Barcelona',
    },
    {
      id: 'demo-2',
      patch: { resolved: true },
      label: 'On-chain resolved: Real Madrid vs Barcelona',
    },
    {
      id: 'demo-4',
      patch: { status: 'live', homeScore: 0, awayScore: 0 },
      label: 'Arsenal vs Chelsea kicked off!',
    },
  ];

  useEffect(() => {
    if (!enabled) return;

    const interval = setInterval(() => {
      setSimIndex((prev) => {
        const next = prev % transitions.length;
        const t = transitions[next];
        setMatches((prevMatches) =>
          prevMatches.map((m) =>
            m.id === t.id ? { ...m, ...t.patch } : m,
          ),
        );
        return next + 1;
      });
    }, 4000);

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const reset = useCallback(() => {
    setMatches(INITIAL_MOCK_MATCHES);
    setSimIndex(0);
  }, []);

  return { matches, reset };
}

// ── Status badge ─────────────────────────────────────────────────────────────
function StatusBadge({ status }: { status: MatchStatus }) {
  if (status === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#14F195]/15 px-2.5 py-0.5 text-xs font-semibold text-[#14F195] ring-1 ring-[#14F195]/30">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#14F195] opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-[#14F195]" />
        </span>
        LIVE
      </span>
    );
  }
  if (status === 'upcoming') {
    return (
      <span className="inline-flex items-center rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-400 ring-1 ring-sky-400/30">
        UPCOMING
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-white/5 px-2.5 py-0.5 text-xs font-semibold text-white/40 ring-1 ring-white/10">
      FINISHED
    </span>
  );
}

// ── Result pill ───────────────────────────────────────────────────────────────
function ResultPill({ result }: { result?: 1 | 2 | 3 }) {
  if (!result) return null;
  const labels: Record<number, string> = { 1: 'Home Win', 2: 'Draw', 3: 'Away Win' };
  return (
    <span className="rounded bg-[#9945FF]/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#9945FF]">
      {labels[result]}
    </span>
  );
}

// ── Match card ───────────────────────────────────────────────────────────────
function MatchCard({ match }: { match: Match }) {
  const isLive = match.status === 'live';
  const isFinished = match.status === 'finished';
  const hasScore = match.homeScore !== undefined;

  return (
    <div
      className={`group relative flex flex-col gap-3 rounded-2xl border p-5 transition-all duration-300 ${
        isLive
          ? 'border-[#14F195]/25 bg-[#14F195]/5 shadow-[0_0_24px_-8px_#14F195]'
          : 'border-white/8 bg-white/3 hover:border-white/15 hover:bg-white/5'
      }`}
    >
      {/* League + Status */}
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium uppercase tracking-widest text-white/30">
          {match.league ?? 'Match'}
        </span>
        <StatusBadge status={match.status} />
      </div>

      {/* Teams + Score */}
      <div className="flex items-center justify-between gap-4">
        {/* Home */}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <span
            className={`truncate text-sm font-semibold leading-tight ${
              isFinished && match.result === 1
                ? 'text-[#14F195]'
                : 'text-white'
            }`}
          >
            {match.homeTeam}
          </span>
          <span className="text-[10px] text-white/30">Home</span>
        </div>

        {/* Score / vs */}
        <div className="flex shrink-0 items-center gap-2">
          {hasScore ? (
            <>
              <span className="min-w-[1.5rem] text-center text-2xl font-bold tabular-nums text-white">
                {match.homeScore}
              </span>
              <span className="text-white/30">—</span>
              <span className="min-w-[1.5rem] text-center text-2xl font-bold tabular-nums text-white">
                {match.awayScore}
              </span>
            </>
          ) : (
            <span className="text-sm font-semibold text-white/25">vs</span>
          )}
        </div>

        {/* Away */}
        <div className="flex min-w-0 flex-1 flex-col items-end gap-0.5">
          <span
            className={`truncate text-sm font-semibold leading-tight ${
              isFinished && match.result === 3
                ? 'text-[#14F195]'
                : 'text-white'
            }`}
          >
            {match.awayTeam}
          </span>
          <span className="text-[10px] text-white/30">Away</span>
        </div>
      </div>

      {/* Footer: time / result / chain status */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-white/25">
          {isFinished
            ? `Ended ${formatTime(match.startTime)}`
            : isLive
              ? `Started ${formatTime(match.startTime)}`
              : `Starts ${formatTime(match.startTime)}`}
        </span>
        <div className="flex items-center gap-2">
          {isFinished && <ResultPill result={match.result} />}
          {isFinished && (
            <span
              className={`text-[10px] font-medium ${
                match.resolved ? 'text-[#14F195]' : 'text-white/30'
              }`}
            >
              {match.resolved ? '⛓ Resolved' : '⏳ Pending'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Stat card ─────────────────────────────────────────────────────────────────
function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl border border-white/8 bg-white/3 px-5 py-4">
      <span
        className={`text-2xl font-bold tabular-nums ${
          accent ? 'text-[#14F195]' : 'text-white'
        }`}
      >
        {value}
      </span>
      <span className="text-[11px] uppercase tracking-widest text-white/30">
        {label}
      </span>
    </div>
  );
}

// ── Time formatter ────────────────────────────────────────────────────────────
function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diff = Math.abs(now - d.getTime());
    const mins = Math.round(diff / 60_000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '—';
  }
}

// ── Main page component ───────────────────────────────────────────────────────
export default function HomePage() {
  // ── Demo mode toggle (true = use mock data, false = live TxLINE API)
  const [useDemo, setUseDemo] = useState(true);

  // Demo simulation
  const { matches: demoMatches, reset: resetDemo } = useDemoMatches(useDemo);

  // Live API data
  const {
    matches: liveMatches,
    loading,
    error,
    connected,
    refresh,
  } = useTxLine();

  const matches = useDemo ? demoMatches : liveMatches;
  const liveNow = matches.filter((m) => m.status === 'live');
  const upcoming = matches.filter((m) => m.status === 'upcoming');
  const finished = matches.filter((m) => m.status === 'finished');

  const handleToggleDemo = () => {
    setUseDemo((v) => {
      if (!v) resetDemo(); // reset simulation on re-enter
      return !v;
    });
  };

  return (
    <div className="min-h-screen bg-[#0a0e1a] text-white">
      {/* ── Header ── */}
      <header className="sticky top-0 z-10 border-b border-white/8 bg-[#0a0e1a]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#9945FF]">
              <span className="text-sm font-black tracking-tighter text-white">Tx</span>
            </div>
            <div>
              <span className="text-sm font-bold tracking-wide text-white">
                TxLINE
              </span>
              <span className="ml-1.5 rounded bg-[#14F195]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-widest text-[#14F195]">
                Devnet
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Live API status indicator */}
            {!useDemo && (
              <span className={`flex items-center gap-1.5 text-[11px] ${connected ? 'text-[#14F195]' : 'text-white/30'}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-[#14F195]' : 'bg-white/20'}`} />
                {connected ? 'Connected' : 'Connecting…'}
              </span>
            )}

            {/* Demo mode toggle */}
            <button
              onClick={handleToggleDemo}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-all ${
                useDemo
                  ? 'border-[#9945FF]/40 bg-[#9945FF]/15 text-[#9945FF]'
                  : 'border-white/15 bg-white/5 text-white/50 hover:text-white'
              }`}
            >
              <span
                className={`h-3.5 w-6 rounded-full transition-colors ${
                  useDemo ? 'bg-[#9945FF]' : 'bg-white/20'
                } relative`}
              >
                <span
                  className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-transform ${
                    useDemo ? 'translate-x-[14px]' : 'translate-x-0.5'
                  }`}
                />
              </span>
              Demo Mode
            </button>

            {/* Refresh button (live mode only) */}
            {!useDemo && (
              <button
                onClick={() => void refresh()}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-white/60 transition hover:text-white"
              >
                Refresh
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        {/* ── Mode banner ── */}
        {useDemo ? (
          <div className="flex items-start gap-3 rounded-xl border border-[#9945FF]/20 bg-[#9945FF]/8 p-4 text-sm">
            <span className="mt-0.5 text-lg">🎮</span>
            <div>
              <p className="font-semibold text-white">Demo Mode is active</p>
              <p className="mt-0.5 text-white/50">
                Mock matches auto-advance every 4 seconds (upcoming → live → finished → on-chain resolved).
                Toggle Demo Mode off to connect to the live TxLINE API.
              </p>
            </div>
          </div>
        ) : error ? (
          <div className="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/8 p-4 text-sm">
            <span className="mt-0.5 text-lg">⚠️</span>
            <div>
              <p className="font-semibold text-white">Connection error</p>
              <p className="mt-0.5 text-white/50">{error}</p>
            </div>
          </div>
        ) : null}

        {/* ── Stats row ── */}
        <div className="grid grid-cols-4 gap-3">
          <StatCard label="Total" value={matches.length} />
          <StatCard label="Live Now" value={liveNow.length} accent />
          <StatCard label="Upcoming" value={upcoming.length} />
          <StatCard label="Finished" value={finished.length} />
        </div>

        {/* ── Live matches ── */}
        {liveNow.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-white/40">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#14F195]" />
              Live Now ({liveNow.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {liveNow.map((m) => (
                <MatchCard key={m.id} match={m} />
              ))}
            </div>
          </section>
        )}

        {/* ── Upcoming matches ── */}
        {upcoming.length > 0 && (
          <section>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/40">
              Upcoming ({upcoming.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {upcoming.map((m) => (
                <MatchCard key={m.id} match={m} />
              ))}
            </div>
          </section>
        )}

        {/* ── Finished matches ── */}
        {finished.length > 0 && (
          <section>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/40">
              Finished ({finished.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {finished.map((m) => (
                <MatchCard key={m.id} match={m} />
              ))}
            </div>
          </section>
        )}

        {/* ── Loading / empty states ── */}
        {!useDemo && loading && (
          <div className="flex items-center justify-center py-16">
            <div className="flex flex-col items-center gap-3">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#9945FF] border-t-transparent" />
              <span className="text-sm text-white/30">Fetching matches…</span>
            </div>
          </div>
        )}

        {!useDemo && !loading && matches.length === 0 && !error && (
          <div className="flex flex-col items-center gap-3 py-16">
            <span className="text-4xl">⚽</span>
            <p className="text-sm text-white/30">No matches found.</p>
            <p className="text-xs text-white/20">
              Make sure NEXT_PUBLIC_TXLINE_GUEST_JWT is set in .env.local
            </p>
          </div>
        )}

        {/* ── Footer info ── */}
        <footer className="border-t border-white/5 pt-6 text-center text-[11px] text-white/20">
          TxLINE · Solana Devnet ·{' '}
          <code className="font-mono text-[10px] text-white/15">
            6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J
          </code>
        </footer>
      </main>
    </div>
  );
}
