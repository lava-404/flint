FROM node:22-slim
RUN apt-get update && apt-get install -y openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @flint/api --workspace @flint/worker --workspace @flint/shared --include-workspace-root
COPY . .
RUN npm run db:generate
USER node
