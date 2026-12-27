interface AskAnswerProps {
  question: string | null;
  answer: string | null;
  error: string | null;
  loading: boolean;
}

export function AskAnswer({ question, answer, error, loading }: AskAnswerProps) {
  if (loading) {
    return (
      <div
        role="status"
        className="rounded-lg border border-slate-700 bg-slate-950/60 px-4 py-3 text-sm text-slate-300"
      >
        Checking recorded match stats...
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
      >
        {error}
      </div>
    );
  }

  if (!answer) {
    return (
      <p className="rounded-lg border border-slate-800 bg-slate-950/50 px-4 py-3 text-sm text-slate-400">
        Ask a question or pick one of the examples above. Answers are computed strictly from stored
        match records.
      </p>
    );
  }

  return (
    <div
      role="status"
      className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm"
    >
      {question && <p className="text-xs text-emerald-300/80">Q: {question}</p>}
      <p className="mt-1 font-medium text-emerald-100">{answer}</p>
    </div>
  );
}
