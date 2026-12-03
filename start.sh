#!/bin/sh
# إقلاع نسخة نبراس السحابية: ذاكرة ← خادم ← مزامنة ← جسر (أو انتظار).
set -e
export PATH="$HOME/.opencode/bin:$PATH"
PORT_NOW="${PORT:-10000}"
export OPENCODE_SERVER_PASSWORD="${OPENCODE_SERVER_PASSWORD:-nibras-internal-pass}"
echo "[boot] opencode version: $(opencode --version 2>&1 | head -2)"
echo "[boot] api help: $(opencode api --help 2>&1 | head -5)"

echo "[boot] memory pull..."
if [ -n "$GIT_TOKEN" ]; then
  rm -rf /tmp/mem
  git clone --depth 1 "https://x-access-token:${GIT_TOKEN}@github.com/${MEMORY_REPO}.git" /tmp/mem
  [ -f /tmp/mem/MEMORY.md ] && cp /tmp/mem/MEMORY.md /app/MEMORY.md
  [ -f /tmp/mem/USER.md ] && cp /tmp/mem/USER.md /app/USER.md
  [ -f /tmp/mem/nibras-reminders.json ] && cp /tmp/mem/nibras-reminders.json /app/nibras-reminders.json
  echo "[boot] memory ready."
else
  echo "[boot] no GIT_TOKEN — using baked-in memory."
fi

export VAULT_DIR="${VAULT_DIR:-/app/vault}"
export VAULT_REPO="${VAULT_REPO:-salah1593/obsidian-vault}"
export VAULT_USER="${VAULT_USER:-salah1593}"
export VAULT_SYNC_INTERVAL="${VAULT_SYNC_INTERVAL:-300}"
VAULT_URL=""
if [ -n "${VAULT_TOKEN:-}" ] && [ -n "$VAULT_REPO" ]; then
  VAULT_URL="https://${VAULT_USER}:${VAULT_TOKEN}@huggingface.co/datasets/${VAULT_REPO}"
  if [ -d "$VAULT_DIR/.git" ]; then
    git -C "$VAULT_DIR" remote set-url origin "$VAULT_URL" >/dev/null 2>&1 || true
    git -C "$VAULT_DIR" pull --quiet --rebase >/dev/null 2>&1 || echo "[boot] vault pull failed; using local copy"
  else
    mkdir -p "$(dirname "$VAULT_DIR")"
    git clone --depth 1 "$VAULT_URL" "$VAULT_DIR" >/dev/null 2>&1 || echo "[boot] vault clone failed"
  fi
  echo "[boot] vault ready at $VAULT_DIR"
else
  echo "[boot] VAULT_TOKEN/VAULT_REPO missing; vault sync disabled"
fi

TODAY_DATE="$(TZ="${SELF_TZ:-Africa/Cairo}" date +%F)"
TODAY_TIME="$(TZ="${SELF_TZ:-Africa/Cairo}" date +%H:%M)"
cat > /app/TODAY.md <<EOF
# TODAY

- التاريخ: ${TODAY_DATE}
- الوقت: ${TODAY_TIME}
- المنطقة الزمنية: ${SELF_TZ:-Africa/Cairo}
- مجلد Obsidian: ${VAULT_DIR}
- ملاحظة اليوم: ${VAULT_DIR}/التفريغ/${TODAY_DATE}.md
EOF

echo "[boot] starting opencode serve on :$PORT_NOW ..."
opencode serve --port "$PORT_NOW" --hostname 0.0.0.0 > /tmp/serve.log 2>&1 &
echo "[boot] serve launched in background; waiting 45s fixed..."
sleep 45
echo "[boot] wait done."

./sync.sh &
echo "[boot] sync started."
if [ -n "${VAULT_TOKEN:-}" ] && [ -n "$VAULT_REPO" ]; then
  sh ./vault-sync.sh &
  echo "[boot] vault sync started."
fi
echo "[boot] starting telegram bridge..."
exec stdbuf -o0 -e0 node bridge.js
