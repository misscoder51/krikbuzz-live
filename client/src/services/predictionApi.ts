import type { ApiErrorResponse } from '../types/auth';
import type {
  MatchLeaderboard,
  PredictionRecord,
  PredictionsSnapshot,
  SubmitPredictionPayload
} from '../types/predictions';
import { ApiError } from './authApi';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as ApiErrorResponse;
    return (
      data?.error?.details?.[0]?.message ||
      data?.error?.message ||
      `Request failed with status ${response.status}`
    );
  } catch {
    return `Request failed with status ${response.status}`;
  }
}

export async function fetchUserPredictions(
  matchId: string,
  token: string
): Promise<PredictionsSnapshot> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }

  return (await response.json()) as PredictionsSnapshot;
}

export async function submitPredictionRequest(
  matchId: string,
  token: string,
  payload: SubmitPredictionPayload
): Promise<PredictionRecord> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }

  return (await response.json()) as PredictionRecord;
}

export async function fetchLeaderboard(matchId: string): Promise<MatchLeaderboard> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }

  return (await response.json()) as MatchLeaderboard;
}
