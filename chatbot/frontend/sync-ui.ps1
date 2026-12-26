# One-time sync helper (run from chatbot/frontend): decodes zlib+base64 payloads to app.js
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
function Expand-ZlibFile([string]$b64Name, [string]$outName) {
  $b64Path = Join-Path $here $b64Name
  if (-not (Test-Path $b64Path)) { throw "Missing $b64Name" }
  $raw = [Convert]::FromBase64String((Get-Content -Raw $b64Path))
  $inMs = New-Object IO.MemoryStream(,$raw)
  $zlib = New-Object IO.Compression.ZLibStream($inMs, [IO.Compression.CompressionMode]::Decompress)
  $outMs = New-Object IO.MemoryStream
  $zlib.CopyTo($outMs)
  [IO.File]::WriteAllBytes((Join-Path $here $outName), $outMs.ToArray())
}
Expand-ZlibFile "_styles.b64" "styles.css"
Expand-ZlibFile "_app.b64" "app.js"
Remove-Item (Join-Path $here "_index.b64"), (Join-Path $here "_styles.b64"), (Join-Path $here "_app.b64") -ErrorAction SilentlyContinue
Remove-Item (Join-Path $here "sync-ui.ps1") -ErrorAction SilentlyContinue
Write-Host "Updated styles.css and app.js"