# Flint

Self-hostable visual workflow automation.

## Structure
```
apps/api          Express API, auth, webhooks, scheduling, Socket.io
apps/worker       BullMQ worker and node execution
apps/web          Next.js dashboard and React Flow editor
packages/shared   Prisma schema, database, queue, encryption, workflow definition
tests             unit and integration tests
```
The web app proxies `/api` to the API and opens Socket.io to it directly. The API queues jobs in Redis, the worker runs them and publishes events back through Redis. Postgres (or Supabase) is accessed through Prisma.

## Setup
Needs Node 22.9+ and Docker.
```
cp .env.example .env
```
Fill in `JWT_SECRET` and `ENCRYPTION_KEY` (`openssl rand -hex 32` each) and `POSTGRES_PASSWORD` (`openssl rand -hex 16`), and put the same password in `DATABASE_URL`.

Everything in Docker: `docker compose up --build`, then open http://localhost:3000.

Local development:
```
npm ci
docker compose up -d postgres redis
npm run db:generate
npm run db:push
npm run dev:api      # separate terminals
npm run dev:worker
npm run dev:web
```
Checks: `npm run typecheck`, `npm run build`.

## Environment variables
| Name | Used by | Notes |
|---|---|---|
| `JWT_SECRET` | api, worker | required |
| `ENCRYPTION_KEY` | api, worker | required, 64 hex characters; changing it makes saved credentials unreadable |
| `POSTGRES_PASSWORD` | compose | required, including with an external database |
| `DATABASE_URL` | local api, worker | Postgres or Supabase (direct or session connection) |
| `DOCKER_DATABASE_URL` | compose | replaces the bundled Postgres, e.g. with Supabase |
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
1. On the server, create `.env` and set `WEB_ORIGIN` to the frontend's HTTPS URL.
2. Set the `NEXT_PUBLIC_SOCKET_URL` build argument of `apps/web/Dockerfile` (via `build.args` in Compose) to the API's public HTTPS URL.
3. `docker compose up -d --build`. The api container applies the schema.
4. Put ports 3000 and 4000 behind a TLS reverse proxy; they are bound to localhost.

## Known limits
- HTTP requests can repeat after a crash; receivers should honour `Idempotency-Key`.
- Auth rate limiting is per client IP as the API sees it, so behind a proxy users share one limit.
- Restrict the worker's outbound network access in production.
