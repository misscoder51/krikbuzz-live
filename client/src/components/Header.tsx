import type { ConnectionState } from '../services/matchWebSocket';
import type { AuthUser } from '../types/auth';

interface HeaderProps {
  user: AuthUser | null;
  connectionState?: ConnectionState;
  onLogout: () => void;
}

const NAV_LINKS = [
  { href: '#scoreboard', label: 'Scoreboard' },
  { href: '#commentary', label: 'Commentary' },
  { href: '#predictions', label: 'Predictions' },
  { href: '#chat', label: 'Fan Chat' }
] as const;

export function Header({ user, connectionState = 'CONNECTING', onLogout }: HeaderProps) {
  const statusLabel =
    connectionState === 'CONNECTED'
      ? 'Live'
      : connectionState === 'RECONNECTING'
        ? 'Reconnecting'
        : connectionState === 'CONNECTING'
          ? 'Connecting'
          : 'Offline';

  const statusClasses =
    connectionState === 'CONNECTED'
      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
      : connectionState === 'RECONNECTING' || connectionState === 'CONNECTING'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-300';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <a
          href="#scoreboard"
          className="flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-teal-500 text-sm font-extrabold text-slate-950 shadow-md shadow-emerald-500/20">
            KB
          </div>
          <div>
            <p className="text-base font-bold leading-tight text-white">Krikbuzz Live</p>
            <p className="hidden text-[11px] text-slate-400 sm:block">
              Real-time cricket match centre
            </p>
          </div>
        </a>

        <nav aria-label="Match centre navigation" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 lg:px-3"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <span
            aria-live="polite"
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:inline-flex ${statusClasses}`}
          >
            {connectionState === 'CONNECTED' && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            )}
            {statusLabel}
          </span>

          {user ? (
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="hidden text-right sm:block">
                <p className="max-w-[130px] truncate text-xs font-medium text-white lg:max-w-[160px] lg:text-sm">
                  {user.name}
                </p>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-400 lg:text-[11px]">
                  {user.role}
                </p>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-sm"
              >
                Log out
              </button>
            </div>
          ) : (
            <a
              href="#account"
              className="whitespace-nowrap rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 sm:text-sm"
            >
              Sign in
            </a>
          )}
        </div>
      </div>

      {/* Compact mobile nav strip */}
      <nav
        aria-label="Mobile match centre navigation"
        className="flex items-center justify-between gap-1 border-t border-slate-800/80 px-3 py-1.5 md:hidden"
      >
        {NAV_LINKS.map((link) => (
          <a
            key={link.href}
            href={link.href}
            className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {link.label}
          </a>
        ))}
      </nav>
    </header>
  );
}
