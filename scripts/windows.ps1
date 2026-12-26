# Local SQLite setup and verification. Run from an ordinary Windows account.
param([ValidateSet('Setup','Check','Start','Toolbar')][string]$Mode='Check')
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT') { throw 'This launcher requires Windows.' }
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $python=Join-Path (Get-Location) '.venv\Scripts\python.exe'
    function Invoke-MeshPython {
        & $python @args
        if ($LASTEXITCODE -ne 0) { throw 'ImmuneMesh command failed. Review the preceding message.' }
    }
    if ($Mode -eq 'Setup') {
        if (!(Test-Path -LiteralPath $python)) {
            if (Test-Path -LiteralPath '.venv') { throw 'Existing .venv is incomplete. Use a fresh source folder.' }
            if (Get-Command py -ErrorAction SilentlyContinue) { & py -3.12 -m venv .venv }
            else { & python -m venv .venv }
            if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.12 with venv and retry.' }
        }
        Invoke-MeshPython -m pip install -r requirements-mesh.txt
    }
    if (!(Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Run this launcher with -Mode Setup first.' }
    $nodeVersion = & node -p 'process.versions.node'
    if ($LASTEXITCODE -ne 0 -or [version]$nodeVersion -lt [version]'22.4.0') { throw 'Use Node.js 22.4 or later.' }
    if ($Mode -eq 'Toolbar') {
        Invoke-MeshPython scripts/build-connected.py
        Invoke-MeshPython -m mesh.acceptance
        return
    }
    if ($env:IMMUNEMESH_POSTGRES_DSN) { throw 'This launcher supports SQLite. Follow the PostgreSQL guide for that backend.' }
    $sid=[System.Security.Principal.SecurityIdentifier]
    $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted=@($user,'S-1-5-18','S-1-5-32-544')
    function Test-MeshPrivatePath([string]$Path) {
        $item=Get-Item -LiteralPath $Path -Force
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw 'Use ordinary local files and folders.' }
        $acl=Get-Acl -LiteralPath $Path
        if ($trusted -notcontains $acl.GetOwner($sid).Value) { throw 'Unexpected owner on a private path.' }
        $rules=$acl.GetAccessRules($true,$true,$sid)
        if (!$rules.Count) { throw 'No verifiable permissions on a private path.' }
        foreach ($rule in $rules) {
            if ($rule.AccessControlType -eq 'Allow' -and $trusted -notcontains $rule.IdentityReference.Value) {
                throw 'Broad access detected. Review permissions for the registry, key and parent folders. No permissions were changed.'
            }
        }
    }
    $homeDir=Join-Path $HOME '.immunemesh'
    $db=if ($env:IMMUNEMESH_DB) { $env:IMMUNEMESH_DB } else { Join-Path $homeDir 'registry.sqlite3' }
    $key=if ($env:IMMUNEMESH_MFA_KEY_FILE) { $env:IMMUNEMESH_MFA_KEY_FILE } else { Join-Path $homeDir 'mfa.key' }
    foreach ($name in @($db,$key,"$db-wal","$db-shm","$db-journal")) {
        if ($name -notmatch '^[A-Za-z]:[\\/]') { throw 'Use absolute local paths for SQLite and the MFA key.' }
        $parent=Split-Path -Parent $name
        while (!(Test-Path -LiteralPath $parent)) {
            $parent=Split-Path -Parent $parent
            if (!$parent) { throw 'Missing private folder.' }
        }
        Test-MeshPrivatePath $parent
        if (Test-Path -LiteralPath $name) { Test-MeshPrivatePath $name }
    }
    Write-Output 'Windows owner and access rule checks passed.'
    Invoke-MeshPython -m mesh.preflight
    if ($Mode -eq 'Start') { Invoke-MeshPython -m mesh.dashboard_cli }
    else { Invoke-MeshPython -m mesh.drill }
} finally { Pop-Location }
