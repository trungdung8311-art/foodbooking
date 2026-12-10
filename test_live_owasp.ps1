param(
    [string]$BaseUrl = "https://cicaicom.online",
    [int]$Item = 0
)

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ScriptPath = Join-Path $RepoRoot "backend\tests\live_owasp.mjs"

$nodeArgs = @($ScriptPath, "--url=$BaseUrl")
if ($Item -gt 0) {
    $nodeArgs += "--item=$Item"
}

& node @nodeArgs
exit $LASTEXITCODE
