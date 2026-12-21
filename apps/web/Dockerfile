FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @flint/web
COPY apps/web apps/web
ARG API_URL=http://api:4000
ARG NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
RUN npm run build -w @flint/web
USER node
CMD ["npm", "start", "-w", "@flint/web"]
