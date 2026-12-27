import type {
  ApiErrorResponse,
  AuthSession,
  LoginPayload,
  SignupPayload
} from '../types/auth';

export class ApiError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function postAuth<TBody>(path: string, payload: TBody): Promise<AuthSession> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const data = await parseJsonSafe(response);

  if (!response.ok) {
    const errorPayload = data as ApiErrorResponse | null;
    const firstDetail = errorPayload?.error?.details?.[0]?.message;
    const message =
      firstDetail || errorPayload?.error?.message || `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return data as AuthSession;
}

export function signupRequest(payload: SignupPayload): Promise<AuthSession> {
  return postAuth('/api/auth/signup', payload);
}

export function loginRequest(payload: LoginPayload): Promise<AuthSession> {
  return postAuth('/api/auth/login', payload);
}
