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
# Fail closed: a new public guide needs an explicit allowlist review.
# Do not auto-index the homepage, archives or other HTML in this repository.
$unlisted = Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter '*-guide.html' |
    Where-Object { $_.Name -cnotin $pages }
if ($unlisted) {
    throw "Review the public search allowlist before building: $($unlisted.Name -join ', ')"
}
$env:TEMP = Join-Path $toolRoot 'temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $inputDir | Out-Null
try {
    foreach ($page in $pages) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $page) -Destination $inputDir
    }
    & $pagefind --site $inputDir --output-path $outputDir --force-language zh
    if ($LASTEXITCODE) { throw "Pagefind failed ($LASTEXITCODE)" }
    $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $outputDir 'pagefind-entry.json') | ConvertFrom-Json
    if ($manifest.languages.zh.page_count -ne $pages.Count) {
        throw "Expected $($pages.Count) public guides, got $($manifest.languages.zh.page_count)"
    }
    Write-Output "Pagefind index output: $outputDir"
} finally {
    foreach ($page in $pages) {
        $staged = Join-Path $inputDir $page
        if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged }
    }
    Remove-Item -LiteralPath $inputDir
}
