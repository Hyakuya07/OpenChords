#!/usr/bin/env bash
# Builds GuitarGuide.apk. Needs Node 22+, JDK 21 and the Android SDK (platform 35).
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
[ -d node_modules ] || npm ci
npm run build
npx cap sync android
# The phone only plays finished songs, so the models stay on the computer.
rm -rf android/app/src/main/assets/public/models android/app/src/main/assets/public/assets/ort-wasm-* android/app/src/main/assets/public/assets/separate.worker-*
(cd android && ./gradlew --console=plain assembleDebug)
cp android/app/build/outputs/apk/debug/app-debug.apk GuitarGuide.apk
ls -lh "$PWD/GuitarGuide.apk"
