# ============================================================
#  SYSTEM INFO DEMO — Just for Show 🔥
#  Demonstrates: PowerShell system commands, formatting, colors
# ============================================================

function Write-Banner {
    param([string]$Text, [string]$Color = "Cyan")
    Write-Host ""
    Write-Host ("=" * 60) -ForegroundColor $Color
    Write-Host "  $Text" -ForegroundColor $Color
    Write-Host ("=" * 60) -ForegroundColor $Color
    Write-Host ""
}

function Write-Section {
    param([string]$Title)
    Write-Host "  ► $Title" -ForegroundColor Yellow
    Write-Host ("  " + ("-" * 40)) -ForegroundColor DarkGray
}

Clear-Host
Write-Banner "💻  SYSTEM DIAGNOSTICS DEMO  💻" -Color Cyan

# ── 1. OS INFO ──────────────────────────────────────────────
Write-Section "Operating System"
$os = Get-CimInstance Win32_OperatingSystem
Write-Host "    OS Name    : " -NoNewline; Write-Host $os.Caption -ForegroundColor Green
Write-Host "    Version    : " -NoNewline; Write-Host $os.Version -ForegroundColor Green
Write-Host "    Build      : " -NoNewline; Write-Host $os.BuildNumber -ForegroundColor Green
Write-Host "    Architecture: " -NoNewline; Write-Host $os.OSArchitecture -ForegroundColor Green
Write-Host ""

# ── 2. CPU INFO ─────────────────────────────────────────────
Write-Section "Processor"
$cpu = Get-CimInstance Win32_Processor
Write-Host "    Name       : " -NoNewline; Write-Host $cpu.Name -ForegroundColor Magenta
Write-Host "    Cores      : " -NoNewline; Write-Host $cpu.NumberOfCores -ForegroundColor Magenta
Write-Host "    Threads    : " -NoNewline; Write-Host $cpu.NumberOfLogicalProcessors -ForegroundColor Magenta
Write-Host "    Max Speed  : " -NoNewline; Write-Host "$($cpu.MaxClockSpeed) MHz" -ForegroundColor Magenta
Write-Host ""

# ── 3. RAM INFO ─────────────────────────────────────────────
Write-Section "Memory (RAM)"
$ram = Get-CimInstance Win32_ComputerSystem
$totalRAM  = [math]::Round($ram.TotalPhysicalMemory / 1GB, 2)
$freeRAM   = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 2)
$usedRAM   = [math]::Round($totalRAM - $freeRAM, 2)
Write-Host "    Total RAM  : " -NoNewline; Write-Host "$totalRAM GB" -ForegroundColor Blue
Write-Host "    Used  RAM  : " -NoNewline; Write-Host "$usedRAM GB" -ForegroundColor Red
Write-Host "    Free  RAM  : " -NoNewline; Write-Host "$freeRAM GB" -ForegroundColor Green
Write-Host ""

# ── 4. DISK INFO ────────────────────────────────────────────
Write-Section "Disk Drives"
$disks = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null }
foreach ($disk in $disks) {
    $total = [math]::Round(($disk.Used + $disk.Free) / 1GB, 2)
    $used  = [math]::Round($disk.Used / 1GB, 2)
    $free  = [math]::Round($disk.Free / 1GB, 2)
    Write-Host "    Drive [$($disk.Name)] : Total=$total GB  Used=$used GB  Free=$free GB" -ForegroundColor White
}
Write-Host ""

# ── 5. NETWORK INFO ─────────────────────────────────────────
Write-Section "Network Adapters (Active)"
$adapters = Get-NetIPAddress | Where-Object { $_.AddressFamily -eq "IPv4" -and $_.IPAddress -ne "127.0.0.1" }
foreach ($adapter in $adapters) {
    Write-Host "    Interface  : " -NoNewline; Write-Host $adapter.InterfaceAlias -ForegroundColor Cyan
    Write-Host "    IP Address : " -NoNewline; Write-Host $adapter.IPAddress -ForegroundColor Green
    Write-Host ""
}

# ── 6. UPTIME ───────────────────────────────────────────────
Write-Section "System Uptime"
$uptime = (Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
Write-Host "    Up for : " -NoNewline
Write-Host ("{0}d {1}h {2}m {3}s" -f $uptime.Days, $uptime.Hours, $uptime.Minutes, $uptime.Seconds) -ForegroundColor Yellow
Write-Host ""

Write-Banner "✅  DEMO COMPLETE — All systems nominal!" -Color Green
