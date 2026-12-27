#!/usr/bin/env bash
# Encryption of the backups and of the stored data. Nothing is encrypted until it's switched on here.
#
#   sudo /opt/mafia/deploy/encryption.sh status
#   sudo /opt/mafia/deploy/encryption.sh backups age1...   # 1. encrypt every backup for this public key
#   sudo /opt/mafia/deploy/encryption.sh old-backups       # 2. encrypt the ones made before, here and on Drive
#   sudo /opt/mafia/deploy/encryption.sh data on           # 3. encrypt the database and the pictures
#   sudo /opt/mafia/deploy/encryption.sh data off          # undo 3
#
# Before step 2, open the first encrypted backup with the private key (deploy/restore.sh --check):
# after it, nothing opens without that key.
#
# The key pair is made once, on the owner's computer: `age-keygen`. The public key (age1...) comes
# here. The private one (AGE-SECRET-KEY-1...) never does: keep it in two places, because without it
# no backup can be opened by anyone. The database's own key is made here and travels inside every
# encrypted backup, so the private key is the only thing to keep.
set -euo pipefail

SERVICE=mafia
DATA_DIR="${DATA_DIR:-/var/lib/mafia}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/mafia}"
RECIPIENTS="${RECIPIENTS:-/etc/mafia-backup.recipients}"
DATA_KEY="${DATA_KEY:-/etc/mafia-data.key}"
ENV_FILE="${ENV_FILE:-/etc/mafia.env}"
REMOTE="${REMOTE:-gdrive:bluepeau-backups}"
PORT="${PORT:-3000}"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DATA_DIR BACKUP_DIR RECIPIENTS DATA_KEY

die() { echo "$*" >&2; exit 1; }
[[ "$(id -u)" == 0 ]] || die "run as root"
source "$APP/deploy/pause.sh"
trap resume EXIT
data_on() { grep -q '^DATA_KEY_FILE=' "$ENV_FILE" 2>/dev/null; }
healthy() {
  local _
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
make_plain() {
  systemctl stop "$SERVICE"
  if ! runuser -u "$SERVICE" -- env DATA_DIR="$DATA_DIR" APP_DIR="$APP" DATA_KEY_FILE="$DATA_KEY" \
      node --no-warnings "$APP/deploy/update-tools.js" plain; then
    systemctl start "$SERVICE" # the records are as they were, and the key is still set
    return 1
  fi
  sed -i '/^DATA_KEY_FILE=/d' "$ENV_FILE"
  systemctl start "$SERVICE"
}

case "${1:-} ${2:-}" in
  "status ")
    if [[ -s $RECIPIENTS ]]; then echo "Backups: encrypted for"; sed 's/^/  /' "$RECIPIENTS"; else echo "Backups: not encrypted"; fi
    if data_on; then echo "Database and pictures: encrypted, key in $DATA_KEY"; else echo "Database and pictures: not encrypted"; fi
    echo "Older copies that aren't encrypted:"
    find "$BACKUP_DIR" "$(dirname "$DATA_DIR")" -maxdepth 1 \( -name 'mafia-*.tar.gz' -o -name "$(basename "$DATA_DIR").before-restore-*" \) 2>/dev/null | sed 's/^/  /'
    find "$DATA_DIR" -maxdepth 1 -name '*.migrated' | sed 's/^/  /'
    ;;
  "backups age1"*)
    [[ $2 =~ ^age1[a-z0-9]{58}$ ]] || die "that is not an age public key (age1 and 58 letters and digits)"
    command -v age >/dev/null || apt-get install -y -qq age >/dev/null
    echo test | age -r "$2" >/dev/null || die "age does not accept this key"
    echo "$2" > "$RECIPIENTS.tmp"
    chmod 644 "$RECIPIENTS.tmp"
    mv "$RECIPIENTS.tmp" "$RECIPIENTS"
    "$APP/deploy/backup.sh"
    echo "Backups are encrypted from now on. Check the private key against the new one: deploy/restore.sh --check <file>"
    ;;
  "old-backups ")
    [[ -s $RECIPIENTS ]] || die "encrypt the new backups first"
    remotes="$(rclone listremotes)" || die "rclone can't list its remotes; nothing was changed"
    drive=false
    if grep -Fxq -- "${REMOTE%%:*}:" <<< "$remotes"; then drive=true; fi
    # some may be on Drive only
    if $drive; then rclone copy "$REMOTE" "$BACKUP_DIR" --include 'mafia-*.tar.gz'; fi
    for file in "$BACKUP_DIR"/mafia-*.tar.gz; do
      [[ -f $file ]] || continue
      # done in an earlier try: keep that copy, since encrypting again gives other bytes than Drive has
      if [[ ! -f $file.age ]]; then
        ( umask 077; age -R "$RECIPIENTS" -o "$file.age.part" "$file" )
        touch -r "$file" "$file.age.part" # it still leaves with its 14 days
        mv "$file.age.part" "$file.age"
      fi
      rm "$file"
    done
    if $drive; then
      rclone copy "$BACKUP_DIR" "$REMOTE" --include 'mafia-*.tar.gz.age'
      rclone check "$BACKUP_DIR" "$REMOTE" --one-way --include 'mafia-*.tar.gz.age'
      # a readable one goes only when its encrypted copy has arrived
      names="$(rclone lsf "$REMOTE" --include 'mafia-*.tar.gz')"
      while IFS= read -r name; do
        if [[ -n $name && -f "$BACKUP_DIR/$name.age" ]]; then rclone deletefile "$REMOTE/$name" --drive-use-trash=false; fi
      done <<< "$names"
      echo "The earlier backups are encrypted, here and on Google Drive."
    else
      echo "The earlier backups are encrypted. Google Drive is not connected."
    fi
    ;;
  "data on")
    data_on && die "it is on already"
    [[ -s $RECIPIENTS ]] || die "encrypt the backups first: they carry the only other copy of the database's key"
    if [[ ! -s $DATA_KEY ]]; then ( umask 077; openssl rand -hex 32 > "$DATA_KEY" ); fi
    chown "root:$SERVICE" "$DATA_KEY"
    chmod 640 "$DATA_KEY"
    "$APP/deploy/backup.sh" # the way back, and the key's first copy
    pause
    echo "DATA_KEY_FILE=$DATA_KEY" >> "$ENV_FILE"
    systemctl restart "$SERVICE"
    if ! healthy; then
      make_plain || die "The site did not start with encryption, and it could not be taken off again. The backup from a minute ago is the way back: deploy/restore.sh"
      die "The site did not start with encryption, so it was taken off again: journalctl -u $SERVICE -n 50"
    fi
    "$APP/deploy/backup.sh"
    echo "The database and the pictures are encrypted."
    ;;
  "data off")
    data_on || die "it is off already"
    pause
    make_plain || die "The data could not be decrypted: it stays encrypted, and the site was started again."
    healthy || die "The site does not answer: journalctl -u $SERVICE -n 50"
    echo "The database and the pictures are plain again. $DATA_KEY stays: older backups need it."
    ;;
  *) die "usage: $0 status | backups <age1...> | old-backups | data on | data off" ;;
esac
