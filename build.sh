#!/usr/bin/env bash
# Builds dist/riff-catcher.apk with the Android SDK's own tools. Needs ANDROID_HOME, a JDK, VERSION, and, to sign it, the key in key.p12.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=${VERSION:?set VERSION to a whole number}
BT=${BT:-$(ls -d "$ANDROID_HOME"/build-tools/* | grep -E '/[0-9.]+$' | sort -V | tail -1)}
JAR=${JAR:-$ANDROID_HOME/platforms/android-35/android.jar}
rm -rf build dist; mkdir -p build/classes build/dex build/assets dist
cp -r web build/assets/web
"$BT/aapt2" compile --dir android/res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$JAR" --manifest android/AndroidManifest.xml -A build/assets \
  --min-sdk-version 29 --target-sdk-version 35 --version-code "$VERSION" --version-name "1.$VERSION" build/res.zip
javac -nowarn -source 8 -target 8 -bootclasspath "$JAR" -d build/classes $(find android/java -name '*.java')
"$BT/d8" --release --min-api 29 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f -p 4 build/base.apk build/aligned.apk
if [ -f key.p12 ]; then
  "$BT/apksigner" sign --ks key.p12 --ks-type PKCS12 --ks-pass pass:riffcatcher --out dist/riff-catcher.apk build/aligned.apk
  "$BT/apksigner" verify --verbose dist/riff-catcher.apk
else
  cp build/aligned.apk dist/unsigned.apk # still needs signing before a phone will take it
fi
