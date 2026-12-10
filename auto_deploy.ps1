param(
    [switch]$Watch,
    [int]$DebounceSeconds = 10,
    [string]$Message = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Join-Path $RepoRoot "backend"

function Write-Info([string]$Text) {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $Text" -ForegroundColor Cyan
}

function Write-Ok([string]$Text) {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $Text" -ForegroundColor Green
}

function Write-Warn([string]$Text) {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $Text" -ForegroundColor Yellow
}

function Write-Err([string]$Text) {
    Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $Text" -ForegroundColor Red
}

function Invoke-SyncDeploy([string]$CommitMsg) {
    Push-Location $RepoRoot
    try {
        # Only watch/stage web application source files (never .env, node_modules, or reports)
        $pathsToTrack = @(
            "backend/src",
            "backend/public",
            "backend/tests",
            "backend/package.json",
            "backend/package-lock.json",
            "backend/.env.example",
            "render.yaml",
            "auto_deploy.ps1"
        ) | Where-Object { Test-Path (Join-Path $RepoRoot $_) }

        $status = git status --porcelain -- $pathsToTrack
        if (-not $status) {
            Write-Info "Khong co thay doi code moi can dong bo."
            return
        }

        Write-Info "Phat hien thay doi code. Dang chay kiem thu bao mat (npm test)..."
        Push-Location $BackendDir
        try {
            npm test
            if ($LASTEXITCODE -ne 0) {
                Write-Err "npm test THAT BAI! Huy tu dong push de tranh lam loi web online."
                return
            }
        } finally {
            Pop-Location
        }

        Write-Ok "Test PASS 100%! Dang commit & push len GitHub (Render se tu dong deploy)..."
        git add -- $pathsToTrack
        $staged = git diff --cached --name-only
        if (-not $staged) {
            Write-Info "Khong co file nao thay doi sau git add."
            return
        }

        $finalMsg = if ($CommitMsg) { $CommitMsg } else { "chore: auto-sync code $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" }
        git -c user.name="Bui Trung Dung" -c user.email="dungbt.23810310099@epu.edu.vn" commit -m $finalMsg
        if ($LASTEXITCODE -ne 0) {
            Write-Err "Git commit that bai."
            return
        }

        git push origin main
        if ($LASTEXITCODE -ne 0) {
            Write-Err "Git push that bai. Kiem tra ket noi mang hoac quyen GitHub."
            return
        }

        Write-Ok "Da push len GitHub thanh cong! Render dang tu dong cap nhat https://cicaicom.online"
    } finally {
        Pop-Location
    }
}

if (-not $Watch) {
    Invoke-SyncDeploy -CommitMsg $Message
    exit 0
}

Write-Ok "Bat che do TU DONG CAP NHAT (Auto-Watch -> Test -> Push -> Render Auto-Deploy)"
Write-Info "Dang theo doi: backend/src, backend/public, backend/tests, backend/package.json, render.yaml"
Write-Info "Moi khi ban luu file, sau ${DebounceSeconds}s se tu dong test & push. Nhan Ctrl+C de dung."

# Sync pending changes once at startup
Invoke-SyncDeploy -CommitMsg $Message

$state = [hashtable]::Synchronized(@{
    LastChange = $null
    HasPending = $false
})

$watchers = @()
$backendWatcher = New-Object System.IO.FileSystemWatcher
$backendWatcher.Path = $BackendDir
$backendWatcher.IncludeSubdirectories = $true
$backendWatcher.EnableRaisingEvents = $true
$backendWatcher.NotifyFilter = [System.IO.NotifyFilters]::LastWrite -bor [System.IO.NotifyFilters]::FileName -bor [System.IO.NotifyFilters]::Size
$watchers += $backendWatcher

$rootWatcher = New-Object System.IO.FileSystemWatcher
$rootWatcher.Path = $RepoRoot
$rootWatcher.Filter = "render.yaml"
$rootWatcher.IncludeSubdirectories = $false
$rootWatcher.EnableRaisingEvents = $true
$rootWatcher.NotifyFilter = [System.IO.NotifyFilters]::LastWrite -bor [System.IO.NotifyFilters]::Size
$watchers += $rootWatcher

$action = {
    $name = $Event.SourceEventArgs.Name
    if ($name -and $name -notmatch '(^|\\)(node_modules|\.git|uploads)(\\|$)|(^|\\)\.env($|\.)') {
        $Event.MessageData.LastChange = Get-Date
        $Event.MessageData.HasPending = $true
        Write-Host "[$(Get-Date -Format 'HH:mm:ss')] Phat hien luu file: $name (cho tu dong dong bo...)" -ForegroundColor DarkGray
    }
}

$subs = @()
foreach ($w in $watchers) {
    $subs += Register-ObjectEvent -InputObject $w -EventName Changed -Action $action -MessageData $state
    $subs += Register-ObjectEvent -InputObject $w -EventName Created -Action $action -MessageData $state
    $subs += Register-ObjectEvent -InputObject $w -EventName Deleted -Action $action -MessageData $state
    $subs += Register-ObjectEvent -InputObject $w -EventName Renamed -Action $action -MessageData $state
}

try {
    while ($true) {
        Start-Sleep -Seconds 1
        if ($state.HasPending -and $state.LastChange) {
            $elapsed = ((Get-Date) - $state.LastChange).TotalSeconds
            if ($elapsed -ge $DebounceSeconds) {
                $state.HasPending = $false
                Invoke-SyncDeploy -CommitMsg ""
            }
        }
    }
} finally {
    foreach ($s in $subs) { Unregister-Event -SubscriptionId $s.Id -ErrorAction SilentlyContinue }
    foreach ($w in $watchers) { $w.Dispose() }
    Write-Warn "Da dung che do tu dong cap nhat."
}
