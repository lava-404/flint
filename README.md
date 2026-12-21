# Flint

Self-hostable visual workflow automation.

## Architecture
```
web (Next.js, React Flow) ──/api proxy──> api (Express) ──> Postgres (Prisma)
        └──── Socket.io ─────────────────> api <── Redis pub/sub ── worker
                                           api ──> BullMQ (Redis) ──> worker
```
- `src/api.ts`: auth, workflows, credentials, webhooks, cron scheduling, live events.
- `src/worker.ts`: runs the DAG, retries (3 attempts), resumes from successful nodes, holds a per-execution lock.
- `src/engine/`: validation, ordering, templating and node types.
- `web/`: dashboard and editor.

## Setup
Needs Docker and Node 22.
```
printf "JWT_SECRET=%s\nENCRYPTION_KEY=%s\nPOSTGRES_PASSWORD=%s\n" $(openssl rand -hex 32) $(openssl rand -hex 32) $(openssl rand -hex 16) > .env
docker compose up --build
cd web && npm ci && npm run dev
```
Open http://localhost:3000.

## Environment variables
| Name | Used by | Notes |
|---|---|---|
| `JWT_SECRET` | api, worker | required |
| `ENCRYPTION_KEY` | api, worker | required, 64 hex characters; changing it makes saved credentials unreadable |
| `POSTGRES_PASSWORD` | compose | required, including with an external database |
| `DATABASE_URL` | api, worker | defaults to the compose Postgres; set for Supabase (use the direct or session connection) |
| `REDIS_URL` | api, worker | set by compose |
| `WEB_ORIGIN` | api | allowed Socket.io origin, default `http://localhost:3000` |
| `PORT`, `WORKER_LOCK_MS` | api, worker | default 4000 and 30000; not forwarded by compose |
| `API_URL` | web build | proxy target, default `http://localhost:4000` |
| `NEXT_PUBLIC_SOCKET_URL` | web build | public API URL for live updates |

## API
`POST /auth/register|login` `{email,password}`. With `Authorization: Bearer <token>`: `/workflows`, `/workflows/:id/run`,
`/workflows/:id/executions`, `PUT /credentials/:name` `{host,header,value}`. Webhook: `POST /hooks/:id/:secret`.

## Tests
```
docker compose -f docker-compose.test.yml up --build --abort-on-container-exit --exit-code-from tests
docker compose -f docker-compose.test.yml down -v
```
`npm test` also works against disposable Postgres and Redis; it flushes Redis.

## Deployment
1. Put `.env` on the server and set `WEB_ORIGIN` to the frontend's HTTPS URL.
2. `docker compose up -d --build`. The api container applies the schema with `prisma db push`.
3. Build the frontend with its two variables set: `cd web && npm ci && npm run build && npm start`.
4. Put both behind a TLS reverse proxy; the API port is bound to localhost.

## Known limits
- HTTP requests can repeat after a crash; receivers should honour `Idempotency-Key`.
- Auth rate limiting is per client IP as the API sees it, so behind a proxy users share one limit.
- Restrict the worker's outbound network access in production.
