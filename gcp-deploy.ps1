# GCP Deployment Script for AI Coding Playground (PowerShell / Windows version)

param(
    [string]$ProjectId = "plucky-current-402412",
    [string]$Zone      = "us-central1-a",
    [string]$VmName    = "playground-vm",
    [string]$MachineType = "e2-medium",
    [string]$OpenAiApiKey = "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"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Helper print functions
function Write-Info    { param($m) Write-Host "[INFO] $m" -ForegroundColor Cyan }
function Write-Success { param($m) Write-Host "[ OK] $m"  -ForegroundColor Green }
function Write-Warn    { param($m) Write-Host "[WARN] $m" -ForegroundColor Yellow }
function Write-Err     { param($m) Write-Host "[ERR]  $m" -ForegroundColor Red; exit 1 }

# Validate gcloud CLI
if (-not (Get-Command "gcloud" -ErrorAction SilentlyContinue)) {
    Write-Err "Google Cloud CLI (gcloud) not found. Please restart your terminal or ensure it is in your PATH."
}

# Set active project
Write-Info "Setting GCP active project to: $ProjectId"
gcloud config set project $ProjectId

# Check if VM already exists
Write-Info "Checking for existing VM: $VmName..."
$VmExists = gcloud compute instances list --filter="name=$VmName" --format="value(name)"
if (-not $VmExists) {
    Write-Info "Creating Google Cloud VM: $VmName ($MachineType, Ubuntu 22.04 LTS)..."
    gcloud compute instances create $VmName `
        --zone=$Zone `
        --machine-type=$MachineType `
        --image-family=ubuntu-2204-lts `
        --image-project=ubuntu-os-cloud `
        --tags=http-server,playground-ports `
        --metadata=enable-oslogin=TRUE
    Write-Success "VM created."
} else {
    Write-Success "VM already exists — skipping creation."
}

# Configure firewall rules
Write-Info "Checking firewall rules..."
$FwExists = gcloud compute firewall-rules list --filter="name=allow-playground-ports" --format="value(name)"
if (-not $FwExists) {
    Write-Info "Creating firewall rule to open ports 80, 3000, 4000..."
    gcloud compute firewall-rules create allow-playground-ports `
        --allow tcp:80,tcp:3000,tcp:4000 `
        --target-tags=playground-ports `
        --description="Allow incoming traffic for AI Coding Playground"
    Write-Success "Firewall rule created."
} else {
    Write-Success "Firewall rule already exists."
}

# Get Public IP
Write-Info "Retrieving VM Public IP address..."
$VmIp = gcloud compute instances describe $VmName --zone=$Zone --format="get(networkInterfaces[0].accessConfigs[0].natIP)"
if (-not $VmIp) { Write-Err "Could not retrieve VM Public IP." }
Write-Success "VM IP: $VmIp"

# Copy local files to the VM
Write-Info "Copying application files directly to the VM..."
$LocalPath = (Get-Location).Path

# Create remote app directory
gcloud compute ssh $VmName --zone=$Zone --command="mkdir -p ~/app"

# Use gcloud compute scp to copy files (skipping build/dependency folders)
$excludeList = @("node_modules", ".next", ".git", "*.log", "gcp-setup-template.sh")
$items = Get-ChildItem -Path $LocalPath
foreach ($item in $items) {
    if ($excludeList -contains $item.Name -or $item.Name -like "*.log") {
        continue
    }
    Write-Info "Copying $($item.Name)..."
    $remoteDest = $VmName + ":~/app/"
    gcloud compute scp --recurse $item.FullName $remoteDest --zone=$Zone
}
Write-Success "Files successfully copied."

# Configure Remote Setup
Write-Info "Configuring remote VM (installing Docker, Nginx, setting up environment)..."

# Read template setup script and replace placeholders
$TemplatePath = "$LocalPath/gcp-setup-template.sh"
if (-not (Test-Path $TemplatePath)) {
    Write-Err "gcp-setup-template.sh not found!"
}
$setupContent = Get-Content -Raw -Path $TemplatePath
$setupContent = $setupContent.Replace("__OPENAI_API_KEY__", $OpenAiApiKey).Replace("__VM_IP__", $VmIp)

# Write setup script to file and send it
$setupContent | Out-File -FilePath "$LocalPath/gcp-setup.sh" -Encoding utf8
$remoteSetupDest = $VmName + ":~/gcp-setup.sh"
gcloud compute scp "$LocalPath/gcp-setup.sh" $remoteSetupDest --zone=$Zone
Remove-Item "$LocalPath/gcp-setup.sh"

# Run setup script on VM
Write-Info "Executing remote installation (this might take 2-3 minutes)..."
gcloud compute ssh $VmName --zone=$Zone --command="bash ~/gcp-setup.sh"

Write-Host ""
Write-Host "======================================================" -ForegroundColor Cyan
Write-Success "GCP Deployment Complete!"
Write-Host ("  App URL:  http://" + $VmIp) -ForegroundColor Green
Write-Host ("  SSH:      gcloud compute ssh " + $VmName + " --zone=" + $Zone) -ForegroundColor Green
Write-Host "======================================================" -ForegroundColor Cyan
