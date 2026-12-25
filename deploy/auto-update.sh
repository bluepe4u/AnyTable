#!/usr/bin/env bash
# Keep the live site on the newest main. A systemd timer runs this every five minutes; install.sh
# sets it up and passes the site's domains.
#
#   systemctl start mafia-update          # check now
#   journalctl -u mafia-update -n 50      # what it did
#   systemctl disable --now mafia-update.timer   # pause updates
#
# A new commit is tested and built in a temporary folder first, as the unprivileged app user. While a
# game is being played the update waits (three hours at most; games survive the restart anyway). If a
# commit fails twice it is left alone, the site stays on the version it had, and the admins with a
# confirmed email get a message. The next commit is tried as usual.
set -uo pipefail

SERVICE="${SERVICE:-mafia}"
APP_USER="${APP_USER:-mafia}"
APP_DIR="${APP_DIR:-/opt/mafia}"
SRC_DIR="${SRC_DIR:-/root/MafiaGame}"
DATA_DIR="${DATA_DIR:-/var/lib/mafia}"
STATE_DIR="${STATE_DIR:-/var/lib/mafia-update}"
PORT="${PORT:-3000}"
TRIES=2
MAX_WAIT=$((3 * 3600))      # for games to finish
FETCH_ALERT=$((6 * 3600))   # GitHub unreachable this long: tell the admins
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { echo "$*"; }
read_state() { cat "$STATE_DIR/$1" 2>/dev/null || true; }
healthy() {
  local _
  for _ in $(seq 1 20); do
    curl -fsS --max-time 3 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 \
      && curl -fsS --max-time 3 -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}

# Mail the admins. The mail settings are given to this one process only, never to the tests or build.
notify() { # subject, text
  systemd-run --quiet --wait --pipe --collect -p User="$APP_USER" -p EnvironmentFile="/etc/$SERVICE.env" \
    -E DATA_DIR="$DATA_DIR" -E APP_DIR="$APP_DIR" \
    "$(command -v node)" --no-warnings "$HERE/update-tools.js" notify "$1" "$2" </dev/null
}

games_running() {
  local n
  n="$(runuser -u "$APP_USER" -- env DATA_DIR="$DATA_DIR" node --no-warnings "$HERE/update-tools.js" games)" || return 1
  [[ "$n" -gt 0 ]]
}

# Tests and builds one commit in a temporary folder
check_commit() { # sha
  local dir ok=1
  dir="$(mktemp -d)"
  git -C "$SRC_DIR" archive "$1" | tar -xf - -C "$dir"
  chown -R "$APP_USER:$APP_USER" "$dir"
  (
    cd "$dir" || exit 1
    as_app() { runuser -u "$APP_USER" -- env HOME="$dir" ASTRO_TELEMETRY_DISABLED=1 nice -n 10 "$@"; }
    as_app npm ci --no-audit --no-fund --no-update-notifier --loglevel=error \
      && as_app npm run build --silent && [[ -f dist/index.html ]] && as_app npm test
  ) >"$STATE_DIR/check.log" 2>&1 && ok=0
  rm -rf "$dir"
  return $ok
}

failed() { # sha, what went wrong, what the site runs now, "now" to mail on the first failure too
  local sha="$1" n
  n="$(read_state failed | awk -v s="$sha" '$1 == s { print $2 }')"
  n=$(( ${n:-0} + 1 ))
  echo "$sha $n" > "$STATE_DIR/failed"
  say "update to ${sha:0:7} failed (try $n of $TRIES): $2"
  [[ $n -ge $TRIES || "${4:-}" == now ]] || return 0
  notify "Site update failed: ${sha:0:7}" "$(printf '%s\n\nCommit: %s\nProblem: %s\n%s\n\nA commit is tried twice, then left alone until main changes. To try it again, on the server:\n  rm %s/failed && systemctl start %s-update\nDetails: journalctl -u %s-update -n 100, and %s/check.log' \
    "The site could not be updated to the newest main." "$(git -C "$SRC_DIR" log -1 --format='%h %s' "$sha")" "$2" "$3" "$STATE_DIR" "$SERVICE" "$SERVICE" "$STATE_DIR")" \
    || say "the failure email could not be sent"
}

main() {
  local target deployed tries since now safe="The site keeps running the version it had."
  install -d -m 700 "$STATE_DIR"
  exec 9>"$STATE_DIR/lock"
  flock -n 9 || { say "another update is running"; return 0; }
  now="$(date +%s)"

  if ! timeout 60 git -C "$SRC_DIR" fetch -q origin main; then
    since="$(read_state fetch-failing)"
    if [[ -z "$since" ]]; then echo "$now" > "$STATE_DIR/fetch-failing"
    elif [[ "$since" != told && $((now - since)) -ge $FETCH_ALERT ]]; then
      notify "Site updates are stuck" "The server has not been able to read the GitHub repository for six hours, so new versions do not reach the site. The site itself is not affected. Check the server's deploy key in the repository settings on GitHub." \
        && echo told > "$STATE_DIR/fetch-failing"
    fi
    say "could not fetch main from GitHub"
    return 0
  fi
  rm -f "$STATE_DIR/fetch-failing"

  target="$(git -C "$SRC_DIR" rev-parse FETCH_HEAD)"
  deployed="$(read_state deployed)"
  if [[ -z "$deployed" ]]; then
    deployed="$(git -C "$SRC_DIR" rev-parse HEAD)"
    echo "$deployed" > "$STATE_DIR/deployed"
  fi
  [[ "$target" != "$deployed" ]] || { rm -f "$STATE_DIR/waiting"; return 0; }
  tries="$(read_state failed | awk -v s="$target" '$1 == s { print $2 }')"
  [[ "${tries:-0}" -lt $TRIES ]] || return 0

  if [[ "$(read_state waiting | cut -d' ' -f1)" != "$target" ]]; then echo "$target $now" > "$STATE_DIR/waiting"; fi
  since="$(read_state waiting | cut -d' ' -f2)"
  if [[ $((now - since)) -lt $MAX_WAIT ]] && games_running; then
    say "${target:0:7} is ready, waiting for the games to finish"
    return 0
  fi

  say "updating ${deployed:0:7} -> ${target:0:7}"
  if [[ -n "$(git -C "$SRC_DIR" status --porcelain)" ]]; then
    failed "$target" "there are local changes in $SRC_DIR on the server" "$safe"; return 1
  fi
  if ! git -C "$SRC_DIR" merge-base --is-ancestor HEAD "$target"; then
    failed "$target" "main was rewritten: it no longer contains the version on the server" "$safe"; return 1
  fi
  if ! check_commit "$target"; then
    tail -n 30 "$STATE_DIR/check.log"
    failed "$target" "the tests or the page build failed" "$safe"; return 1
  fi
  # a game may have started while the tests ran
  if [[ $((now - since)) -lt $MAX_WAIT ]] && games_running; then say "a game has started: waiting"; return 0; fi
  if ! DATA_DIR="$DATA_DIR" "$SRC_DIR/deploy/backup.sh"; then
    failed "$target" "the backup before the update failed" "$safe"; return 1
  fi

  rm -rf "$STATE_DIR/previous"
  if ! cp -a "$APP_DIR" "$STATE_DIR/previous"; then
    failed "$target" "could not keep a copy of the current version" "$safe"; return 1
  fi
  if git -C "$SRC_DIR" merge -q --ff-only "$target" && "$SRC_DIR/deploy/install.sh" "$@" && healthy; then
    echo "$target" > "$STATE_DIR/deployed"
    rm -f "$STATE_DIR/failed" "$STATE_DIR/waiting"
    say "the site now runs ${target:0:7}"
    return 0
  fi

  say "the installer failed: putting ${deployed:0:7} back"
  rm -rf "$APP_DIR"
  cp -a "$STATE_DIR/previous" "$APP_DIR"
  systemctl restart "$SERVICE"
  if healthy; then failed "$target" "the installer failed or the new version did not start" "The previous version was put back and is running."
  else failed "$target" "the installer failed and the previous version does not answer either" "THE SITE IS DOWN." now; fi
  return 1
}

main "$@"
exit $?
