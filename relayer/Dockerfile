# File: relayer/Dockerfile
FROM node:18-alpine

WORKDIR /app

COPY package*.json ./

RUN npm ci --omit=dev

COPY relayer ./relayer
COPY deployments ./deployments

ENV NODE_ENV=production

CMD ["node", "relayer/index.js"]
