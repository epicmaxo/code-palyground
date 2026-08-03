<#
.SYNOPSIS
    Azure deployment for AI Coding Playground (Windows / PowerShell version)

.DESCRIPTION
    Provisions an Azure VM, deploys the application, sets up Docker + Nginx,
    and pre-pulls all language Docker images.

.PARAMETER ResourceGroup
    Azure resource group name (default: AICodingPlaygroundRG)

.PARAMETER Location
    Azure region (default: eastus)

.PARAMETER VmName
    VM name (default: PlaygroundVM)

.PARAMETER GeminiApiKey
    Google Gemini API key (or set env var GEMINI_API_KEY)

.PARAMETER OpenAiApiKey
    OpenAI API key (or set env var OPENAI_API_KEY)

.EXAMPLE
    $env:GEMINI_API_KEY = "your-key"
    .\azure-deploy.ps1

.EXAMPLE
    .\azure-deploy.ps1 -ResourceGroup MyRG -Location westeurope -GeminiApiKey "your-key"
#>

param(
    [string]$ResourceGroup = "",
    [string]$Location      = "",
    [string]$VmName        = "",
    [string]$AdminUser     = "azureuser",
    [string]$VmSize        = "Standard_D2s_v3",
    [int]   $OsDiskSizeGb  = 64,
    [string]$GeminiApiKey  = "",
    [string]$OpenAiApiKey  = ""
)

if (-not $ResourceGroup) { if ($env:RESOURCE_GROUP) { $ResourceGroup = $env:RESOURCE_GROUP } else { $ResourceGroup = "AICodingPlaygroundRG" } }
if (-not $Location)      { if ($env:LOCATION)      { $Location      = $env:LOCATION }      else { $Location      = "eastus" } }
if (-not $VmName)        { if ($env:VM_NAME)        { $VmName        = $env:VM_NAME }        else { $VmName        = "PlaygroundVM" } }
if (-not $GeminiApiKey)  { if ($env:GEMINI_API_KEY)  { $GeminiApiKey  = $env:GEMINI_API_KEY } }
if (-not $OpenAiApiKey)  { if ($env:OPENAI_API_KEY)  { $OpenAiApiKey  = $env:OPENAI_API_KEY } }

# Set-StrictMode -Version Latest
$ErrorActionPreference = "Continue"

# ─── Colors ──────────────────────────────────────────────────────────────────
function Write-Info    { param($m) Write-Host "[INFO] $m" -ForegroundColor Cyan }
function Write-Success { param($m) Write-Host "[ OK] $m"  -ForegroundColor Green }
function Write-Warn    { param($m) Write-Host "[WARN] $m" -ForegroundColor Yellow }
function Write-Err     { param($m) Write-Host "[ERR]  $m" -ForegroundColor Red; exit 1 }

# ─── Validation ───────────────────────────────────────────────────────────────
if (-not (Get-Command "az" -ErrorAction SilentlyContinue)) {
    Write-Err "Azure CLI not found. Install from: https://aka.ms/installazurecli"
}
if (-not (Get-Command "ssh" -ErrorAction SilentlyContinue)) {
    Write-Err "SSH not found. Enable OpenSSH in Windows Features or install Git for Windows."
}

try { az account show 2>&1 | Out-Null } catch { Write-Err "Not logged in to Azure. Run: az login" }

if (-not $GeminiApiKey -and -not $OpenAiApiKey) {
    Write-Warn "No API keys set. AI features will use mock responses."
}

Write-Info "Deploying to: $ResourceGroup / $VmName in $Location"

$AppDir = "/home/$AdminUser/app"

# ─── Step 1: Resource Group ───────────────────────────────────────────────────
Write-Info "Step 1/7: Using existing resource group: $ResourceGroup"
# az group create --name $ResourceGroup --location $Location --output none
Write-Success "Resource group confirmed."

# ─── Step 2: Virtual Machine ──────────────────────────────────────────────────
Write-Info "Step 2/7: Checking for existing VM..."
$VmExists = az vm show --resource-group $ResourceGroup --name $VmName --query id -o tsv 2>$null

if (-not $VmExists) {
    Write-Info "Creating VM $VmName ($VmSize, Ubuntu 22.04, ${OsDiskSizeGb}GB disk)..."
    az vm create --resource-group $ResourceGroup --name $VmName --image Ubuntu2204 --admin-username $AdminUser --generate-ssh-keys --size $VmSize --os-disk-size-gb $OsDiskSizeGb --public-ip-sku Standard --output none
    Write-Success "VM created."
} else {
    Write-Success "VM already exists - skipping creation."
}

# ─── Step 3: Network Security Group ──────────────────────────────────────────
Write-Info "Step 3/7: Opening firewall ports..."
$ExistingNsg = az network nsg list --resource-group $ResourceGroup --query "[0].name" -o tsv 2>$null
$NsgName = "${VmName}NSG"
if ($ExistingNsg) { $NsgName = $ExistingNsg }
$ports = @(
    @{ port="80";   prio="1001"; name="AllowHTTP"   },
    @{ port="443";  prio="1002"; name="AllowHTTPS"  },
    @{ port="4000"; prio="1003"; name="AllowBackend"}
)
foreach ($p in $ports) {
    az network nsg rule create --resource-group $ResourceGroup --nsg-name $NsgName --name $p.name --protocol tcp --priority $p.prio --destination-port-range $p.port --access Allow --output none 2>$null
}
Write-Success "Ports 80, 443, 4000 open."

# ─── Step 4: Get VM IP ────────────────────────────────────────────────────────
Write-Info "Step 4/7: Getting VM IP address..."
$VmIp = az vm show -d --resource-group $ResourceGroup --name $VmName --query publicIps -o tsv
if (-not $VmIp) { Write-Err "Could not get VM IP." }
Write-Success "VM IP: $VmIp"

# ─── Step 5: Wait for SSH ─────────────────────────────────────────────────────
Write-Info "Step 5/7: Waiting for SSH..."
$SshOpts = @("-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=5", "-o", "BatchMode=yes")
$maxRetries = 24
for ($i = 0; $i -lt $maxRetries; $i++) {
    $result = ssh @SshOpts "${AdminUser}@${VmIp}" "exit" 2>&1
    if ($LASTEXITCODE -eq 0) { break }
    Write-Host -NoNewline "."
    Start-Sleep -Seconds 5
}
Write-Host ""
Write-Success "SSH ready."

# ─── Step 6: Copy Files ───────────────────────────────────────────────────────
Write-Info "Step 6/7: Copying application files..."
$LocalPath = (Get-Location).Path

# Create remote directory
ssh @SshOpts "${AdminUser}@${VmIp}" "mkdir -p $AppDir"

$tarAvail = Get-Command "tar" -ErrorAction SilentlyContinue
$rsyncAvail = Get-Command "rsync" -ErrorAction SilentlyContinue

if ($rsyncAvail) {
    rsync -az --progress `
        --exclude="node_modules" `
        --exclude=".next" `
        --exclude=".git" `
        --exclude="*.log" `
        -e "ssh $($SshOpts -join ' ')" `
        "$LocalPath/" `
        "${AdminUser}@${VmIp}:$AppDir/"
} elseif ($tarAvail) {
    Write-Info "Packaging and streaming code via tar..."
    tar --exclude="node_modules" --exclude=".next" --exclude=".git" --exclude="*.log" -czf - -C "$LocalPath" . | ssh @SshOpts "${AdminUser}@${VmIp}" "tar -xzf - -C $AppDir"
} else {
    Write-Warn "rsync and tar not found, using SCP."
    $items = Get-ChildItem -Path $LocalPath -Exclude @("node_modules", ".next", ".git", "*.log")
    foreach ($item in $items) {
        scp @SshOpts -r $item.FullName "${AdminUser}@${VmIp}:$AppDir/"
    }
}
Write-Success "Files copied."

# ─── Step 7: Remote Setup ─────────────────────────────────────────────────────
Write-Info "Step 7/7: Running VM setup script..."

# Build the remote setup script as a here-string and pipe it via SSH
$setupScript = @"
#!/bin/bash
set -euo pipefail

ADMIN_USER="$AdminUser"
APP_DIR="$AppDir"
GEMINI_API_KEY="$GeminiApiKey"
OPENAI_API_KEY="$OpenAiApiKey"
VM_IP="$VmIp"

echo "[VM] Starting setup..."

# Install Docker CE
if ! command -v docker &>/dev/null; then
    echo "[VM] Installing Docker..."
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sh /tmp/get-docker.sh > /tmp/docker-install.log 2>&1
    usermod -aG docker "`$ADMIN_USER"
    systemctl enable docker && systemctl start docker
    echo "[VM] Docker installed."
else
    echo "[VM] Docker already installed."
fi

# Install Docker Compose plugin
if ! docker compose version &>/dev/null 2>&1; then
    echo "[VM] Installing Docker Compose..."
    DDIR=`$HOME/.docker/cli-plugins
    mkdir -p `$DDIR
    curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64" \
        -o "`$DDIR/docker-compose"
    chmod +x "`$DDIR/docker-compose"
fi

# Install Nginx
if ! command -v nginx &>/dev/null; then
    apt-get update -qq && apt-get install -y -qq nginx
fi

# Configure Nginx
cat > /etc/nginx/sites-available/playground << 'NGINXEOF'
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host `$host;
        proxy_set_header X-Real-IP `$remote_addr;
        proxy_read_timeout 60s;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host `$host;
        proxy_set_header X-Real-IP `$remote_addr;
        proxy_read_timeout 120s;
    }

    location /terminal {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade `$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host `$host;
        proxy_read_timeout 3600s;
    }
}
NGINXEOF

ln -sf /etc/nginx/sites-available/playground /etc/nginx/sites-enabled/playground
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# Write env file
cat > "`$APP_DIR/.env" << ENVEOF
GEMINI_API_KEY=`${GEMINI_API_KEY}
OPENAI_API_KEY=`${OPENAI_API_KEY}
BACKEND_URL=http://`${VM_IP}:4000
HOST_WORKSPACES_DIR=`${APP_DIR}/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENVEOF
cp "`$APP_DIR/.env" "`$APP_DIR/backend/.env"

# Workspaces directory
mkdir -p "`$APP_DIR/backend/workspaces"
chmod 777 "`$APP_DIR/backend/workspaces"

cd "`$APP_DIR"
set -a; [ -f .env ] && source .env; set +a

# Pull/build images
docker compose pull --ignore-pull-failures 2>/dev/null || true
docker compose build --no-cache
docker compose up -d --force-recreate

# Pre-pull language images in background
nohup bash -c '
    for img in python:3.11-slim node:20-slim gcc:12 eclipse-temurin:21-jdk-alpine golang:1.22-alpine php:8.2-cli-alpine ruby:3.2-slim rust:1.76-slim mcr.microsoft.com/dotnet/sdk:8.0-alpine; do
        docker pull `$img 2>&1 || true
    done
    echo "Pre-pull complete."
' > /tmp/prepull.log 2>&1 &

echo "[VM] Setup complete! App at: http://`${VM_IP}"
"@

$setupScript | ssh @SshOpts "${AdminUser}@${VmIp}" "sudo bash -s"

# ─── Done ─────────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "══════════════════════════════════════════════════════" -ForegroundColor Cyan
Write-Success "Deployment complete!"
Write-Host ""
Write-Host "  App URL:  http://$VmIp"          -ForegroundColor Green
Write-Host "  API URL:  http://$VmIp/api/"     -ForegroundColor Green
Write-Host "  SSH:      ssh ${AdminUser}@${VmIp}" -ForegroundColor Green
Write-Host ""
Write-Host "  Monitor logs:"
Write-Host "    ssh ${AdminUser}@${VmIp} 'cd $AppDir && docker compose logs -f'"
Write-Host "══════════════════════════════════════════════════════" -ForegroundColor Cyan
