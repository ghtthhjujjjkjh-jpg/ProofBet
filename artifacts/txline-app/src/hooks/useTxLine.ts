/**
 * useTxLine.ts
 *
 * React hook for connecting to the TxLINE match API.
 * Includes authenticated fetch helpers and a live SSE subscription.
 *
 * Auth headers are read from environment variables:
 *   NEXT_PUBLIC_TXLINE_GUEST_JWT    — Bearer token
 *   NEXT_PUBLIC_TXLINE_API_TOKEN    — X-Api-Token header value
 */

import { useState, useEffect, useCallback, useRef } from 'react';

// ── Environment ──────────────────────────────────────────────────────────────
const API_URL: string =
  import.meta.env.NEXT_PUBLIC_TXLINE_API_URL as string ??
  'https://txline-dev.txodds.com/api';

const GUEST_JWT: string =
  (import.meta.env.NEXT_PUBLIC_TXLINE_GUEST_JWT as string) ?? '';

const API_TOKEN: string =
  (import.meta.env.NEXT_PUBLIC_TXLINE_API_TOKEN as string) ?? '';

// ── Auth helper ──────────────────────────────────────────────────────────────
function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (GUEST_JWT) {
    headers['Authorization'] = `Bearer ${GUEST_JWT}`;
  }
  if (API_TOKEN) {
    headers['X-Api-Token'] = API_TOKEN;
  }
  return headers;
}

// ── Types ────────────────────────────────────────────────────────────────────
export type MatchStatus = 'upcoming' | 'live' | 'finished';

export interface Match {
  id: string;
  homeTeam: string;
  awayTeam: string;
  status: MatchStatus;
  homeScore?: number;
  awayScore?: number;
  startTime: string;
  league?: string;
  /** 1 = home win, 2 = draw, 3 = away win. Present when status === 'finished'. */
  result?: 1 | 2 | 3;
  /** Resolved on-chain via the TxLINE program */
  resolved?: boolean;
}

export interface UseTxLineReturn {
  matches: Match[];
  liveMatches: Match[];
  upcomingMatches: Match[];
  finishedMatches: Match[];
  loading: boolean;
  error: string | null;
  connected: boolean;
  refresh: () => Promise<void>;
}

// ── Hook ─────────────────────────────────────────────────────────────────────
export function useTxLine(): UseTxLineReturn {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const esRef = useRef<EventSource | null>(null);

  // ── Fetch all matches via REST ─────────────────────────────────────────────
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/matches`, {
        headers: {
          ...getAuthHeaders(),
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }
      const data = (await res.json()) as Match[];
      setMatches(data);
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to fetch matches');
    } finally {
      setLoading(false);
    }
  }, []);

  // ── SSE subscription for live updates ─────────────────────────────────────
  // Only connect when at least a JWT is available; skip in unauthenticated / demo contexts.
  useEffect(() => {
    if (!GUEST_JWT && !API_TOKEN) return; // no credentials — skip SSE

    const sseParams = new URLSearchParams();
    if (GUEST_JWT) sseParams.set('jwt', GUEST_JWT);
    if (API_TOKEN) sseParams.set('token', API_TOKEN);

    const sseUrl = `${API_URL}/matches/stream?${sseParams.toString()}`;
    const es = new EventSource(sseUrl);
    esRef.current = es;

    es.onopen = () => {
      setConnected(true);
      setError(null);
    };

    es.onmessage = (event: MessageEvent<string>) => {
      try {
        const updated = JSON.parse(event.data) as Match;
        setMatches((prev) =>
          prev.some((m) => m.id === updated.id)
            ? prev.map((m) => (m.id === updated.id ? updated : m))
            : [...prev, updated],
        );
      } catch {
        // Ignore malformed events
      }
    };

    // Some TxLINE servers emit typed events
    es.addEventListener('match_update', (e: Event) => {
      const event = e as MessageEvent<string>;
      try {
        const updated = JSON.parse(event.data) as Match;
        setMatches((prev) =>
          prev.map((m) => (m.id === updated.id ? updated : m)),
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('match_finished', (e: Event) => {
      const event = e as MessageEvent<string>;
      try {
        const finished = JSON.parse(event.data) as Match;
        setMatches((prev) =>
          prev.map((m) =>
            m.id === finished.id ? { ...m, ...finished, status: 'finished' } : m,
          ),
        );
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      setConnected(false);
      setError('Live feed disconnected — reconnecting...');
    };

    return () => {
      es.close();
      esRef.current = null;
      setConnected(false);
    };
  }, []);

  // ── Initial fetch — only when credentials are present ─────────────────────
  useEffect(() => {
    if (!GUEST_JWT && !API_TOKEN) {
      setLoading(false); // no credentials, nothing to fetch
      return;
    }
    void refresh();
  }, [refresh]);

  return {
    matches,
    liveMatches: matches.filter((m) => m.status === 'live'),
    upcomingMatches: matches.filter((m) => m.status === 'upcoming'),
    finishedMatches: matches.filter((m) => m.status === 'finished'),
    loading,
    error,
    connected,
    refresh,
  };
}

// ── Standalone API helpers ────────────────────────────────────────────────────

export async function fetchMatch(id: string): Promise<Match> {
  const res = await fetch(`${API_URL}/matches/${id}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<Match>;
}

export async function fetchLiveMatches(): Promise<Match[]> {
  const res = await fetch(`${API_URL}/matches?status=live`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<Match[]>;
}

export async function fetchMatchHistory(limit = 20): Promise<Match[]> {
  const res = await fetch(
    `${API_URL}/matches?status=finished&limit=${limit}`,
    { headers: getAuthHeaders() },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<Match[]>;
}
