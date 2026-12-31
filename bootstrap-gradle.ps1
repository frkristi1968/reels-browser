$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command gradle -ErrorAction SilentlyContinue)) {
    throw "Install Gradle 8.9 and JDK 17 first, or select a local Gradle 8.9 distribution in Android Studio."
}
gradle wrapper --gradle-version 8.9 --distribution-type bin
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "Wrapper generated. Build with .\gradlew.bat assembleDebug."
