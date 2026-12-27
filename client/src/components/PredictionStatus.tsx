import type { PredictionRecord } from '../types/predictions';

export type PredictionStatusState = 'OPEN' | 'LOCKED' | 'SUBMITTED' | 'SCORED';

interface PredictionStatusProps {
  status: PredictionStatusState;
  prediction?: PredictionRecord | null;
  message?: string | null;
}

export function PredictionStatus({ status, prediction, message }: PredictionStatusProps) {
  if (status === 'SCORED' && prediction) {
    return (
      <div
        role="status"
        className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200"
      >
        <p className="font-medium">
          Scored: +{prediction.points} pts ({prediction.bucket} predicted ·{' '}
          {prediction.actualRuns ?? 0} actual runs)
        </p>
      </div>
    );
  }

  if (status === 'SUBMITTED' && prediction) {
    return (
      <div
        role="status"
        className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3.5 py-2.5 text-sm text-sky-200"
      >
        <p className="font-medium">
          Prediction locked in: <span className="font-semibold">{prediction.bucket}</span> for
          Innings {prediction.innings}, Over {prediction.over}.
        </p>
        <p className="mt-0.5 text-xs text-sky-300/80">
          Points will be awarded once the over completes.
        </p>
      </div>
    );
  }

  if (status === 'LOCKED') {
    return (
      <div
        role="status"
        className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-200"
      >
        {message || 'Predictions are currently locked until the next unstarted over opens.'}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="rounded-lg border border-slate-700 bg-slate-950/70 px-3.5 py-2 text-xs text-slate-300"
    >
      {message || 'Pick a run bucket: exact = 10 pts, adjacent = 3 pts, otherwise 0 pts.'}
    </div>
  );
}
