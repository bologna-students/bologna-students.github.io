$ErrorActionPreference = 'Stop'
$toolRoot = 'D:\WorkG_Tools'
$pagefind = Join-Path $toolRoot 'Pagefind\node_modules\.bin\pagefind.cmd'
$inputDir = Join-Path $toolRoot ('temp\public-search-' + [guid]::NewGuid())
$outputDir = Join-Path $toolRoot ('Pagefind\site-index-' + [guid]::NewGuid())
$pages = @(
    'student-services.html',
    'degree-directory.html',
    'life-map.html',
    'december-2026.html',
    'almaesami-exam-registration-guide.html',
    'tper-student-transport-guide.html'
)
$env:TEMP = Join-Path $toolRoot 'temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $inputDir | Out-Null
try {
    foreach ($page in $pages) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $page) -Destination $inputDir
    }
    & $pagefind --site $inputDir --output-path $outputDir --force-language zh
    if ($LASTEXITCODE) { throw "Pagefind failed ($LASTEXITCODE)" }
    Write-Output "Pagefind index output: $outputDir"
} finally {
    foreach ($page in $pages) {
        $staged = Join-Path $inputDir $page
        if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged }
    }
    Remove-Item -LiteralPath $inputDir
}
