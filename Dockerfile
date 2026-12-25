FROM node:24-bookworm-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
COPY design/ /app/design/
RUN npm run build

FROM rust:1-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY migrations ./migrations
COPY --from=web /app/web/src ./web/src
COPY --from=web /app/web/dist ./web/dist
COPY --from=web /app/web/hero.jpg ./web/hero.jpg
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/app/target cargo build --release --locked && cp target/release/nexus /nexus

FROM debian:bookworm-slim
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /nexus /usr/local/bin/nexus
ENV NEXUS_LISTEN=0.0.0.0:8080
ENV NEXUS_STATE_DIR=/var/lib/nexus
RUN install -d -m 700 -o 65532 -g 65532 /var/lib/nexus
EXPOSE 8080
USER 65532:65532
ENTRYPOINT ["nexus"]
