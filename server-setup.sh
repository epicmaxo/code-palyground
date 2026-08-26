#!/bin/bash
set -euo pipefail

ADMIN_USER="azureuser"
APP_DIR="/home/azureuser/app"
VM_IP="20.84.90.254"

echo "[VM] Starting server setup on $VM_IP..."

# ── Install Docker CE ────────────────────────────────────────────────────────
if ! command -v docker &>/dev/null; then
    echo "[VM] Installing Docker..."
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sh /tmp/get-docker.sh > /tmp/docker-install.log 2>&1
    usermod -aG docker "$ADMIN_USER"
    systemctl enable docker
    systemctl start docker
    echo "[VM] Docker installed."
else
    echo "[VM] Docker already installed: $(docker --version)"
fi

# ── Install Docker Compose Plugin ────────────────────────────────────────────
if ! docker compose version &>/dev/null 2>&1; then
    echo "[VM] Installing Docker Compose plugin..."
    DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker}
    mkdir -p "$DOCKER_CONFIG/cli-plugins"
    curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64" \
        -o "$DOCKER_CONFIG/cli-plugins/docker-compose"
    chmod +x "$DOCKER_CONFIG/cli-plugins/docker-compose"
    echo "[VM] Docker Compose installed."
else
    echo "[VM] Docker Compose already installed."
fi

# ── Install Nginx ─────────────────────────────────────────────────────────────
if ! command -v nginx &>/dev/null; then
    echo "[VM] Installing Nginx..."
    apt-get update -qq
    apt-get install -y -qq nginx
    echo "[VM] Nginx installed."
fi

# ── Configure Nginx Reverse Proxy ────────────────────────────────────────────
echo "[VM] Configuring Nginx..."
cat > /etc/nginx/sites-available/playground << NGINX_CONF
server {
    listen 80;
    server_name _;

    # Frontend (Next.js)
    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }

    # Backend REST API
    location /api/ {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;
    }

    # WebSocket terminal endpoint
    location /terminal {
        proxy_pass             http://127.0.0.1:4000;
        proxy_http_version     1.1;
        proxy_set_header       Upgrade    \$http_upgrade;
        proxy_set_header       Connection "upgrade";
        proxy_set_header       Host       \$host;
        proxy_read_timeout     3600s;
        proxy_send_timeout     3600s;
    }

    # Gzip
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/javascript;
}
NGINX_CONF

ln -sf /etc/nginx/sites-available/playground /etc/nginx/sites-enabled/playground
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
echo "[VM] Nginx configured."

# ── Write Environment File ────────────────────────────────────────────────────
if [ -z "${OPENAI_API_KEY:-}" ] && [ -z "${GEMINI_API_KEY:-}" ]; then
    echo "[VM] ERROR: Set OPENAI_API_KEY or GEMINI_API_KEY in the VM shell environment before running setup."
    exit 1
fi

echo "[VM] Writing .env file..."
cat > "${APP_DIR}/.env" << ENV_FILE
GEMINI_API_KEY=${GEMINI_API_KEY:-}
OPENAI_API_KEY=${OPENAI_API_KEY:-}
BACKEND_URL=http://${VM_IP}
HOST_WORKSPACES_DIR=${APP_DIR}/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENV_FILE

# Also write to backend/.env for local node access
cp "${APP_DIR}/.env" "${APP_DIR}/backend/.env"

# ── Create Workspaces Directory & DB ───────────────────────────────────────────────
mkdir -p "${APP_DIR}/backend/workspaces"
chmod 777 "${APP_DIR}/backend/workspaces"
touch "${APP_DIR}/backend/data.json"
chmod 666 "${APP_DIR}/backend/data.json"

# ── Start Application ─────────────────────────────────────────────────────────
echo "[VM] Starting Docker Compose stack..."
cd "${APP_DIR}"

# Source .env so BACKEND_URL is exported and picked up by docker-compose build args
set -a; source .env; set +a

# Pull/build images
docker compose pull --ignore-pull-failures 2>/dev/null || true
docker compose build --no-cache

# Start services
docker compose up -d --force-recreate

echo "[VM] Stack started successfully."

# ── Pre-pull Language Images (background) ─────────────────────────────────────
echo "[VM] Starting background language image pre-pull..."
nohup bash -c '
    IMAGES=(
        "python:3.11-slim"
        "node:20-slim"
        "gcc:12"
        "eclipse-temurin:21-jdk-alpine"
        "golang:1.22-alpine"
        "php:8.2-cli-alpine"
        "ruby:3.2-slim"
        "rust:1.76-slim"
        "mcr.microsoft.com/dotnet/sdk:8.0-alpine"
        "dart:stable"
        "elixir:1.16-alpine"
        "julia:1.10-alpine"
    )
    for img in "${IMAGES[@]}"; do
        echo "[PrePull] Pulling $img..."
        docker pull "$img" > /tmp/pull-$(echo $img | tr /:. -).log 2>&1 || \
            echo "[PrePull] Warning: failed to pull $img"
    done
    echo "[PrePull] All done."
' > /tmp/prepull.log 2>&1 &

echo "[VM] Setup complete! App is live at http://${VM_IP}"
