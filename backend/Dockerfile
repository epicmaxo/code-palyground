# ─── Stage 1: Build ───────────────────────────────────────────────────────────
# Separate build stage so native compilation tools don't bloat the runtime image.
# node-pty requires python3, make, and g++ to compile its native C++ addon.
FROM node:20-alpine AS builder

RUN apk add --no-cache \
    python3 \
    python3-dev \
    make \
    g++ \
    gcc \
    libc6-compat \
    linux-headers \
    musl-dev

WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production

# ─── Stage 2: Runtime ─────────────────────────────────────────────────────────
FROM node:20-alpine AS runtime

# Install Docker CLI so the backend can spawn sibling language containers
# via the mounted Docker socket (/var/run/docker.sock)
RUN apk add --no-cache docker-cli su-exec

# Create a non-root user for the application process
RUN addgroup -g 1001 appgroup && \
    adduser  -u 1001 -G appgroup -s /bin/sh -D appuser

# Add appuser to docker group so it can access the Docker socket
# The GID 999 is the typical docker group GID on Linux hosts;
# the entrypoint script (below) adjusts this dynamically if needed.
RUN addgroup -g 999 dockerhost 2>/dev/null || true && \
    adduser  appuser dockerhost 2>/dev/null || true

WORKDIR /app

# Copy compiled node_modules from builder (includes compiled node-pty .node binary)
COPY --from=builder /app/node_modules ./node_modules

# Copy application source
COPY . .

# Ensure workspaces directory exists and is writable
RUN mkdir -p /app/workspaces && chown -R appuser:appgroup /app/workspaces

# ─── Entrypoint ───────────────────────────────────────────────────────────────
# This entrypoint script adjusts the docker group GID to match the host socket's
# GID at runtime, preventing permission errors.
COPY --chown=root:root docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 4000
ENV PORT=4000
ENV NODE_ENV=production

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "index.js"]
