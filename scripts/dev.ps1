[CmdletBinding()]
param(
    [switch]$Test,
    [switch]$Build,
    [switch]$Run,
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot

try {
    if (-not ($Test -or $Build -or $Run)) {
        $Test = $true
    }

    if ($Test) {
        dotnet test PrCompanion.sln -c $Configuration --nologo
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        node --test tests\ui-status.test.cjs
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    if ($Build -or $Run) {
        dotnet build src\PrCompanion\PrCompanion.csproj -c Debug --nologo
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    if ($Run) {
        $exe = Get-ChildItem -Path src\PrCompanion\bin\Debug -Recurse -Filter PrCompanion.exe |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1 -ExpandProperty FullName
        if (-not $exe) {
            throw 'Could not find built Debug PrCompanion.exe.'
        }
        Start-Process -FilePath $exe
        Write-Host "Started PR Companion (Dev): $exe (hotkey: Ctrl+Alt+D)"
    }
}
finally {
    Pop-Location
}
