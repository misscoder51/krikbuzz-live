export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface OpenPredictionTarget {
  isOpen: boolean;
  cycleId: number;
  innings: number | null;
  over: number | null;
  reason: 'OPEN' | 'MATCH_COMPLETED' | 'INNINGS_FINAL_OVER_STARTED';
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycleId: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: 'PENDING' | 'SCORED';
  points: number;
  actualRuns: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface PredictionsSnapshot {
  matchId: string;
  cycleId: number;
  openTarget: OpenPredictionTarget;
  predictions: PredictionRecord[];
}

export interface SubmitPredictionPayload {
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface LeaderboardEntryData {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  correctPredictions: number;
  predictionCount: number;
}

export interface MatchLeaderboard {
  matchId: string;
  cycleId: number;
  entries: LeaderboardEntryData[];
}
