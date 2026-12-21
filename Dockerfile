FROM node:22-slim
RUN apt-get update && apt-get install -y openssl
WORKDIR /app
COPY package.json ./
RUN npm install
COPY . .
RUN npx prisma generate
USER node
