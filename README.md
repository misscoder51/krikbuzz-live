# Krikbuzz Live

A real-time cricket match centre with AI, built for **AccioJob India AI Open Round 2 (Full Stack Developer, Build track)**.

Krikbuzz Live combines a deterministic, continuously running PostgreSQL-backed cricket match simulator with native WebSocket broadcasting and race-free reconnect replay, server-enforced fan authentication, atomic over predictions and live leaderboard, moderated fan chat, source-labeled AI ball-by-ball commentary, and a grounded **Ask the Match** Q&A assistant.

### Project Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — Monorepo layout, persist-before-broadcast pipeline, replay algorithm, locking, AI flows, and frontend architecture
- [DECISIONS.md](DECISIONS.md) — Technical decisions, trade-offs, and single-instance scaling boundaries
- [AI_USAGE.md](AI_USAGE.md) — Transparent record of AI assistance used across implementation phases

---

## Technology Stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS
- **Backend:** Node.js, Express, TypeScript, native `ws`, Zod
- **Database:** PostgreSQL 16, Prisma ORM (`6.19.3`)
- **Authentication:** `bcrypt`, `HS256` JWT, server-enforced `FAN` and `ADMIN` roles loaded from PostgreSQL
- **AI Provider:** Google Gemini (`@google/genai`), default model `gemini-3.5-flash-lite`
- **Testing:** Vitest, Supertest, Testing Library
- **Package Management:** npm workspaces (`client` and `server`)

---

## Implemented Features

- **Live Match Scoreboard:** Server-authoritative scoreboard showing batting/bowling teams, score/wickets, base-6 cricket overs, current run rate (`CRR`), second-innings chase target, runs required, balls remaining, required run rate (`RRR`), active batters and bowler figures, current-over / recent deliveries pills (marking wides and no-balls as non-legal), match status (`LIVE`, `Innings break`, `Innings completed`, `Match completed`, `Paused`), and expandable innings-wise batting/bowling breakdown.
- **Always-Live Deterministic Demo Match:** Match ID `demo` (`Harbor Strikers` vs `Crestwood Blazers`), 2 innings × 5 overs, delivering a ball every `2500 ms`. History is preserved permanently; new cycles increment `cycleId` without deleting balls or resetting PostgreSQL `SERIAL` sequence numbers (`Ball.seq`).
- **Native WebSocket Realtime Hub (`/ws`):** Post-commit broadcast of `ball` events carrying an authoritative `scoreboard` snapshot (computed once per committed delivery), plus separate `leaderboard`, `chat`, and `commentary` events. Cold-start loading uses `?tail=30&beforeSeq=<lastBallSeq>` derived from the scoreboard snapshot's exact `lastBallSeq` watermark; reconnections replay every missed ball via `?since=<lastSeq>` in ascending batches of `500`.
- **Over Predictions & Live Leaderboard:** Fans predict the next unstarted over's runs (`0-5`, `6-10`, `11+`). PostgreSQL `UNIQUE` constraint and `SELECT ... FOR UPDATE` row locking prevent duplicates and races against over start. Scoring awards `10` pts (exact), `3` pts (adjacent), or `0` pts idempotently on over completion.
- **Moderated Realtime Fan Chat:** Authenticated chat limited to **5 messages per 10 seconds per user** (sliding window keyed by `userId`, returning `429` with `Retry-After`). Messages pass through Gemini structured-JSON moderation (`APPROVED` persisted and broadcast); known severe abuse returns `422`. If Gemini is unavailable, chat fails closed (`422` for known severe abuse patterns, `503` otherwise) and never persists or broadcasts unclassified messages.
- **AI Ball-by-Ball Commentary:** Each committed delivery atomically inserts a `PENDING` `Commentary` row inside the simulator transaction. A background worker (`concurrency=1`, stale-lease recovery, bounded retries) uses instant deterministic **`TEMPLATE`** commentary for ordinary deliveries and routes only notable events (wickets, fours, sixes, end-of-over, innings transitions) through the centralized Gemini quota coordinator (`GEMINI` when allowed, immediate `TEMPLATE` fallback on quota exhaustion or `429`), without ever delaying live ball broadcasts.
- **Grounded Ask the Match:** `POST /api/matches/:id/ask` uses Gemini strictly to classify questions into 14 allowlisted intents (`SCORE`, `TOP_SCORER`, `CURRENT_BATTER`, `CURRENT_BOWLER`, `TOP_WICKET_TAKER`, `LAST_OVER`, `RUN_RATE`, `TARGET`, `REQUIRED_RUN_RATE`, `PARTNERSHIP`, `FOURS`, `SIXES`, `WICKETS`, `NONE`). Every number and answer is computed deterministically from PostgreSQL; classifier outages return `503`.
- **Responsive Match Centre UI:** Sticky navigation (`Scoreboard`, `Commentary`, `Predictions`, `Fan Chat`), live WebSocket status badge, authenticated user display, accessible forms/tabs, dark-theme scrollbars, loading/empty/error/retry states, and verified responsive layouts from mobile (`375px`) to wide desktop (`1920px`).

---

## Account Access

No hardcoded demo login credentials are required. Any visitor can create a fan account directly through the **Sign up** form in the **Account** section (`POST /api/auth/signup`):

- Public registration always assigns the **`FAN`** role (any client-supplied role is ignored).
- `FAN` accounts can submit over predictions and participate in moderated fan chat.
- `ADMIN` accounts cannot be created via public signup. An administrator account is bootstrapped only when `ADMIN_EMAIL` and `ADMIN_PASSWORD` are explicitly configured and `npm run prisma:seed` is executed.

---

## Getting Started (Local Development)

### Prerequisites

- **Node.js** `>= 20.0.0` (developed on Node `v24.19.0`)
- **npm** `>= 10.0.0`
- **Docker** (with Docker Compose) and/or **PostgreSQL 16**

### Local Setup

```bash
# 1. Install workspace dependencies
npm install

# 2. Create local environment file from placeholder template
cp .env.example .env
# Edit .env: set DATABASE_URL, a random JWT_SECRET (>=32 chars), and optional GEMINI_API_KEY

# 3. Start local PostgreSQL (bound to 127.0.0.1:5432)
docker compose up -d postgres

# 4. Validate schema and generate Prisma Client
npm run prisma:validate
npm run prisma:generate

# 5. Apply all incremental Prisma migrations
npm run prisma:migrate:deploy

# 6. Optional: idempotently create an ADMIN user (only runs if ADMIN_EMAIL & ADMIN_PASSWORD are set)
npm run prisma:seed
```

### Running Locally

```bash
# Development mode (run in two terminals)
npm run dev:server   # Express API + WebSocket hub + demo simulator on http://localhost:4000
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api and /ws to :4000)

# Production-style single-service run
npm run prisma:generate && npm run build
npm run start        # Serves REST API, /ws, demo simulator, and client/dist on PORT
```

---

## Environment Variables

All environment variables are validated at startup in [server/src/config/env.ts](server/src/config/env.ts). See [.env.example](.env.example) for a placeholder template.

| Variable | Required | Default | Purpose / Format |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` (enables error redaction & rejects placeholder `JWT_SECRET` in `production`) |
| `PORT` | No | `4000` | Listen port for HTTP API, WebSocket server, and static frontend (`1..65535`) |
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string (`postgresql://...` or `postgres://...`) |
| `JWT_SECRET` | **Yes** | — | Secret key for `HS256` JWT signing (minimum `32` characters; must not match `.env.example` placeholder in production) |
| `JWT_EXPIRES_IN` | No | `24h` | JWT lifetime duration (e.g., `24h`, `7d`, `3600`) |
| `BCRYPT_SALT_ROUNDS` | No | `10` | Password hashing cost factor (`4..15`) |
| `CLIENT_ORIGIN` | No | `http://localhost:5173` | Comma-separated CORS allowlist (same-origin requests are always permitted) |
| `ADMIN_EMAIL` | No | — | Optional admin bootstrap email used only by `npm run prisma:seed` |
| `ADMIN_PASSWORD` | No | — | Optional admin bootstrap password used only by `npm run prisma:seed` |
| `ADMIN_NAME` | No | — | Optional admin display name used only by `npm run prisma:seed` |
| `LLM_PROVIDER` | No | `gemini` | LLM provider identifier (`gemini`) |
| `GEMINI_API_KEY` | No* | — | Google Gemini API key (server-side only). *Required for live chat moderation, Gemini commentary, and Ask the Match; when unset, commentary uses `TEMPLATE` fallback while chat and Ask return `503` (chat still blocks known severe abuse with `422`). |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Configured Gemini model identifier |
| `GEMINI_APP_RPM_CAP` | No | `8` | Global application Gemini requests/min safety cap across moderation, Ask, and commentary (`1..1000`) |
| `GEMINI_APP_DAILY_CAP` | No | `300` | Global persistent daily Gemini cap in `America/Los_Angeles` quota days (`1..100000`) |
| `COMMENTARY_GEMINI_RPM_CAP` | No | `2` | Max commentary Gemini requests/min (`0..1000`, never exceeds global cap) |
| `COMMENTARY_GEMINI_DAILY_CAP` | No | `100` | Max commentary Gemini requests/day (`0..100000`, reserves headroom for moderation & Ask) |
| `MODERATION_TIMEOUT_MS` | No | `5000` | Timeout in ms for chat moderation requests (`500..30000`) |
| `COMMENTARY_TIMEOUT_MS` | No | `6000` | Timeout in ms for commentary generation requests (`500..30000`) |
| `COMMENTARY_POLL_INTERVAL_MS` | No | `2500` | Background commentary worker polling interval in ms (`250..30000`) |
| `COMMENTARY_MAX_ATTEMPTS` | No | `2` | Maximum generation attempts before falling back to `TEMPLATE` (`1..5`) |
| `COMMENTARY_STALE_LEASE_MS` | No | `30000` | Stale `PROCESSING` lease recovery threshold in ms (`5000..300000`) |
| `ASK_TIMEOUT_MS` | No | `6000` | Timeout in ms for Ask the Match intent classification (`500..30000`) |

---

## REST API & WebSocket Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check returning `{ "status": "ok" }` |
| `GET` | `/api/metrics/gemini` | `ADMIN` | Non-sensitive Gemini quota/cooldown/commentary observability counters |
| `POST` | `/api/auth/signup` | Public | Register a new `FAN` account (`201`) |
| `POST` | `/api/auth/login` | Public | Authenticate and receive JWT (`200`) |
| `GET` | `/api/matches` | Public | List matches with derived scoreboard and `lastBallSeq` watermark |
| `GET` | `/api/matches/:id/balls` | Public | Full ascending replay via `?since=<seq>`, or bounded recent load via `?tail=<1..200>[&beforeSeq=<seq>]` |
| `POST` | `/api/matches/:id/simulate` | `ADMIN` | Idempotently ensure the demo simulator is running |
| `POST` | `/api/matches/:id/predictions` | `FAN` | Submit prediction for the next unstarted over |
| `GET` | `/api/matches/:id/predictions` | Auth | Active open prediction target and caller's predictions |
| `GET` | `/api/matches/:id/leaderboard` | Public | Active-cycle ranked leaderboard |
| `POST` | `/api/matches/:id/chat` | Auth | Submit moderated fan chat message (`5 / 10s / user`) |
| `GET` | `/api/matches/:id/chat` | Public | Bounded chronological chat history (`limit`, `before`) |
| `GET` | `/api/matches/:id/commentary` | Public | Newest completed commentary in ascending order (`limit`), or incremental via `afterSeq` |
| `POST` | `/api/matches/:id/ask` | Public | Grounded match Q&A (`{ "question": "..." }` → `{ "answer": "..." }`) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Native WebSocket stream emitting `ball` (with optional live `scoreboard` snapshot), `leaderboard`, `chat`, and `commentary` events |

---

## Testing & Verification Commands

```bash
# TypeScript checks across both workspaces
npm run typecheck

# Production build (client Vite bundle + server tsc compilation)
npm run build

# Run all server and client test suites
npm run test

# Run workspace suites individually
npm run test:server
npm run test:client

# Optional: limit client worker count on memory-constrained machines
npm run test --workspace=client -- --maxWorkers=2
```

---

## Deployment (Railway — Single Always-On Service)

The repository has **not** yet been deployed to Railway. When deploying, provision a **Railway PostgreSQL** service and configure `DATABASE_URL` (plus `NODE_ENV=production`, a strong random `JWT_SECRET`, `CLIENT_ORIGIN`, and `GEMINI_API_KEY`) on **one** web service before starting:

- **Build command:** `npm run prisma:generate && npm run build`
- **Pre-deploy / Release command:** `npm run prisma:migrate:deploy`
- **Start command:** `npm run start`
- **Health check path:** `/api/health`
- **Replica count:** `1` (required — the demo simulator, commentary worker, chat rate limiter, and in-memory WebSocket connection registry are process-local to a single Node.js service)

Use `wss://` automatically via HTTPS on the deployed origin. Do not run `prisma migrate reset` or destructive schema commands in production.
