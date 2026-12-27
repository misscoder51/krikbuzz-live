import type { PredictionBucket } from '../types/predictions';

const BUCKET_OPTIONS: ReadonlyArray<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady over' },
  { value: '11+', label: '11+ runs', hint: 'Big over' }
];

interface PredictionBucketSelectorProps {
  value: PredictionBucket | null;
  disabled: boolean;
  onChange: (bucket: PredictionBucket) => void;
}

export function PredictionBucketSelector({
  value,
  disabled,
  onChange
}: PredictionBucketSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Predicted runs in the upcoming over"
      className="grid grid-cols-3 gap-2"
    >
      {BUCKET_OPTIONS.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`rounded-lg border px-3 py-2.5 text-center transition focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 ${
              selected
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
            }`}
          >
            <span className="block text-sm font-semibold">{option.label}</span>
            <span className="mt-0.5 block text-[11px] text-slate-400">{option.hint}</span>
          </button>
        );
      })}
    </div>
  );
}
