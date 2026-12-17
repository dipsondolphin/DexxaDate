param(
  [string]$ApiUrl = 'http://127.0.0.1:4173',
  [ValidateSet('arm64-v8a', 'x86_64', 'arm64-v8a,x86_64')]
  [string]$Architectures = 'arm64-v8a,x86_64',
  [string]$BuildRoot = 'C:\SDD'
)
$ErrorActionPreference = 'Stop'
$taskMobileRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskPlatformRoot = [IO.Path]::GetDirectoryName($taskMobileRoot)
$taskBuildRoot = [IO.Path]::GetFullPath($BuildRoot).TrimEnd('\')
if ($taskBuildRoot.Length -gt 40 -or $taskBuildRoot -match '\s' -or $taskBuildRoot -eq [IO.Path]::GetPathRoot($taskBuildRoot).TrimEnd('\')) {
  throw 'Choose a short physical build folder, such as C:\SolaceNativeBuild.'
}
$taskMarker = Join-Path $taskBuildRoot 'solace-build-origin.txt'
if (Test-Path -LiteralPath $taskBuildRoot) {
  if (-not (Test-Path -LiteralPath $taskMarker) -or (Get-Content -LiteralPath $taskMarker -Raw).Trim() -ne $taskPlatformRoot) {
    throw 'Build folder belongs to another task. Choose a new -BuildRoot; nothing was overwritten.'
  }
} else {
  New-Item -ItemType Directory -Path $taskBuildRoot | Out-Null
  Set-Content -LiteralPath $taskMarker -Value $taskPlatformRoot
}
$taskBuildMobile = Join-Path $taskBuildRoot 'mobile'
$taskBuildAndroid = [IO.Path]::GetFullPath((Join-Path $taskBuildMobile 'android'))
if (-not $taskBuildAndroid.StartsWith($taskBuildRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected generated Android path.' }
New-Item -ItemType Directory -Path $taskBuildMobile -Force | Out-Null
# Copy source only: account data, environment files and credentials are excluded.
foreach ($taskFile in @('App.tsx','index.ts','package.json','package-lock.json','tsconfig.json','metro.config.js','app.config.js','security-policy.mjs','security-policy.d.mts')) {
  Copy-Item -LiteralPath (Join-Path $taskMobileRoot $taskFile) -Destination $taskBuildMobile -Force
}
foreach ($taskDirectory in @('src','plugins','assets')) {
  Copy-Item -LiteralPath (Join-Path $taskMobileRoot $taskDirectory) -Destination $taskBuildMobile -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $taskBuildRoot 'shared') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $taskPlatformRoot 'shared\profile-fields.json') -Destination (Join-Path $taskBuildRoot 'shared') -Force
$taskEnvNames = @('EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_LOCAL_PREVIEW', 'NODE_ENV', 'JAVA_HOME', 'ANDROID_HOME')
$taskOriginalEnv = @{}
foreach ($taskName in $taskEnvNames) { $taskOriginalEnv[$taskName] = [Environment]::GetEnvironmentVariable($taskName, 'Process') }
Push-Location $taskMobileRoot
try {
  if (-not $env:JAVA_HOME) {
    $taskBundledJava = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
    if (Test-Path -LiteralPath (Join-Path $taskBundledJava 'bin\java.exe')) { $env:JAVA_HOME = $taskBundledJava }
  }
  if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:USERPROFILE 'AppData\Local\Android\Sdk' }
  if (-not (Test-Path -LiteralPath $env:ANDROID_HOME)) { throw 'Set ANDROID_HOME to your installed Android SDK.' }
  $env:EXPO_PUBLIC_API_URL = $ApiUrl
  $env:EXPO_PUBLIC_LOCAL_PREVIEW = '1'
  $env:NODE_ENV = 'production'
  & npm.cmd run typecheck
  if ($LASTEXITCODE -ne 0) { throw 'Native TypeScript validation failed.' }
  & npm.cmd test
  if ($LASTEXITCODE -ne 0) { throw 'Native policy tests failed.' }
  Set-Location $taskBuildMobile
  & npm.cmd ci --include=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'Isolated dependency installation failed.' }
  # android/ is generated; all native customizations live in plugins/.
  & npx.cmd expo prebuild --platform android --clean --no-install
  if ($LASTEXITCODE -ne 0) { throw 'Android generation failed. Stop other native builds before regenerating.' }
  Set-Location $taskBuildAndroid
  & .\gradlew.bat assembleRelease "-PreactNativeArchitectures=$Architectures" --no-daemon --max-workers=2 --console=plain
  if ($LASTEXITCODE -ne 0) { throw 'APK compilation failed.' }
  $taskArtifacts = Join-Path $taskMobileRoot 'artifacts'
  New-Item -ItemType Directory -Path $taskArtifacts -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $taskBuildAndroid 'app\build\outputs\apk\release\app-release.apk') -Destination (Join-Path $taskArtifacts 'solace-preview.apk') -Force
  Write-Output 'Created artifacts/solace-preview.apk. Local preview, debug signing key; not a Play Store release.'
  Write-Output 'For a USB-connected device: adb reverse tcp:4173 tcp:4173, then install the preview APK.'
} finally {
  Pop-Location
  foreach ($taskName in $taskEnvNames) { [Environment]::SetEnvironmentVariable($taskName, $taskOriginalEnv[$taskName], 'Process') }
}
