#!/usr/bin/env bash
# Put a backup back in place (the current data is moved aside first, not deleted). The backup is
# opened and every record in it read before the site is stopped.
#
#   sudo /opt/mafia/deploy/restore.sh                       # list the backups
#   sudo /opt/mafia/deploy/restore.sh latest                # newest one on this server
#   sudo /opt/mafia/deploy/restore.sh mafia-2026-10-08-0400.tar.gz
#   (a file that's only on Google Drive: rclone copy gdrive:bluepeau-backups/<name> /var/backups/mafia/)
#   deploy/restore.sh --check <file>                        # only see if it opens; works on any computer
#
# An encrypted backup (.age) asks for the private key, AGE-SECRET-KEY-1...; it is never saved.
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/mafia}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/mafia}"
DATA_KEY="${DATA_KEY:-/etc/mafia-data.key}"
ENV_FILE="${ENV_FILE:-/etc/mafia.env}"
SERVICE=mafia
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

check=false
if [[ ${1:-} == --check ]]; then check=true; shift; fi
$check || [[ "$(id -u)" == 0 ]] || { echo "run as root" >&2; exit 1; }
if [[ $# -eq 0 ]]; then ls -lh "$BACKUP_DIR"/mafia-*.tar.gz*; exit 0; fi
if [[ $1 == latest ]]; then file="$(ls -1t "$BACKUP_DIR"/mafia-*.tar.gz* | grep -E '\.gz(\.age)?$' | head -1)"
elif [[ -f $1 ]]; then file="$1"
else file="$BACKUP_DIR/$1"; fi
[[ -f $file ]] || { echo "no such backup: $file" >&2; exit 1; }

# next to the data, so that putting it in place is a rename; private, and gone again on any exit
if $check; then stage="$(mktemp -d)"; else stage="$(mktemp -d "$DATA_DIR.restoring-XXXXXX")"; fi
trap 'rm -rf "$stage"' EXIT
echo "Opening $file"
if [[ $file == *.age ]]; then
  command -v age >/dev/null || { echo "age is needed to open it: apt-get install age (on a Mac: brew install age)" >&2; exit 1; }
  if [[ -t 0 ]]; then printf 'Private key (AGE-SECRET-KEY-1..., not shown): ' >&2; fi
  IFS= read -rs private || true
  echo >&2
  age -d -i <(printf '%s\n' "$private") "$file" | tar -xzf - -C "$stage"
  unset private
else
  tar -xzf "$file" -C "$stage"
fi
data="$(find "$stage" -mindepth 1 -maxdepth 1 -type d | head -1)"
key="$stage/$(basename "$DATA_KEY")"
used="$key"
if [[ ! -f $key ]]; then used="$DATA_KEY"; fi
if [[ -f $data/site.db ]]; then
  DATA_KEY_FILE="$used" APP_DIR="$APP" node --no-warnings "$APP/deploy/update-tools.js" verify "$data"
fi
if $check; then echo "This backup is good."; exit 0; fi

echo "Restoring it"
source "$APP/deploy/pause.sh"
trap 'rm -rf "$stage"; resume' EXIT
pause
systemctl stop "$SERVICE"
now="$(date +%F-%H%M%S)"
aside="$DATA_DIR.before-restore-$now"
if [[ -d $DATA_DIR ]]; then mv "$DATA_DIR" "$aside"; echo "current data moved to $aside"; fi
mv "$data" "$DATA_DIR"
rm -f "$DATA_DIR"/site.db-wal "$DATA_DIR"/site.db-shm
chown -R "$SERVICE:$SERVICE" "$DATA_DIR"
if [[ -f $key ]]; then
  # the data that was moved aside may need the key that was here
  if [[ -f $DATA_KEY ]] && ! cmp -s "$key" "$DATA_KEY"; then mv "$DATA_KEY" "$DATA_KEY.before-restore-$now"; fi
  cp "$key" "$DATA_KEY"
  chown "root:$SERVICE" "$DATA_KEY"
  chmod 640 "$DATA_KEY"
  touch "$ENV_FILE"
  grep -q '^DATA_KEY_FILE=' "$ENV_FILE" || echo "DATA_KEY_FILE=$DATA_KEY" >> "$ENV_FILE"
fi
systemctl start "$SERVICE"
echo "Done."
