# ?? CodePlay — Azure VM Deployment Guide

> The exact playbook we used to go from local code to a live production app at `http://20.84.90.254`.
> Every command, every variable, every gotcha — written out in exact order.

---

## Architecture Overview

```
Internet
   ¦
   ?
Nginx (port 80)          ? Azure NSG allows inbound TCP 80
   +- / --------------? Next.js  (Docker ? host port 3000)
   +- /api/, /terminal ? Express (Docker ? host port 4000)

Backend container
   +- spawns sibling language containers via /var/run/docker.sock
      (Python, Node, C++, Go, Rust, etc.)
```

---

## Part 1 — Prerequisites (Do Once on Your Windows Machine)

### 1.1 Generate SSH Key Pair

```powershell
ssh-keygen -t rsa -b 4096 -f "$env:USERPROFILE\.ssh\id_rsa" -N ""
```

This creates:
- `C:\Users\<YOU>\.ssh\id_rsa`  — private key (never share)
- `C:\Users\<YOU>\.ssh\id_rsa.pub` — public key (paste into Azure during VM creation)

---

## Part 2 — Provision the Azure VM

### 2.1 Create the VM in Azure Portal

| Setting | Value |
|---|---|
| OS Image | Ubuntu Server 22.04 LTS |
| VM Size | Standard_B2s (2 vCPU, 4 GB RAM) minimum |
| Authentication | SSH public key — paste contents of id_rsa.pub |
| Admin Username | azureuser |
| Public inbound ports | Allow SSH (22) |

After creation, note the Public IP. Ours: `20.84.90.254`

### 2.2 Open Ports in the Network Security Group (NSG)

Go to your VM ? Networking ? Add inbound port rule:

| Port | Protocol | Priority | Name |
|---|---|---|---|
| 80 | TCP | 100 | Allow-HTTP |

> Do NOT open 3000 or 4000 to the internet. Nginx proxies those internally.

---

## Part 3 — First SSH Into the VM

```powershell
ssh -o StrictHostKeyChecking=no -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" azureuser@20.84.90.254
```

---

## Part 4 — Set Up the VM (Run Once)

### 4.1 Install Docker CE

```bash
curl -fsSL https://get.docker.com -o get-docker.sh
sh get-docker.sh
sudo usermod -aG docker azureuser
sudo systemctl enable docker
sudo systemctl start docker
```

?? CRITICAL: After this, log out and reconnect. The docker group won't apply until you do.

```bash
exit
```

```powershell
ssh -o StrictHostKeyChecking=no -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" azureuser@20.84.90.254
```

### 4.2 Install Docker Compose Plugin

```bash
DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker}
mkdir -p "$DOCKER_CONFIG/cli-plugins"
curl -SL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64" \
    -o "$DOCKER_CONFIG/cli-plugins/docker-compose"
chmod +x "$DOCKER_CONFIG/cli-plugins/docker-compose"
docker compose version
```

### 4.3 Install Nginx

```bash
sudo apt-get update -qq
sudo apt-get install -y nginx
```

### 4.4 Configure Nginx as Reverse Proxy

```bash
sudo tee /etc/nginx/sites-available/playground > /dev/null << 'NGINX_CONF'
server {
    listen 80;
    server_name _;

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }

    location /api/ {
        proxy_pass         http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;
    }

    location /terminal {
        proxy_pass             http://127.0.0.1:4000;
        proxy_http_version     1.1;
        proxy_set_header       Upgrade    $http_upgrade;
        proxy_set_header       Connection "upgrade";
        proxy_set_header       Host       $host;
        proxy_read_timeout     3600s;
        proxy_send_timeout     3600s;
    }

    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/javascript;
}
NGINX_CONF

sudo ln -sf /etc/nginx/sites-available/playground /etc/nginx/sites-enabled/playground
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

### 4.5 Create the App Directory

```bash
mkdir -p /home/azureuser/app
mkdir -p /home/azureuser/app/backend/workspaces
chmod 777 /home/azureuser/app/backend/workspaces
```

### 4.6 Write the .env File (One Time Only — Never Overwritten by Deploys)

```bash
cat > /home/azureuser/app/.env << 'ENV_FILE'
GEMINI_API_KEY=your-gemini-key-here
OPENAI_API_KEY=your-openai-key-here
BACKEND_URL=http://20.84.90.254:4000
HOST_WORKSPACES_DIR=/home/azureuser/app/backend/workspaces
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
ENV_FILE

cp /home/azureuser/app/.env /home/azureuser/app/backend/.env
```

Replace `your-gemini-key-here` with your actual key.
The .env file is never included in the deployment package. It lives only on the VM.

---

## Part 5 — Every Code Update (The Repeatable Daily Loop)

### Step 1: Package the code (Windows PowerShell)

```powershell
cd "C:\Users\REV.STEPHEN OKA\.gemini\antigravity\scratch\ai-coding-playground"
powershell -File .\package-deploy.ps1
```

This creates `codeplay-deploy.tar.gz` (~99 KB). It excludes:
- `node_modules/`, `.next/`, `workspaces/` — too large
- `.env*` — secrets stay local
- `*.log`, `tsconfig.tsbuildinfo` — not needed

### Step 2: Upload to the VM

```powershell
Copy-Item "codeplay-deploy.tar.gz" "C:\Users\REV.STEPHEN OKA\codeplay-deploy.tar.gz" -Force

scp -o StrictHostKeyChecking=no `
    -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" `
    "C:\Users\REV.STEPHEN OKA\codeplay-deploy.tar.gz" `
    azureuser@20.84.90.254:/home/azureuser/
```

Why copy to `C:\Users\<YOU>\` first? SCP breaks on paths with spaces on Windows.

### Step 3: Extract + Fix Permissions + Rebuild + Restart

```powershell
ssh -o StrictHostKeyChecking=no `
    -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" `
    azureuser@20.84.90.254 `
    "tar -xzf /home/azureuser/codeplay-deploy.tar.gz -C /home/azureuser/app && sudo find /home/azureuser/app -path /home/azureuser/app/backend/workspaces -prune -o -type d -exec chmod 755 {} + && sudo find /home/azureuser/app -path /home/azureuser/app/backend/workspaces -prune -o -type f -exec chmod 644 {} + && cd /home/azureuser/app && docker compose build --no-cache && docker compose up -d --force-recreate"
```

Breakdown:
1. `tar -xzf ... -C /home/azureuser/app` — Extract archive into app directory
2. `find ... chmod 755 {}` — Fix directory permissions (Docker needs these)
3. `find ... chmod 644 {}` — Fix file permissions
4. `-path .../workspaces -prune` — Skip the workspaces dir so saved code is not touched
5. `docker compose build --no-cache` — Builds fresh Docker images for frontend + backend
6. `docker compose up -d --force-recreate` — Recreates containers with health checks

### Step 4: Verify

```powershell
ssh -o StrictHostKeyChecking=no `
    -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" `
    azureuser@20.84.90.254 `
    "curl -sI http://localhost/api/health"
```

Expected:
```
HTTP/1.1 200 OK
Server: nginx/1.24.0 (Ubuntu)
Content-Type: application/json; charset=utf-8
```

Then open `http://20.84.90.254` in your browser. Hard refresh with Ctrl+F5.

---

## Part 6 — Environment Variables Reference

| Variable | Set In | Value |
|---|---|---|
| `GEMINI_API_KEY` | VM .env only | Your Google Gemini API key |
| `OPENAI_API_KEY` | VM .env only | Your OpenAI key (optional) |
| `BACKEND_URL` | VM .env | `http://20.84.90.254:4000` — your VM public IP. Baked into Next.js at build time. |
| `HOST_WORKSPACES_DIR` | VM .env | `/home/azureuser/app/backend/workspaces` — absolute host path for Docker-in-Docker mounts |
| `EXEC_TIMEOUT_MS` | VM .env | `300000` (5 minutes) |
| `CONTAINER_MEMORY` | VM .env | `512m` |
| `CONTAINER_CPUS` | VM .env | `1.0` |
| `CONTAINER_PIDS` | VM .env | `100` — prevents fork bombs |

?? BACKEND_URL Gotcha: If your VM IP ever changes, update BACKEND_URL in the VM .env
and do a full --no-cache rebuild. It is baked into the Next.js bundle at build time.

---

## Part 7 — Useful Debug Commands (Run on the VM)

```bash
# Check which containers are running
docker ps

# Backend logs
docker logs app-backend-1 --tail=50

# Frontend logs
docker logs app-frontend-1 --tail=50

# Restart containers without rebuilding
cd /home/azureuser/app && docker compose restart

# Check Nginx
sudo nginx -t
sudo systemctl status nginx

# Inspect saved workspaces
sudo ls -la /var/lib/docker/volumes/app_workspaces/_data

# Check .env is set correctly
cat /home/azureuser/app/.env

# Docker sanity check
docker run --rm hello-world
```

---

## Part 8 — Mistakes We Hit And How We Fixed Them

| Mistake | Symptom | Fix |
|---|---|---|
| BACKEND_URL pointed to localhost:4000 | Frontend couldn't reach API in production | Set to http://20.84.90.254:4000 in VM .env |
| HOST_WORKSPACES_DIR was empty | Code ran but had no output; containers couldn't bind workspace | Set to /home/azureuser/app/backend/workspaces |
| Deployed without --no-cache | Old cached layer served stale code | Always use docker compose build --no-cache |
| Permissions wrong on app files | Docker build failed with EACCES errors | Run find ... chmod 755/644 before building |
| Included node_modules in package | 300 MB upload, 10-minute SCP | package-deploy.ps1 excludes them ? 99 KB |
| .env file overwritten by deployment | API keys wiped on every deploy | package-deploy.ps1 excludes .env* files |
| Port 80 not open in NSG | Site unreachable from browser | Add inbound TCP 80 rule in Azure NSG |
| Didn't reconnect after usermod | docker: permission denied on every command | Exit and reconnect SSH after adding docker group |
| Spaces in path broke SCP | SCP upload silently failed | Copy tar.gz to C:\Users\YOU\ first, then SCP |
| docker compose used old version syntax | Warning about version attribute | Normal warning, safe to ignore. Remove version line from docker-compose.yml to silence it. |

---

## TL;DR — The 4 Commands for Every Deploy

```powershell
# 1. Package
powershell -File .\package-deploy.ps1

# 2. Stage the file
Copy-Item "codeplay-deploy.tar.gz" "C:\Users\REV.STEPHEN OKA\codeplay-deploy.tar.gz" -Force

# 3. Upload
scp -o StrictHostKeyChecking=no -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" "C:\Users\REV.STEPHEN OKA\codeplay-deploy.tar.gz" azureuser@20.84.90.254:/home/azureuser/

# 4. Extract + build + deploy
ssh -o StrictHostKeyChecking=no -i "C:\Users\REV.STEPHEN OKA\.ssh\id_rsa" azureuser@20.84.90.254 "tar -xzf /home/azureuser/codeplay-deploy.tar.gz -C /home/azureuser/app && sudo find /home/azureuser/app -path /home/azureuser/app/backend/workspaces -prune -o -type d -exec chmod 755 {} + && sudo find /home/azureuser/app -path /home/azureuser/app/backend/workspaces -prune -o -type f -exec chmod 644 {} + && cd /home/azureuser/app && docker compose build --no-cache && docker compose up -d --force-recreate"
```
