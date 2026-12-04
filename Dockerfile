# ---- build: install everything and build the web app ----
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY server server
COPY web web
RUN npm run build -w web

# ---- runtime: server source + production deps + built web ----
FROM node:24-slim
ENV NODE_ENV=production PORT=4000 HOST=0.0.0.0
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false --no-audit --no-fund
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
RUN mkdir -p server/.data && chown -R node:node server/.data
USER node
EXPOSE 4000
VOLUME ["/app/server/.data"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/main.ts"]
