import { FormEvent, useState } from 'react';
import type { LoginPayload, SignupPayload } from '../types/auth';

type AuthMode = 'login' | 'signup';

interface AuthCardProps {
  loading: boolean;
  error: string | null;
  onClearError: () => void;
  onLogin: (payload: LoginPayload) => Promise<boolean>;
  onSignup: (payload: SignupPayload) => Promise<boolean>;
}

export function AuthCard({ loading, error, onClearError, onLogin, onSignup }: AuthCardProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    onClearError();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (mode === 'signup') {
      const ok = await onSignup({ name, email, password });
      if (ok) {
        setPassword('');
      }
      return;
    }

    const ok = await onLogin({ email, password });
    if (ok) {
      setPassword('');
    }
  };

  return (
    <section
      aria-label="Account access"
      className="w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl sm:p-8"
    >
      <div className="mb-6 grid grid-cols-2 rounded-lg bg-slate-950 p-1" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => switchMode('login')}
          className={`rounded-md px-3 py-2 text-sm font-medium transition ${
            mode === 'login'
              ? 'bg-emerald-500 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signup'}
          onClick={() => switchMode('signup')}
          className={`rounded-md px-3 py-2 text-sm font-medium transition ${
            mode === 'signup'
              ? 'bg-emerald-500 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Sign up
        </button>
      </div>

      <h2 className="text-xl font-semibold text-white">
        {mode === 'login' ? 'Welcome back' : 'Create your fan account'}
      </h2>
      <p className="mt-1 text-sm text-slate-400">
        {mode === 'login'
          ? 'Sign in with your Krikbuzz Live credentials.'
          : 'New public accounts are registered with the FAN role.'}
      </p>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {mode === 'signup' && (
          <div>
            <label htmlFor="auth-name" className="block text-sm font-medium text-slate-300">
              Full name
            </label>
            <input
              id="auth-name"
              name="name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Cricket Fan"
              disabled={loading}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-sm font-medium text-slate-300">
            Email address
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="fan@example.com"
            disabled={loading}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-sm font-medium text-slate-300">
            Password
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'signup' ? 8 : 1}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
            disabled={loading}
            className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="mt-2 flex w-full items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading
            ? mode === 'login'
              ? 'Signing in...'
              : 'Creating account...'
            : mode === 'login'
              ? 'Log in'
              : 'Create account'}
        </button>
      </form>
    </section>
  );
}
