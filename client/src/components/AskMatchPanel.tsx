import { useRef, useState } from 'react';
import { askMatchRequest } from '../services/askApi';
import { EXAMPLE_ASK_QUESTIONS } from '../types/ask';
import { AskAnswer } from './AskAnswer';
import { AskQuestionInput } from './AskQuestionInput';

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [selectedQuestion, setSelectedQuestion] = useState<string | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const handleAsk = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || inFlightRef.current) {
      return;
    }

    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    setLastQuestion(trimmed);
    setSelectedQuestion(trimmed);

    try {
      const response = await askMatchRequest(matchId, trimmed);
      setAnswer(response.answer);
    } catch (err) {
      setAnswer(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Ask the Match is temporarily unavailable. Please try again shortly.'
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    <section
      aria-labelledby="ask-match-heading"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div>
        <h2 id="ask-match-heading" className="text-lg font-semibold text-white">
          Ask the Match
        </h2>
        <p className="text-xs text-slate-400">
          Gemini classifies intent; every statistic is computed deterministically from PostgreSQL.
        </p>
      </div>

      <div className="mt-4 space-y-4">
        <AskQuestionInput
          loading={loading}
          externalQuestion={selectedQuestion}
          onAsk={handleAsk}
        />

        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Suggested questions
          </p>
          <div className="flex flex-wrap gap-1.5" aria-label="Example questions">
            {EXAMPLE_ASK_QUESTIONS.map((example) => (
              <button
                key={example}
                type="button"
                disabled={loading}
                onClick={() => void handleAsk(example)}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-emerald-400/70 hover:bg-emerald-500/10 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {example}
              </button>
            ))}
          </div>
        </div>

        <AskAnswer
          question={lastQuestion}
          answer={answer}
          error={error}
          loading={loading}
        />
      </div>
    </section>
  );
}
