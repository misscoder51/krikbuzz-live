import type { AskMatchResponse } from '../types/ask';
import type { ApiErrorResponse } from '../types/auth';
import { ApiError } from './authApi';

export async function askMatchRequest(
  matchId: string,
  question: string
): Promise<AskMatchResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ question })
  });

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const data = (await response.json()) as ApiErrorResponse;
      message =
        data?.error?.details?.[0]?.message ||
        data?.error?.message ||
        message;
    } catch {
      // keep default message
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as AskMatchResponse;
}
