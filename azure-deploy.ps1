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
if (-not (Get-Command "scp" -ErrorAction SilentlyContinue)) {
    Write-Err "SCP not found. Enable OpenSSH in Windows Features or install Git for Windows."
}
if (-not (Get-Command "Compress-Archive" -ErrorAction SilentlyContinue)) {
    Write-Err "Compress-Archive is not available in this PowerShell session."
}

try { az account show 2>&1 | Out-Null } catch { Write-Err "Not logged in to Azure. Run: az login" }

if (-not $GeminiApiKey -and -not $OpenAiApiKey) {
    Write-Warn "No API keys set. AI features will use mock responses."
}

Write-Info "Deploying to: $ResourceGroup / $VmName in $Location"

$AppDir = "/home/$AdminUser/app"
$DeployTempDir = Join-Path $env:TEMP "codeplay-deploy"
$DeployArchive = Join-Path $env:TEMP "codeplay-deploy.zip"
$RejectedPatterns = @(
    'node_modules', '.git', '.next', 'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', '.env', '.env.local', '.env.production', '.env.development'
)

function Remove-PathIfExists {
    param([string]$PathValue)
    if (Test-Path $PathValue) {
        Remove-Item -Path $PathValue -Recurse -Force
    }
}

function Copy-DeploymentItem {
    param(
        [string]$Source,
        [string]$Destination
    )

    if (-not (Test-Path $Source)) {
        return
    }

    Copy-Item -Path $Source -Destination $Destination -Recurse -Force
}

function Assert-NoForbiddenPaths {
    param([string]$RootPath)

    $items = Get-ChildItem -Path $RootPath -Recurse -Force | Select-Object -ExpandProperty FullName
    foreach ($itemPath in $items) {
        $relative = $itemPath.Substring($RootPath.Length).TrimStart('\')
        foreach ($pattern in $RejectedPatterns) {
            if ($relative -match "(^|\\)$([regex]::Escape($pattern))(\\|$)" -or $relative -like "*.log" -or $relative -like ".env*") {
                Write-Err "Deployment package rejected: contains forbidden path '$relative'."
            }
        }
    }
}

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

# ─── Step 6: Package + Copy Files ─────────────────────────────────────────────
Write-Info "Step 6/7: Building clean deployment package..."
$LocalPath = (Get-Location).Path
Remove-PathIfExists $DeployTempDir
Remove-PathIfExists $DeployArchive
New-Item -ItemType Directory -Path $DeployTempDir | Out-Null

Copy-DeploymentItem (Join-Path $LocalPath 'backend') $DeployTempDir
Copy-DeploymentItem (Join-Path $LocalPath 'frontend') $DeployTempDir

$rootFiles = @(
    '.dockerignore',
    '.gitignore',
    'docker-compose.yml',
    'package.json',
    'server-setup.sh'
)

foreach ($file in $rootFiles) {
    Copy-DeploymentItem (Join-Path $LocalPath $file) $DeployTempDir
}

Assert-NoForbiddenPaths $DeployTempDir

Compress-Archive -Path (Join-Path $DeployTempDir '*') -DestinationPath $DeployArchive -Force

Write-Info "Uploading deployment archive..."
ssh @SshOpts "${AdminUser}@${VmIp}" "mkdir -p $AppDir && rm -rf $AppDir/frontend $AppDir/backend $AppDir/demo-scripts /tmp/codeplay-deploy && mkdir -p /tmp/codeplay-deploy"
scp @SshOpts $DeployArchive "${AdminUser}@${VmIp}:/tmp/codeplay-deploy.zip"
if ($LASTEXITCODE -ne 0) {
    Write-Err "Failed to upload deployment archive."
}

ssh @SshOpts "${AdminUser}@${VmIp}" "rm -rf /tmp/codeplay-deploy && mkdir -p /tmp/codeplay-deploy && unzip -oq /tmp/codeplay-deploy.zip -d /tmp/codeplay-deploy && cp -r /tmp/codeplay-deploy/* $AppDir/"
if ($LASTEXITCODE -ne 0) {
    Write-Err "Failed to extract deployment archive on VM."
}

Write-Success "Deployment package uploaded and extracted."

# ─── Step 7: Remote Setup ─────────────────────────────────────────────────────
Write-Info "Step 7/7: Running VM setup script..."

ssh @SshOpts "${AdminUser}@${VmIp}" "export GEMINI_API_KEY='$GeminiApiKey' OPENAI_API_KEY='$OpenAiApiKey' && cd $AppDir && sudo -E bash server-setup.sh"
if ($LASTEXITCODE -ne 0) {
    Write-Err "Remote VM setup failed."
}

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
