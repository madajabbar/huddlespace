# syntax=docker/dockerfile:1
# HuddleSpace — image satu container: server Rust menyajikan frontend + WebSocket
# + HTTPS lokal. Build: docker compose build   Jalan: docker compose up -d

# ---- 1. Frontend (Vite) ----
FROM node:22-bookworm-slim AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 2. Backend (Rust, release) ----
FROM rust:1-bookworm AS backend
WORKDIR /src
COPY shared/ shared/
COPY backend/Cargo.toml backend/Cargo.lock backend/
# Cache dependensi: build kosong dulu supaya perubahan kode tidak mengunduh ulang crate.
RUN mkdir -p backend/src && echo 'fn main() {}' > backend/src/main.rs && echo '' > backend/src/lib.rs \
    && cargo build --release --locked --manifest-path backend/Cargo.toml \
    && rm -rf backend/src
COPY backend/src backend/src
RUN touch backend/src/main.rs backend/src/lib.rs \
    && cargo build --release --locked --manifest-path backend/Cargo.toml \
    && strip backend/target/release/gather-rust

# ---- 3. Runtime ramping ----
FROM debian:bookworm-slim
RUN useradd --system --uid 10001 --home-dir /app --shell /usr/sbin/nologin gather \
    && mkdir -p /app/data /app/frontend \
    && chown -R gather /app/data
WORKDIR /app
COPY --from=backend /src/backend/target/release/gather-rust /usr/local/bin/gather-rust
COPY --from=frontend /src/frontend/dist /app/frontend/dist
ENV GR_HOST=0.0.0.0 \
    GR_PORT=8788 \
    GR_DATA_DIR=/app/data \
    GR_STATIC_DIR=/app/frontend/dist \
    GR_TLS_AUTO=1 \
    RUST_LOG=info,tower_http=warn
USER gather
EXPOSE 8788
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["gather-rust", "healthcheck"]
CMD ["gather-rust"]
