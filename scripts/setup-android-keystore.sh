#!/usr/bin/env bash
set -euo pipefail

# Helper script to generate a permanent Android PRODUCTION keystore (com.itqan.exams)
# OUTSIDE the git repository so private signing keys are NEVER committed to GitHub.
#
# Run inside GitHub Codespaces (browser, zero local install), Linux, macOS, or Git Bash:
#   bash scripts/setup-android-keystore.sh

OUT_DIR="${HOME}/itqan-signing"
KEYSTORE_PATH="${OUT_DIR}/itqan-release.jks"
ALIAS="itqan-key"

# Ensure keytool is available (check JAVA_HOME fallback)
if ! command -v keytool >/dev/null 2>&1; then
  if [ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/keytool" ]; then
    export PATH="${JAVA_HOME}/bin:${PATH}"
  else
    echo "ERROR: keytool not found. Run this script inside GitHub Codespaces or install Java JDK 17/21."
    exit 1
  fi
fi

mkdir -p "$OUT_DIR"

if [ -f "$KEYSTORE_PATH" ]; then
  echo "Existing permanent keystore found at: $KEYSTORE_PATH"
  echo "(Keeping it untouched so your SHA-1 NEVER changes.)"
else
  echo "Generating a permanent PRODUCTION keystore at: $KEYSTORE_PATH"
  echo "You will be asked to choose a strong password (remember it & store it safely!)."
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_PATH" \
    -alias "$ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Itqan Exams, O=Itqan, C=EG"
fi

echo ""
echo "=================================================================="
echo "1) Add these fingerprints in Firebase Console -> Project Settings"
echo "   -> Your apps -> Android (com.itqan.exams):"
echo "=================================================================="
keytool -list -v -keystore "$KEYSTORE_PATH" -alias "$ALIAS" | grep -E "SHA1:|SHA256:" || true

echo ""
echo "=================================================================="
echo "2) Add these 4 GitHub Secrets in Settings -> Secrets -> Actions:"
echo "=================================================================="
echo "  ANDROID_KEYSTORE_PASSWORD = (the password you entered above)"
echo "  ANDROID_KEY_ALIAS         = ${ALIAS}"
echo "  ANDROID_KEY_PASSWORD      = (the same key password you entered)"
echo "  ANDROID_KEYSTORE_BASE64   = (copy the single line below)"
echo ""
echo "--- START BASE64 (NEVER commit or share publicly!) ---"
base64 -w 0 "$KEYSTORE_PATH" 2>/dev/null || base64 "$KEYSTORE_PATH" | tr -d '\r\n'
echo ""
echo "--- END BASE64 ---"
echo ""
echo "IMPORTANT: Keep a safe private backup of: ${KEYSTORE_PATH}"
