#!/usr/bin/env bash
set -euo pipefail

# Helper script to generate a permanent Android keystore OUTSIDE the git repo
# so signing keys never get committed to GitHub.

OUT_DIR="${HOME}/itqan-signing"
KEYSTORE_PATH="${OUT_DIR}/itqan-release.jks"
ALIAS="itqan-key"

mkdir -p "$OUT_DIR"

if [ -f "$KEYSTORE_PATH" ]; then
  echo "Keystore already exists at: $KEYSTORE_PATH"
else
  echo "Generating a permanent keystore at: $KEYSTORE_PATH"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_PATH" \
    -alias "$ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000
fi

echo ""
echo "=== Fingerprints to add in Firebase Console (Android apps) ==="
keytool -list -v -keystore "$KEYSTORE_PATH" -alias "$ALIAS" | grep -E "SHA1:|SHA256:" || true

echo ""
echo "=== Base64 value for GitHub Secret: ANDROID_KEYSTORE_BASE64 ==="
echo "(Copy carefully — NEVER commit this file or value to git)"
base64 -w 0 "$KEYSTORE_PATH" 2>/dev/null || base64 "$KEYSTORE_PATH" | tr -d '\n'
echo ""
echo ""
echo "GitHub Secrets to add:"
echo "  ANDROID_KEYSTORE_BASE64   = (value printed above)"
echo "  ANDROID_KEYSTORE_PASSWORD = (password you entered)"
echo "  ANDROID_KEY_ALIAS         = $ALIAS"
echo "  ANDROID_KEY_PASSWORD      = (key password you entered)"
