FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build && npm prune --omit=dev
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app ./
RUN mkdir /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8000 APP_DB=/data/runs.sqlite3
USER node
EXPOSE 8000
CMD ["node","server.mjs"]
