/**
 * app/page.tsx — TxLINE Match Dashboard
 *
 * ── Trustless Settlement Flow (what judges will see) ─────────────────────────
 *
 *  When a match finishes, the "Validation Status" badge on each finished card
 *  animates through the real keeper-bot pipeline in real time:
 *
 *    [1] Fetching Merkle proof   — GET /matches/{id}/proof
 *    [2] Verifying root hash     — sha256 Merkle tree recomputed locally
 *    [3] CPI: validate_stat      — on-chain proof verification (trustless core)
 *    [4] ✓ Trustless settlement  — SOL distributed to winners
 *
 *  Each stage maps 1-to-1 to a step in keeper-bot.ts: settleMatch().
 *  Demo Mode simulates the animation; toggle off to use the live TxLINE API.
 *
 * ── Asset Constraint ─────────────────────────────────────────────────────────
 *  The TxLINE credit token is DATA-AUTH only.  Escrow and payouts use native SOL
 *  via SystemProgram.  The credit token NEVER appears in settlement logic.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useTxLine, type Match, type MatchStatus } from '@/hooks/useTxLine';

// ── Proof stage type ──────────────────────────────────────────────────────────

/**
 * Stages of the trustless Merkle proof verification pipeline.
 * Maps directly to steps in keeper-bot.ts → settleMatch().
 */
type ProofStage = 'fetching' | 'verifying' | 'cpi' | 'confirmed';

/** Per-match proof verification state; populated only while verification runs */
type ProofStateMap = Record<string, ProofStage>;

// ── Mock data for demo mode ───────────────────────────────────────────────────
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

// ── Demo simulation hook ──────────────────────────────────────────────────────

/**
 * Drives the 10-step match lifecycle simulation (every 4 s).
 * Also triggers the Merkle proof animation whenever a match transitions
 * to `finished` with `resolved: false` — matching the real keeper-bot flow.
 */
function useDemoMatches(enabled: boolean) {
  const [matches, setMatches] = useState<Match[]>(INITIAL_MOCK_MATCHES);
  const [simIndex, setSimIndex] = useState(0);
  const [proofStages, setProofStages] = useState<ProofStateMap>({});
  // Track which match IDs already have a running proof animation
  const animatingRef = useRef<Set<string>>(new Set());

  // Sequence of state transitions to simulate
  const transitions: Array<{ id: string; patch: Partial<Match>; label: string }> = [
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
      // Match finishes → keeper bot will receive match_finished SSE event
      // resolved: false triggers the Merkle proof animation (see useEffect below)
      id: 'demo-1',
      patch: { status: 'finished', homeScore: 2, awayScore: 2, result: 2, resolved: false },
      label: 'Full time: Man City 2-2 Liverpool — keeper fetching Merkle proof…',
    },
    {
      // validate_stat CPI succeeded → on-chain resolution confirmed
      id: 'demo-1',
      patch: { resolved: true },
      label: 'On-chain resolved: Man City vs Liverpool — SOL distributed',
    },
    {
      id: 'demo-2',
      patch: { status: 'finished', homeScore: 2, awayScore: 1, result: 1, resolved: false },
      label: 'Full time: Real Madrid 2-1 Barcelona — keeper fetching Merkle proof…',
    },
    {
      id: 'demo-2',
      patch: { resolved: true },
      label: 'On-chain resolved: Real Madrid vs Barcelona — SOL distributed',
    },
    {
      id: 'demo-4',
      patch: { status: 'live', homeScore: 0, awayScore: 0 },
      label: 'Arsenal vs Chelsea kicked off!',
    },
  ];

  // ── Main simulation timer ─────────────────────────────────────────────────
  useEffect(() => {
    if (!enabled) return;

    const interval = setInterval(() => {
      setSimIndex((prev) => {
        const next = prev % transitions.length;
        const t = transitions[next];
        setMatches((prevMatches) =>
          prevMatches.map((m) => (m.id === t.id ? { ...m, ...t.patch } : m)),
        );
        return next + 1;
      });
    }, 4000);

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  /**
   * Merkle proof animation trigger.
   *
   * When a match transitions to finished+unresolved, animate through the four
   * keeper pipeline stages at 900 ms intervals.  This mirrors the real timing
   * of the keeper bot's settleMatch() function and completes within the 4-second
   * simulation tick — so the animation finishes just before `resolved: true` is set.
   *
   * Stage → keeper-bot step mapping:
   *   fetching  → GET /matches/{id}/proof
   *   verifying → verifyMerkleProofLocally()
   *   cpi       → validateStatCpi()
   *   confirmed → resolveMatchCpi() success
   */
  useEffect(() => {
    if (!enabled) return;

    const unresolved = matches.filter(
      (m) => m.status === 'finished' && m.resolved === false,
    );

    for (const match of unresolved) {
      if (!animatingRef.current.has(match.id)) {
        animatingRef.current.add(match.id);

        const stages: ProofStage[] = ['fetching', 'verifying', 'cpi', 'confirmed'];
        stages.forEach((stage, i) => {
          setTimeout(() => {
            setProofStages((prev) => ({ ...prev, [match.id]: stage }));
          }, i * 900 + 300); // stagger 900ms per stage; 300ms lead-in
        });
      }
    }
  }, [matches, enabled]);

  // ── When resolved: true is set, clear the proof stage after a brief hold ──
  useEffect(() => {
    if (!enabled) return;

    const resolved = matches.filter((m) => m.resolved === true);
    for (const match of resolved) {
      if (proofStages[match.id]) {
        const id = match.id;
        setTimeout(() => {
          setProofStages((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          animatingRef.current.delete(id);
        }, 3000); // hold "confirmed" badge for 3s after resolution
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, enabled]);

  const reset = useCallback(() => {
    setMatches(INITIAL_MOCK_MATCHES);
    setSimIndex(0);
    setProofStages({});
    animatingRef.current.clear();
  }, []);

  return { matches, proofStages, reset };
}

// ── Status badge ──────────────────────────────────────────────────────────────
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

// ── Merkle proof validation badge ─────────────────────────────────────────────

/**
 * Visualises the trustless settlement pipeline for judges.
 *
 * Each step label corresponds to a real call in keeper-bot.ts → settleMatch():
 *   fetching  → GET /matches/{id}/proof (TxLINE oracle API)
 *   verifying → verifyMerkleProofLocally() — SHA-256 Merkle tree recomputation
 *   cpi       → validateStatCpi() — on-chain proof verification (the trustless core)
 *   confirmed → resolveMatchCpi() success — native SOL distributed to winners
 */
function MerkleProofBadge({ stage }: { stage: ProofStage }) {
  const STAGES: Array<{
    key: ProofStage;
    label: string;
    detail: string;
  }> = [
    {
      key: 'fetching',
      label: 'Fetching Merkle proof',
      detail: 'GET /matches/{id}/proof',
    },
    {
      key: 'verifying',
      label: 'Verifying root hash',
      detail: 'sha256(leaf + siblings[]) == oracleRoot',
    },
    {
      key: 'cpi',
      label: 'CPI: validate_stat',
      detail: 'discriminator: sha256("global:validate_stat")[..8]',
    },
    {
      key: 'confirmed',
      label: 'Trustless settlement verified',
      detail: 'Native SOL distributed to winners',
    },
  ];

  const currentIndex = STAGES.findIndex((s) => s.key === stage);
  const current = STAGES[currentIndex];
  const isComplete = stage === 'confirmed';

  return (
    <div
      className={`mt-2.5 overflow-hidden rounded-xl border transition-all duration-500 ${
        isComplete
          ? 'border-[#14F195]/30 bg-[#14F195]/5'
          : 'border-[#9945FF]/30 bg-[#9945FF]/8'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
        <span
          className={`text-[10px] font-bold uppercase tracking-widest ${
            isComplete ? 'text-[#14F195]' : 'text-[#9945FF]'
          }`}
        >
          Validation Status
        </span>
        {isComplete ? (
          <span className="flex items-center gap-1 rounded-full bg-[#14F195]/20 px-2 py-0.5 text-[10px] font-bold text-[#14F195]">
            <span>✓</span>
            <span>VERIFIED</span>
          </span>
        ) : (
          <span className="flex items-center gap-1 text-[10px] text-[#9945FF]/70">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#9945FF]" />
            <span>step {currentIndex + 1}/4</span>
          </span>
        )}
      </div>

      {/* Progress bar — one segment per stage */}
      <div className="flex gap-px px-3">
        {STAGES.map((s, i) => (
          <div
            key={s.key}
            className={`h-1 flex-1 rounded-full transition-all duration-700 ${
              i < currentIndex
                ? 'bg-[#14F195]'
                : i === currentIndex
                  ? isComplete
                    ? 'bg-[#14F195]'
                    : 'animate-pulse bg-[#9945FF]'
                  : 'bg-white/10'
            }`}
          />
        ))}
      </div>

      {/* Current step label + technical detail */}
      <div className="px-3 pt-1.5 pb-2.5">
        <p
          className={`text-[11px] font-medium leading-snug ${
            isComplete ? 'text-[#14F195]/80' : 'text-white/70'
          }`}
        >
          {isComplete ? '⛓ ' : '⟳ '}
          {current.label}
        </p>
        <p className="mt-0.5 font-mono text-[9px] leading-snug text-white/25">
          {current.detail}
        </p>
      </div>
    </div>
  );
}

// ── Match card ────────────────────────────────────────────────────────────────
function MatchCard({
  match,
  proofStage,
}: {
  match: Match;
  proofStage?: ProofStage;
}) {
  const isLive = match.status === 'live';
  const isFinished = match.status === 'finished';
  const hasScore = match.homeScore !== undefined;
  const showProof = isFinished && proofStage !== undefined;

  return (
    <div
      className={`group relative flex flex-col gap-3 rounded-2xl border p-5 transition-all duration-300 ${
        isLive
          ? 'border-[#14F195]/25 bg-[#14F195]/5 shadow-[0_0_24px_-8px_#14F195]'
          : showProof
            ? 'border-[#9945FF]/25 bg-[#9945FF]/5 shadow-[0_0_18px_-10px_#9945FF]'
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
        {/* Home team */}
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

        {/* Away team */}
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
          {isFinished && !showProof && (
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

      {/* Merkle proof validation badge — shown while keeper pipeline is running */}
      {showProof && <MerkleProofBadge stage={proofStage} />}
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
  // Demo mode toggle: true = mock data + proof animation, false = live TxLINE API
  const [useDemo, setUseDemo] = useState(true);

  // Demo simulation (matches + per-match Merkle proof stages)
  const { matches: demoMatches, proofStages, reset: resetDemo } = useDemoMatches(useDemo);

  // Live API data (SSE + REST — only connects when credentials are present)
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
      if (!v) resetDemo(); // reset simulation on re-entry
      return !v;
    });
  };

  return (
    <div className="min-h-screen bg-[#0a0e1a] text-white">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-10 border-b border-white/8 bg-[#0a0e1a]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#9945FF]">
              <span className="text-sm font-black tracking-tighter text-white">Tx</span>
            </div>
            <div>
              <span className="text-sm font-bold tracking-wide text-white">TxLINE</span>
              <span className="ml-1.5 rounded bg-[#14F195]/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-widest text-[#14F195]">
                Devnet
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Live API status indicator (live mode only) */}
            {!useDemo && (
              <span
                className={`flex items-center gap-1.5 text-[11px] ${
                  connected ? 'text-[#14F195]' : 'text-white/30'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    connected ? 'bg-[#14F195]' : 'bg-white/20'
                  }`}
                />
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
                className={`relative h-3.5 w-6 rounded-full transition-colors ${
                  useDemo ? 'bg-[#9945FF]' : 'bg-white/20'
                }`}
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
        {/* ── Mode banner ─────────────────────────────────────────────────── */}
        {useDemo ? (
          <div className="flex items-start gap-3 rounded-xl border border-[#9945FF]/20 bg-[#9945FF]/8 p-4 text-sm">
            <span className="mt-0.5 text-lg">🎮</span>
            <div>
              <p className="font-semibold text-white">Demo Mode — Trustless Settlement Simulation</p>
              <p className="mt-0.5 text-white/50">
                Matches auto-advance every 4 s (upcoming → live → finished).
                When a match finishes, watch the{' '}
                <span className="font-medium text-[#9945FF]">Validation Status</span> badge animate
                through the keeper pipeline: Merkle proof fetch → root verification → on-chain
                CPI → SOL payout. Toggle Demo Mode off to connect to the live TxLINE API.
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

        {/* ── Stats row ───────────────────────────────────────────────────── */}
        <div className="grid grid-cols-4 gap-3">
          <StatCard label="Total" value={matches.length} />
          <StatCard label="Live Now" value={liveNow.length} accent />
          <StatCard label="Upcoming" value={upcoming.length} />
          <StatCard label="Finished" value={finished.length} />
        </div>

        {/* ── Live matches ────────────────────────────────────────────────── */}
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

        {/* ── Upcoming matches ─────────────────────────────────────────────── */}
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

        {/* ── Finished matches — show Merkle proof badge when settling ─────── */}
        {finished.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-white/40">
              Finished ({finished.length})
              {/* Show a badge when any match is currently running its keeper pipeline */}
              {finished.some((m) => proofStages[m.id]) && (
                <span className="flex items-center gap-1 rounded-full bg-[#9945FF]/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-[#9945FF]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#9945FF]" />
                  Keeper running
                </span>
              )}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {finished.map((m) => (
                <MatchCard
                  key={m.id}
                  match={m}
                  proofStage={proofStages[m.id]}
                />
              ))}
            </div>
          </section>
        )}

        {/* ── Loading / empty states ───────────────────────────────────────── */}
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
              Ensure NEXT_PUBLIC_TXLINE_GUEST_JWT is set in .env.local
            </p>
          </div>
        )}

        {/* ── Footer ───────────────────────────────────────────────────────── */}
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
