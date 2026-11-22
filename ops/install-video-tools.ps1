param([string]$ExpectedSha256='60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba')
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$solaceWorkspace=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$solaceTools=[IO.Path]::GetFullPath((Join-Path $solaceWorkspace '.local/tools/ffmpeg'))
if (-not $solaceTools.StartsWith($solaceWorkspace+[IO.Path]::DirectorySeparatorChar)) { throw 'Unexpected tool destination' }
if ($ExpectedSha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'A reviewed release checksum is required' }
New-Item -ItemType Directory -Path (Join-Path $solaceTools 'bin') -Force | Out-Null
$solaceArchive=Join-Path $solaceTools 'release.zip'
$solaceSource='https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
Invoke-WebRequest -Uri $solaceSource -OutFile $solaceArchive
if ((Get-FileHash -LiteralPath $solaceArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $ExpectedSha256.ToLowerInvariant()) { throw 'Release changed or download was damaged. Review the vendor release and checksum before updating this installer.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$solaceZip=[IO.Compression.ZipFile]::OpenRead($solaceArchive)
try {
 foreach ($solaceToolName in @('ffmpeg.exe','ffprobe.exe')) {
  $solaceEntry=@($solaceZip.Entries | Where-Object { $_.FullName.EndsWith('/bin/'+$solaceToolName) })
  if ($solaceEntry.Count -ne 1) { throw 'Expected executable missing from verified archive' }
  [IO.Compression.ZipFileExtensions]::ExtractToFile($solaceEntry[0],(Join-Path $solaceTools ('bin/'+$solaceToolName)),$true)
 }
} finally { $solaceZip.Dispose() }
@{source=$solaceSource;sha256=$ExpectedSha256.ToLowerInvariant();version='9.0.2';reviewedOn='2026-11-06'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $solaceTools 'source.json')
Remove-Item -LiteralPath $solaceArchive
& (Join-Path $solaceTools 'bin/ffmpeg.exe') -version | Select-Object -First 1
& (Join-Path $solaceTools 'bin/ffprobe.exe') -version | Select-Object -First 1
