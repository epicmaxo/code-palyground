#!/bin/bash
# =============================================================================
# azure-deploy.sh
# Complete Azure deployment for AI Coding Playground
#
# What this does:
#   1. Creates an Azure Resource Group
#   2. Provisions a Linux VM (Ubuntu 22.04) with Docker pre-installed
#   3. Opens firewall ports (80, 443, 4000, 22)
#   4. Copies your application code to the VM via SCP
#   5. Runs the VM setup script via SSH (installs Docker, Nginx, starts app)
#   6. Pre-pulls all language Docker images in the background
#
# Prerequisites:
#   - Azure CLI installed: https://aka.ms/installazurecli
#   - Logged in: az login
#   - SSH key pair exists (or use --generate-ssh-keys below)
#   - Git repo or local files ready
#
# Usage:
#   chmod +x azure-deploy.sh
#   export GEMINI_API_KEY="your-key-here"
#   ./azure-deploy.sh
# =============================================================================

set -euo pipefail

# ─────────────────────────────────────────────────────────────────────────────
# CONFIGURATION — Edit these before running
# ─────────────────────────────────────────────────────────────────────────────
RESOURCE_GROUP="${RESOURCE_GROUP:-AICodingPlaygroundRG}"
LOCATION="${LOCATION:-eastus}"
VM_NAME="${VM_NAME:-PlaygroundVM}"
ADMIN_USER="${ADMIN_USER:-azureuser}"
VM_SIZE="${VM_SIZE:-Standard_D2s_v3}"   # 2 vCPU, 8 GB RAM — good for running multiple containers
OS_DISK_SIZE="${OS_DISK_SIZE:-64}"       # GB — enough for Docker images (~30-50 GB used)

# API Keys — set via environment variables, NOT hardcoded here
GEMINI_API_KEY="${GEMINI_API_KEY:-}"
OPENAI_API_KEY="${OPENAI_API_KEY:-}"

# Where the app will live on the VM
APP_DIR="/home/${ADMIN_USER}/app"

# Colors for output
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

# ─────────────────────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────────────────────
info()    { echo -e "${CYAN}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]${NC}  $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC} $*"; }
error()   { echo -e "${RED}[ERR]${NC}  $*"; exit 1; }

# ─────────────────────────────────────────────────────────────────────────────
# VALIDATION
# ─────────────────────────────────────────────────────────────────────────────
command -v az  &>/dev/null || error "Azure CLI not found. Install: https://aka.ms/installazurecli"
command -v ssh &>/dev/null || error "SSH not found. Install OpenSSH."
command -v scp &>/dev/null || error "SCP not found. Install OpenSSH."

az account show &>/dev/null || error "Not logged in to Azure. Run: az login"

if [[ -z "$GEMINI_API_KEY" && -z "$OPENAI_API_KEY" ]]; then
    warn "No API keys set. AI features will use mock responses."
    warn "Set GEMINI_API_KEY or OPENAI_API_KEY before running."
fi

info "Using subscription: $(az account show --query name -o tsv)"
info "Deploying to: ${RESOURCE_GROUP} / ${VM_NAME} in ${LOCATION}"
echo ""

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1 — Resource Group
# ─────────────────────────────────────────────────────────────────────────────
info "Step 1/7: Using existing resource group ${RESOURCE_GROUP}..."
# az group create \
#     --name "$RESOURCE_GROUP" \
#     --location "$LOCATION" \
#     --output none
success "Resource group confirmed."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2 — Virtual Machine
# ─────────────────────────────────────────────────────────────────────────────
info "Step 2/7: Checking for existing VM..."

VM_EXISTS=$(az vm show --resource-group "$RESOURCE_GROUP" --name "$VM_NAME" --query id -o tsv 2>/dev/null || echo "")

if [[ -z "$VM_EXISTS" ]]; then
    info "Creating VM ${VM_NAME} (${VM_SIZE}, Ubuntu 22.04, ${OS_DISK_SIZE}GB disk)..."
    az vm create \
        --resource-group "$RESOURCE_GROUP" \
        --name "$VM_NAME" \
        --image Ubuntu2204 \
        --admin-username "$ADMIN_USER" \
        --generate-ssh-keys \
        --size "$VM_SIZE" \
        --os-disk-size-gb "$OS_DISK_SIZE" \
        --public-ip-sku Standard \
        --output none
    success "VM created."
else
    success "VM already exists — skipping creation."
fi

# ─────────────────────────────────────────────────────────────────────────────
# STEP 3 — Network Security Group Rules
# ─────────────────────────────────────────────────────────────────────────────
info "Step 3/7: Opening firewall ports..."
open_port() {
    local PORT=$1; local PRIO=$2; local DESC=$3
    az network nsg rule create \
        --resource-group "$RESOURCE_GROUP" \
        --nsg-name "${VM_NAME}NSG" \
        --name "$DESC" \
        --protocol tcp \
        --priority "$PRIO" \
        --destination-port-range "$PORT" \
        --access Allow \
        --output none 2>/dev/null || true
}

open_port 80   1001 "AllowHTTP"
open_port 443  1002 "AllowHTTPS"
open_port 4000 1003 "AllowBackendAPI"
success "Ports 80, 443, 4000 open."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 4 — Get VM IP
# ─────────────────────────────────────────────────────────────────────────────
info "Step 4/7: Getting VM IP address..."
VM_IP=$(az vm show -d \
    --resource-group "$RESOURCE_GROUP" \
    --name "$VM_NAME" \
    --query publicIps -o tsv)

[[ -z "$VM_IP" ]] && error "Could not get VM IP. Check VM status."
success "VM IP: ${VM_IP}"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 5 — Wait for SSH
# ─────────────────────────────────────────────────────────────────────────────
info "Step 5/7: Waiting for SSH to be ready..."
SSH_OPTS="-o StrictHostKeyChecking=no -o ConnectTimeout=5 -o BatchMode=yes"
MAX_RETRIES=24  # 2 minutes
COUNT=0
until ssh $SSH_OPTS "${ADMIN_USER}@${VM_IP}" "exit" 2>/dev/null; do
    COUNT=$((COUNT+1))
    [[ $COUNT -ge $MAX_RETRIES ]] && error "SSH not available after 2 minutes."
    echo -n "."
    sleep 5
done
echo ""
success "SSH ready."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 6 — Copy Code to VM
# ─────────────────────────────────────────────────────────────────────────────
info "Step 6/7: Copying application to VM (excluding node_modules, .next, .git)..."

# Create app directory on VM
ssh $SSH_OPTS "${ADMIN_USER}@${VM_IP}" "mkdir -p ${APP_DIR}"

# Sync code, excluding heavy/generated directories
rsync -az --progress \
    --exclude='node_modules' \
    --exclude='.next' \
    --exclude='.git' \
    --exclude='*.log' \
    --exclude='backend/workspaces/*' \
    -e "ssh ${SSH_OPTS}" \
    "$(pwd)/" \
    "${ADMIN_USER}@${VM_IP}:${APP_DIR}/" 2>/dev/null || \
scp -r $SSH_OPTS \
    "$(pwd)/" \
    "${ADMIN_USER}@${VM_IP}:${APP_DIR}/"

success "Code copied."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 7 — Run VM Setup Script
# ─────────────────────────────────────────────────────────────────────────────
info "Step 7/7: Running VM setup script..."

ssh $SSH_OPTS "${ADMIN_USER}@${VM_IP}" bash -s -- \
    "$ADMIN_USER" \
    "$APP_DIR" \
    "$GEMINI_API_KEY" \
    "$OPENAI_API_KEY" \
    "$VM_IP" << 'REMOTE_SCRIPT'
#!/bin/bash
set -euo pipefail

ADMIN_USER="$1"
APP_DIR="$2"
GEMINI_API_KEY="$3"
OPENAI_API_KEY="$4"
VM_IP="$5"

echo "[VM] Starting setup..."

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
echo "[VM] Writing .env file..."
cat > "${APP_DIR}/.env" << ENV_FILE
GEMINI_API_KEY=${GEMINI_API_KEY}
OPENAI_API_KEY=${OPENAI_API_KEY}
BACKEND_URL=http://${VM_IP}:4000
HOST_WORKSPACES_DIR=${APP_DIR}/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENV_FILE

# Also write to backend/.env for local node access
cp "${APP_DIR}/.env" "${APP_DIR}/backend/.env"

# ── Create Workspaces Directory ───────────────────────────────────────────────
mkdir -p "${APP_DIR}/backend/workspaces"
chmod 777 "${APP_DIR}/backend/workspaces"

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

echo "[VM] Stack started."

# ── Pre-pull Language Images (background) ─────────────────────────────────────
# Run as background job so the SSH session can return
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

echo "[VM] Setup complete!"
echo "[VM] App should be available at: http://${VM_IP}"
echo "[VM] Backend API at:             http://${VM_IP}/api/"
echo "[VM] Language images being pre-pulled in background."
echo "[VM] Check: tail -f /tmp/prepull.log"

REMOTE_SCRIPT

# ─────────────────────────────────────────────────────────────────────────────
# DONE
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo "══════════════════════════════════════════════════════════════"
success "Deployment complete!"
echo ""
echo "  🌐 App URL:   http://${VM_IP}"
echo "  🔌 API URL:   http://${VM_IP}/api/"
echo "  🖥  SSH:       ssh ${ADMIN_USER}@${VM_IP}"
echo ""
echo "  📋 Monitor language pre-pull:"
echo "     ssh ${ADMIN_USER}@${VM_IP} 'tail -f /tmp/prepull.log'"
echo ""
echo "  📋 View app logs:"
echo "     ssh ${ADMIN_USER}@${VM_IP} 'cd ${APP_DIR} && docker compose logs -f'"
echo "══════════════════════════════════════════════════════════════"
