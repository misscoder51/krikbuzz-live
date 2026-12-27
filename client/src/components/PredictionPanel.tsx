import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../services/authApi';
import {
  fetchUserPredictions,
  submitPredictionRequest
} from '../services/predictionApi';
import type { AuthUser } from '../types/auth';
import type {
  OpenPredictionTarget,
  PredictionBucket,
  PredictionRecord
} from '../types/predictions';
import { PredictionBucketSelector } from './PredictionBucketSelector';
import { PredictionStatus, type PredictionStatusState } from './PredictionStatus';

interface PredictionPanelProps {
  matchId: string;
  user: AuthUser | null;
  token: string | null;
  refreshSignal?: number;
  onPredictionSubmitted?: () => void;
  onAuthExpired?: () => void;
}

export function PredictionPanel({
  matchId,
  user,
  token,
  refreshSignal = 0,
  onPredictionSubmitted,
  onAuthExpired
}: PredictionPanelProps) {
  const [openTarget, setOpenTarget] = useState<OpenPredictionTarget | null>(null);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFan = user?.role === 'FAN' && Boolean(token);

  const loadSnapshot = useCallback(async () => {
    if (!token || !user) {
      setOpenTarget(null);
      setPredictions([]);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const snapshot = await fetchUserPredictions(matchId, token);
      setOpenTarget(snapshot.openTarget);
      setPredictions(snapshot.predictions);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired?.();
        setError('Your session has expired. Please sign in again.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load prediction state');
      }
    } finally {
      setLoading(false);
    }
  }, [matchId, onAuthExpired, token, user]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, refreshSignal]);

  const existingForTarget =
    openTarget?.isOpen && openTarget.innings !== null && openTarget.over !== null
      ? predictions.find(
          (p) => p.innings === openTarget.innings && p.over === openTarget.over
        ) ?? null
      : null;

  const lastScored =
    [...predictions]
      .reverse()
      .find((p) => p.status === 'SCORED') ?? null;

  let statusState: PredictionStatusState = 'LOCKED';
  let statusPrediction: PredictionRecord | null = null;
  let statusMessage: string | null = null;

  if (!user || !token) {
    statusState = 'LOCKED';
    statusMessage = 'Sign in with a FAN account to submit over predictions.';
  } else if (!isFan) {
    statusState = 'LOCKED';
    statusMessage = 'Prediction submissions are restricted to FAN accounts.';
  } else if (existingForTarget) {
    statusState = existingForTarget.status === 'SCORED' ? 'SCORED' : 'SUBMITTED';
    statusPrediction = existingForTarget;
  } else if (openTarget?.isOpen) {
    statusState = 'OPEN';
  } else {
    statusState = 'LOCKED';
    statusMessage =
      openTarget?.reason === 'MATCH_COMPLETED'
        ? 'Cycle complete. Next cycle opens shortly.'
        : 'Current over has already started and is locked. Next unstarted over opens shortly.';
  }

  const canSubmit =
    isFan &&
    Boolean(openTarget?.isOpen) &&
    !existingForTarget &&
    selectedBucket !== null &&
    !submitting &&
    !loading;

  const handleSubmit = async () => {
    if (!token || !openTarget?.isOpen || !openTarget.innings || !openTarget.over || !selectedBucket) {
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await submitPredictionRequest(matchId, token, {
        innings: openTarget.innings,
        over: openTarget.over,
        bucket: selectedBucket
      });
      setPredictions((prev) => [...prev, created]);
      setSelectedBucket(null);
      onPredictionSubmitted?.();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired?.();
        setError('Your session has expired. Please sign in again.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to submit prediction');
        // Refresh authoritative target state in case the over just locked.
        await loadSnapshot();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="prediction-panel-heading"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="prediction-panel-heading" className="text-lg font-semibold text-white">
            Over Prediction
          </h2>
          <p className="text-xs text-slate-400">
            Match: <span className="font-mono text-slate-200">{matchId}</span>
            {openTarget?.isOpen && openTarget.innings !== null && openTarget.over !== null && (
              <>
                {' · '}Target:{' '}
                <span className="font-medium text-emerald-300">
                  Innings {openTarget.innings}, Over {openTarget.over}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {openTarget && (
            <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 tabular-nums">
              Cycle {openTarget.cycleId}
            </span>
          )}
          <span
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              statusState === 'OPEN'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : statusState === 'SUBMITTED'
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                  : statusState === 'SCORED'
                    ? 'border-teal-500/40 bg-teal-500/10 text-teal-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {statusState === 'OPEN'
              ? 'Open'
              : statusState === 'SUBMITTED'
                ? 'Locked in'
                : statusState === 'SCORED'
                  ? 'Scored'
                  : 'Locked'}
          </span>
        </div>
      </div>

      <div className="mt-4 flex-1 space-y-4">
        <PredictionStatus
          status={statusState}
          prediction={statusPrediction}
          message={statusMessage}
        />

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
          >
            <span>{error}</span>
            {user && token && (
              <button
                type="button"
                onClick={() => void loadSnapshot()}
                className="text-xs font-semibold underline hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <PredictionBucketSelector
          value={existingForTarget?.bucket ?? selectedBucket}
          disabled={!isFan || !openTarget?.isOpen || Boolean(existingForTarget) || submitting}
          onChange={setSelectedBucket}
        />

        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!canSubmit}
          className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting
            ? 'Submitting...'
            : existingForTarget
              ? 'Prediction Submitted'
              : 'Submit Prediction'}
        </button>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
          <span>Scoring: Exact = 10 pts · Adjacent = 3 pts · Else 0 pts</span>
          <span>1 prediction / fan / over</span>
        </div>

        {lastScored && lastScored.id !== existingForTarget?.id && (
          <p className="text-xs text-slate-400 tabular-nums">
            Latest scored: Innings {lastScored.innings}, Over {lastScored.over} —{' '}
            <span className="font-medium text-emerald-300">+{lastScored.points} pts</span> (
            {lastScored.actualRuns ?? 0} runs)
          </p>
        )}
      </div>
    </section>
  );
}
