import type { ApiErrorResponse } from '../types/auth';
import type { ChatHistoryResponse, PostChatResponse } from '../types/chat';
import { ApiError } from './authApi';

async function parseChatError(response: Response): Promise<ApiError> {
  try {
    const data = (await response.json()) as ApiErrorResponse;
    const message =
      data?.error?.details?.[0]?.message ||
      data?.error?.message ||
      `Request failed with status ${response.status}`;
    return new ApiError(response.status, message);
  } catch {
    return new ApiError(response.status, `Request failed with status ${response.status}`);
  }
}

export async function fetchChatHistory(
  matchId: string,
  limit = 50,
  before?: string | null
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) {
    params.set('before', before);
  }
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`
  );
  if (!response.ok) {
    throw await parseChatError(response);
  }
  return (await response.json()) as ChatHistoryResponse;
}

export async function postChatMessageRequest(
  matchId: string,
  token: string,
  text: string
): Promise<PostChatResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ text })
  });
  if (!response.ok) {
    throw await parseChatError(response);
  }
  return (await response.json()) as PostChatResponse;
}
