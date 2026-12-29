# The local gate for Windows (PowerShell), the platform this repository is
# developed on.
#
# Mirrors the backend, backend-postgres, web and bot jobs in .github/workflows/ci.yml.
# The step list lives in scripts/check.py, which scripts/check.sh also calls,
# so the two shells cannot drift from CI or from each other.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

$prefix = @()
if (Get-Command python -ErrorAction SilentlyContinue) {
  $python = "python"
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
  $python = "py"
  $prefix = @("-3")
} else {
  Write-Error "python was not found on PATH - Python 3.14 is a requirement (see README)"
  exit 1
}

& $python @prefix scripts/check.py @args
exit $LASTEXITCODE
