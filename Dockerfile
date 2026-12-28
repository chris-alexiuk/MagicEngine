# The game server with the web app it serves: one container, one port, one volume.
#
#   docker build -t magicengine .
#   docker run -p 8787:8787 -v magic-games:/data magicengine
#
# The card database is made while building, from Scryfall's daily file (CARDS=skip to bring one along instead: mount it, and
# set CARDS to its path).
FROM rust:1-bookworm AS server
WORKDIR /src
COPY apps/server/Cargo.toml apps/server/Cargo.lock ./
COPY apps/server/src ./src
RUN cargo build --release --locked

# The rules engine: for the games' processes, and for the browser.
FROM rust:1-bookworm AS engine
WORKDIR /src
RUN rustup target add wasm32-unknown-unknown
COPY crates ./crates
COPY packages/engine/scripts ./packages/engine/scripts
RUN sh packages/engine/scripts/core.sh node && sh packages/engine/scripts/core.sh wasm

FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
COPY --from=engine /src/packages/engine/core ./packages/engine/core
RUN pnpm install --frozen-lockfile
ARG CARDS=build
RUN if [ "$CARDS" = build ]; then pnpm cards:build; fi
RUN pnpm --filter @mtg/server build:games && pnpm --filter @mtg/web build

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data WEB_DIR=/app/web CARDS=/app/web/cards.json.gz
WORKDIR /app
COPY --from=server /src/target/release/server ./
COPY --from=build /src/apps/server/dist/games.mjs /src/packages/engine/core/magicengine.node ./
COPY --from=build /src/apps/web/dist ./web
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["./server"]
