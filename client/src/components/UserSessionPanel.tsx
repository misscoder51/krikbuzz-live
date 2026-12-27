import type { AuthUser } from '../types/auth';

interface UserSessionPanelProps {
  user: AuthUser;
  onLogout: () => void;
}

export function UserSessionPanel({ user, onLogout }: UserSessionPanelProps) {
  return (
    <section
      aria-label="Authenticated session"
      className="w-full rounded-2xl border border-emerald-500/30 bg-slate-900 p-6 shadow-xl"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
            Signed in
          </span>
          <h2 className="mt-3 truncate text-2xl font-semibold text-white">{user.name}</h2>
          <p className="mt-1 break-all text-sm text-slate-400">{user.email}</p>
        </div>
        <span className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-400">
          {user.role}
        </span>
      </div>

      <dl className="mt-5 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
          <dt className="text-slate-400">User ID</dt>
          <dd className="break-all font-mono text-xs text-slate-200">{user.id}</dd>
        </div>
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
          <dt className="text-slate-400">Assigned Role</dt>
          <dd className="font-medium text-slate-100">{user.role}</dd>
        </div>
      </dl>

      <p className="mt-4 text-sm text-slate-300">
        {user.role === 'FAN'
          ? 'Your account is connected to live over predictions, leaderboard rankings, and moderated fan chat.'
          : 'Your admin account is active. Match simulation endpoints remain enforced server-side.'}
      </p>

      <div className="mt-5 flex flex-wrap gap-2">
        <a
          href="#predictions"
          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Make a prediction
        </a>
        <a
          href="#chat"
          className="rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Join fan chat
        </a>
      </div>

      <button
        type="button"
        onClick={onLogout}
        className="mt-5 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        Log out
      </button>
    </section>
  );
}
