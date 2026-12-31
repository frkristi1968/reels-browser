#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
command -v gradle >/dev/null 2>&1 || { echo "Install Gradle 8.9 and JDK 17 first, or use Android Studio with a local Gradle 8.9 distribution." >&2; exit 1; }
gradle wrapper --gradle-version 8.9 --distribution-type bin
echo "Wrapper generated. Build with ./gradlew assembleDebug."
