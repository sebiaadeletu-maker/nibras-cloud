#!/bin/sh
# مزامنة الذاكرة مع مستودع GitHub الخاص (آخر كاتب يفوز، بناءً على زمن التعديل).
# يعمل في الخلفية داخل الحاوية.
while true; do
  sleep 120
  cd /tmp/mem 2>/dev/null || continue
  git pull --quiet 2>/dev/null
  for f in MEMORY.md USER.md nibras-reminders.json; do
    if [ "/app/$f" -nt "$f" ]; then
      cp "/app/$f" "$f"
    elif [ "$f" -nt "/app/$f" ]; then
      cp "$f" "/app/$f"
    fi
  done

  if [ -f PHONE.md ]; then
    if [ ! -f /app/PHONE.md ] || [ PHONE.md -nt /app/PHONE.md ]; then
      cp PHONE.md /app/PHONE.md
    fi
  fi
  if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
    git add MEMORY.md USER.md 2>/dev/null || true
    [ -f nibras-reminders.json ] && git add nibras-reminders.json 2>/dev/null || true
    [ -d vault-conflicts ] && git add vault-conflicts 2>/dev/null || true
    git -c user.name="nibras-cloud" -c user.email="nibras@local" commit -qm "cloud memory sync $(date -u +%F-%T)" 2>/dev/null
    git push --quiet 2>/dev/null && echo "[sync] pushed at $(date -u +%T)"
  fi
done
