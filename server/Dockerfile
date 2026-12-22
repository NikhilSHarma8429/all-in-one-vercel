# Build from the repository root: docker build -f server/Dockerfile .
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --ignore-scripts -w @aio/server -w @aio/shared && npm cache clean --force
COPY shared/src shared/src
COPY server/src server/src
USER node
WORKDIR /app/server
# Started directly, not through npm, so it receives the stop signal.
CMD ["node", "src/index.ts"]
