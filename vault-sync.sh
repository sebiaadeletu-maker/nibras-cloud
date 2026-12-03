#!/bin/sh
# مزامنة ڤولت Obsidian مع مستودع Hugging Face. لا تُسجّل التوكن.
set -u

VAULT_DIR="${VAULT_DIR:-/app/vault}"
VAULT_REPO="${VAULT_REPO:-salah1593/obsidian-vault}"
VAULT_USER="${VAULT_USER:-salah1593}"
VAULT_SYNC_INTERVAL="${VAULT_SYNC_INTERVAL:-300}"
MEM_DIR="${MEM_DIR:-/tmp/mem}"

while true; do
  sleep "$VAULT_SYNC_INTERVAL"
  if [ -z "${VAULT_TOKEN:-}" ] || [ -z "$VAULT_REPO" ]; then
    continue
  fi
  VAULT_URL="https://${VAULT_USER}:${VAULT_TOKEN}@huggingface.co/datasets/${VAULT_REPO}"
  if [ ! -d "$VAULT_DIR/.git" ]; then
    rm -rf "$VAULT_DIR"
    mkdir -p "$(dirname "$VAULT_DIR")"
    git clone --depth 1 "$VAULT_URL" "$VAULT_DIR" >/dev/null 2>&1 || {
      echo "[vault] clone failed $(date -u +%FT%TZ)"
      continue
    }
    echo "[vault] cloned"
  fi
  git -C "$VAULT_DIR" remote set-url origin "$VAULT_URL" >/dev/null 2>&1 || true
  git -C "$VAULT_DIR" rebase --abort >/dev/null 2>&1 || true
  git -C "$VAULT_DIR" merge --abort >/dev/null 2>&1 || true
  git -C "$VAULT_DIR" fetch -q origin >/dev/null 2>&1 || true
  if [ -n "$(git -C "$VAULT_DIR" status --porcelain 2>/dev/null)" ]; then
    git -C "$VAULT_DIR" add -A >/dev/null 2>&1 || true
    git -C "$VAULT_DIR" -c user.name=nibras -c user.email=nibras@local commit -qm "sync via nibras-cloud $(date -u +%FT%TZ)" >/dev/null 2>&1 || true
  fi
  if ! git -C "$VAULT_DIR" rebase -q origin/main >/dev/null 2>&1; then
    git -C "$VAULT_DIR" rebase --abort >/dev/null 2>&1 || true
    mkdir -p "$MEM_DIR/vault-conflicts" 2>/dev/null || true
    git -C "$VAULT_DIR" format-patch -q origin/main --stdout > "$MEM_DIR/vault-conflicts/$(date -u +%FT%TZ).patch" 2>/dev/null || true
    git -C "$VAULT_DIR" reset --hard origin/main >/dev/null 2>&1 || true
    echo "[vault] conflict: remote wins, patch saved $(date -u +%FT%TZ)"
  fi
  if [ -n "$(git -C "$VAULT_DIR" log origin/main..HEAD --oneline 2>/dev/null)" ]; then
    if git -C "$VAULT_DIR" push -q origin HEAD >/dev/null 2>&1; then
      echo "[vault] pushed $(date -u +%FT%TZ)"
    else
      echo "[vault] push failed $(date -u +%FT%TZ)"
    fi
  fi
done
