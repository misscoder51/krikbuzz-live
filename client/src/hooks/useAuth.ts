import { useCallback, useEffect, useState } from 'react';
import { loginRequest, signupRequest } from '../services/authApi';
import type { AuthSession, LoginPayload, SignupPayload } from '../types/auth';

const STORAGE_KEY = 'krikbuzz_live_auth';

function readStoredSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed?.token === 'string' &&
      parsed.token.length > 0 &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      typeof parsed.user.email === 'string' &&
      typeof parsed.user.name === 'string' &&
      (parsed.user.role === 'FAN' || parsed.user.role === 'ADMIN')
    ) {
      return parsed as AuthSession;
    }

    return null;
  } catch {
    return null;
  }
}

export function useAuth() {
  const [session, setSession] = useState<AuthSession | null>(() => readStoredSession());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (session) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage write errors (e.g., restricted browser privacy modes).
    }
  }, [session]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const signup = useCallback(async (payload: SignupPayload): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const nextSession = await signupRequest(payload);
      setSession(nextSession);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account');
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (payload: LoginPayload): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const nextSession = await loginRequest(payload);
      setSession(nextSession);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(() => {
    setSession(null);
    setError(null);
  }, []);

  return {
    session,
    user: session?.user ?? null,
    isAuthenticated: session !== null,
    loading,
    error,
    clearError,
    signup,
    login,
    logout
  };
}
