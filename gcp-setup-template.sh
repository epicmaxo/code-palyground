#!/bin/bash
set -euo pipefail

APP_DIR="$HOME/app"
OPENAI_API_KEY="__OPENAI_API_KEY__"
VM_IP="__VM_IP__"

echo "[VM] Installing Docker..."
if ! command -v docker &>/dev/null; then
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sudo sh /tmp/get-docker.sh
    sudo usermod -aG docker $USER
    sudo systemctl enable docker && sudo systemctl start docker
fi

echo "[VM] Installing Docker Compose..."
if ! docker compose version &>/dev/null; then
    sudo apt-get update && sudo apt-get install -y docker-compose-v2
fi

echo "[VM] Installing Nginx..."
if ! command -v nginx &>/dev/null; then
    sudo apt-get update && sudo apt-get install -y nginx
fi

# Configure Nginx Reverse Proxy
echo "[VM] Configuring Nginx..."
sudo tee /etc/nginx/sites-available/playground > /dev/null << 'NGINXEOF'
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 60s;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 120s;
    }

    location /terminal {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
NGINXEOF

sudo ln -sf /etc/nginx/sites-available/playground /etc/nginx/sites-enabled/playground
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# Write environment configuration
echo "[VM] Setting up environment variables..."
mkdir -p "$APP_DIR/backend/workspaces"
chmod 777 "$APP_DIR/backend/workspaces"

cat > "$APP_DIR/.env" << ENVEOF
OPENAI_API_KEY=$OPENAI_API_KEY
BACKEND_URL=http://$VM_IP:4000
HOST_WORKSPACES_DIR=$APP_DIR/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENVEOF

cp "$APP_DIR/.env" "$APP_DIR/backend/.env"

# Run App Stack
cd $APP_DIR
echo "[VM] Building and starting Docker containers..."
export BACKEND_URL="http://$VM_IP:4000"
sudo docker compose build --no-cache
sudo docker compose up -d --force-recreate

# Pre-pull runtime environments in background
echo "[VM] Pre-pulling container runtimes in background..."
nohup bash -c '
    for img in python:3.11-slim node:20-slim gcc:12 eclipse-temurin:21-jdk-alpine golang:1.22-alpine php:8.2-cli-alpine ruby:3.2-slim rust:1.76-slim; do
        sudo docker pull $img || true
    done
    echo "Runtime pre-pull complete."
' > /tmp/prepull.log 2>&1 &

echo "[VM] Deployment successful!"
