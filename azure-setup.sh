#!/bin/bash
set -euo pipefail
ADMIN_USER="azureuser"
APP_DIR="/home/azureuser/app"
GEMINI_API_KEY=""
OPENAI_API_KEY=""
VM_IP="4.227.205.6"

echo "[VM] Starting setup..."
if ! command -v docker &>/dev/null; then
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sh /tmp/get-docker.sh > /tmp/docker-install.log 2>&1
    usermod -aG docker "$ADMIN_USER"
    systemctl enable docker && systemctl start docker
fi

if ! docker compose version &>/dev/null 2>&1; then
    DDIR=$HOME/.docker/cli-plugins
    mkdir -p $DDIR
    curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64" -o "$DDIR/docker-compose"
    chmod +x "$DDIR/docker-compose"
fi

if ! command -v nginx &>/dev/null; then
    apt-get update -qq && apt-get install -y -qq nginx
fi

cat > /etc/nginx/sites-available/playground << 'NGINXEOF'
server {
    listen 80;
    server_name _;
    location / { proxy_pass http://127.0.0.1:3000; proxy_http_version 1.1; proxy_set_header Host $host; proxy_set_header X-Real-IP $remote_addr; proxy_read_timeout 60s; }
    location /api/ { proxy_pass http://127.0.0.1:4000; proxy_http_version 1.1; proxy_set_header Host $host; proxy_set_header X-Real-IP $remote_addr; proxy_read_timeout 120s; }
    location /terminal { proxy_pass http://127.0.0.1:4000; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_set_header Host $host; proxy_read_timeout 3600s; }
}
NGINXEOF

ln -sf /etc/nginx/sites-available/playground /etc/nginx/sites-enabled/playground
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

cat > "$APP_DIR/.env" << ENVEOF
GEMINI_API_KEY=${GEMINI_API_KEY}
OPENAI_API_KEY=${OPENAI_API_KEY}
BACKEND_URL=http://${VM_IP}:4000
HOST_WORKSPACES_DIR=${APP_DIR}/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENVEOF
cp "$APP_DIR/.env" "$APP_DIR/backend/.env"
mkdir -p "$APP_DIR/backend/workspaces"
chmod 777 "$APP_DIR/backend/workspaces"
cd "$APP_DIR"
docker compose build --no-cache
docker compose up -d --force-recreate
