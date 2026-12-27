import { FormEvent, useEffect, useState } from 'react';

interface AskQuestionInputProps {
  loading: boolean;
  externalQuestion?: string | null;
  onAsk: (question: string) => Promise<void>;
}

export function AskQuestionInput({
  loading,
  externalQuestion = null,
  onAsk
}: AskQuestionInputProps) {
  const [question, setQuestion] = useState('');

  useEffect(() => {
    if (externalQuestion !== null) {
      setQuestion(externalQuestion);
    }
  }, [externalQuestion]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || loading) {
      return;
    }
    await onAsk(trimmed);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
      <label htmlFor="ask-match-input" className="sr-only">
        Ask a question about the match
      </label>
      <input
        id="ask-match-input"
        type="text"
        maxLength={300}
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder="Ask about score, top scorer, run rate, wickets..."
        disabled={loading}
        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-50"
      />
      <button
        type="submit"
        disabled={loading || question.trim().length === 0}
        className="shrink-0 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? 'Asking...' : 'Ask'}
      </button>
    </form>
  );
}
