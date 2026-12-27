export interface AskMatchResponse {
  answer: string;
}

export const EXAMPLE_ASK_QUESTIONS: readonly string[] = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who is batting right now?',
  'Who is the current bowler?',
  'Who has taken the most wickets?',
  'What happened in the last over?',
  "What's the run rate?",
  "What's the target?",
  "What's the required run rate?",
  "What's the current partnership?",
  'How many fours have been hit?',
  'How many sixes have been hit?'
] as const;
