#!/usr/bin/env bash
# Nightly backup of everything the site keeps (the database, avatars): a dated
# .tar.gz in /var/backups/mafia, kept for 14 days, and a copy on Google Drive once the
# rclone remote "gdrive" is connected (see deploy/connect-gdrive.sh).
# Once deploy/encryption.sh has been given a public key, every backup is encrypted for it
# (.tar.gz.age) and only the private key, which isn't on this server, opens it.
#
#   sudo /opt/mafia/deploy/backup.sh     # manual backup, also used before updates
#   sudo /usr/local/lib/mafia-update/backup.sh --test-email   # mail only
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/mafia}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/mafia}"
KEEP_DAYS="${KEEP_DAYS:-14}"
REMOTE="${REMOTE:-gdrive:bluepeau-backups}"

APP_USER="${APP_USER:-mafia}"
APP_DIR="${APP_DIR:-/opt/mafia}"
# The pre-update checkout may be under /root, inaccessible to the app user.
UPDATE_DIR="${UPDATE_DIR:-/usr/local/lib/mafia-update}"
RECIPIENTS="${RECIPIENTS:-/etc/mafia-backup.recipients}" # public keys; no file: no encryption
DATA_KEY="${DATA_KEY:-/etc/mafia-data.key}"              # the database's own key, if it has one
cache="$BACKUP_DIR/.admin-emails.json"

# Root owns the file. Only pass its contents on stdin, never in the command line or the journal.
# The app user gets the mail settings for this process alone. notify-backup sanitizes its errors.
notify() {
  local input=/dev/null
  if [[ -f "$cache" ]]; then input="$cache"; fi
  systemd-run --quiet --wait --pipe --collect -p User="$APP_USER" -p EnvironmentFile=/etc/mafia.env \
    -E DATA_DIR="$DATA_DIR" -E APP_DIR="$APP_DIR" \
    "$(command -v node)" --no-warnings "$UPDATE_DIR/update-tools.js" notify-backup "$1" "$2" \
    <"$input" >/dev/null || { echo "the backup email could not be sent" >&2; return 1; }
}

# Replace the private list atomically, including when the last admin has been removed.
remember_admins() {
  local tmp
  tmp="$(mktemp "$BACKUP_DIR/.admins.XXXXXXXX")" || return 1
  if runuser -u "$APP_USER" -- env DATA_DIR="$DATA_DIR" node --no-warnings "$UPDATE_DIR/update-tools.js" admins \
      >"$tmp" 2>/dev/null && mv "$tmp" "$cache"; then return 0; fi
  rm -f "$tmp"
  return 1
}

nightly=false
case "${1:-}" in
  --test-email) notify "Backup email test" "Test of the nightly backup alert. No backup was run."; exit 0 ;;
  --nightly) nightly=true ;;
  '') ;;
  *) echo "usage: $0 [--nightly | --test-email]" >&2; exit 1 ;;
esac

stage=""
partial=""
saved="No new backup was saved on the server."
step="creating the temporary backup directory"
finish() {
  local status=$?
  local error space
  set +e # report the original failure even if cleanup fails
  if $nightly; then
    # Closing the pipe lets tail finish. Check disk usage before freeing any space.
    exec 2>&3 3>&-
    error="$(cat <&4)"
    exec 4<&-
    if (( status != 0 )); then
      space="$(df -h -- "$DATA_DIR" "$BACKUP_DIR" "${TMPDIR:-/tmp}" 2>&1)"
    fi
  fi
  if [[ -n "$partial" ]]; then rm -f -- "$partial"; fi
  if [[ -n "$stage" ]]; then rm -rf "$stage"; fi
  if $nightly && (( status != 0 )); then
    notify "Nightly backup failed" "The nightly backup failed at $(date -Is) while $step.
$error

$saved

Disk space for $DATA_DIR, $BACKUP_DIR and ${TMPDIR:-/tmp}, in that order:
$space

Details: journalctl -u mafia-backup.service -n 100" || true
  fi
  exit "$status"
}
if $nightly; then
  # Forward stderr to the journal and keep the last 4 KB in a pipe, even on a full disk.
  # Save the journal on fd 3 and the read end on fd 4 before redirecting stderr.
  coproc errors { tee >(cat >&2) | tail -c 4000; }
  writer=${errors[1]}
  exec 3>&2 4<&"${errors[0]}" 2>&"$writer" {writer}>&-
fi
trap finish EXIT
stage="$(mktemp -d)"

step="saving the local archive"
install -d -m 700 "$BACKUP_DIR"
file="$BACKUP_DIR/mafia-$(date +%F-%H%M).tar.gz"
# A copy of the data dir; the database is copied through SQLite itself (VACUUM INTO), which gives a
# consistent snapshot even while the app is writing. The live database files are left out.
name="$(basename "$DATA_DIR")"
mkdir -p "$stage/$name"
tar --exclude='*.tmp' --exclude='site.db' --exclude='site.db-*' -cf - -C "$DATA_DIR" . | tar -xf - -C "$stage/$name"
if [[ -f "$DATA_DIR/site.db" ]]; then
  node --disable-warning=ExperimentalWarning - "$DATA_DIR/site.db" "$stage/$name/site.db" <<'NODE'
    const [source, destination] = process.argv.slice(2);
    try {
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(source, { readOnly: true });
      db.prepare("VACUUM INTO ?").run(destination);
    } catch (error) {
      console.error("backup failed: couldn't copy the database:", error.message.replace(/[\r\n]+/g, " "));
      process.exitCode = 1;
    }
NODE
elif $nightly; then
  echo "backup failed: site.db is missing" >&2
  exit 1
fi
if [[ -s "$RECIPIENTS" ]]; then
  # the database's key goes along: the private key alone is enough to restore everything
  file="$file.age"
  partial="$(mktemp "$file.XXXXXXXX.part")"
  extra=()
  if [[ -f "$DATA_KEY" ]]; then extra=(-C "$(dirname "$DATA_KEY")" "$(basename "$DATA_KEY")"); fi
  tar -czf - -C "$stage" "$name" "${extra[@]}" | age -R "$RECIPIENTS" >"$partial"
else
  if [[ -f "$DATA_KEY" ]]; then echo "this backup isn't encrypted, so the database's key is not in it: keep a copy of $DATA_KEY elsewhere" >&2; fi
  partial="$(mktemp "$file.XXXXXXXX.part")"
  tar -czf "$partial" -C "$stage" "$name"
fi
chmod 600 "$partial"
mv "$partial" "$file"
partial=""
saved="A backup was saved on the server: $file"
step="removing old local backups"
find "$BACKUP_DIR" \( -name 'mafia-*.tar.gz' -o -name 'mafia-*.tar.gz.age' \) -mtime +"$KEEP_DAYS" -delete
echo "saved $file ($(du -h "$file" | cut -f1))"

if [[ -f "$DATA_DIR/site.db" ]] && ! remember_admins; then
  echo "could not refresh the backup email list" >&2
fi

step="listing Google Drive remotes"
# Read the whole list before grep can exit early and give rclone SIGPIPE under pipefail.
remotes=""
if command -v rclone >/dev/null && ! remotes="$(rclone listremotes)"; then
  echo "rclone couldn't list its remotes. The backup is kept on this server only." >&2
  if $nightly; then exit 1; fi
elif grep -Fxq -- "${REMOTE%%:*}:" <<< "$remotes"; then
  step="uploading the backup to Google Drive"
  rclone copy "$file" "$REMOTE"
  step="removing old backups from Google Drive"
  rclone delete "$REMOTE" --min-age "${KEEP_DAYS}d" --include 'mafia-*.tar.gz' --include 'mafia-*.tar.gz.age'
  echo "uploaded to $REMOTE"
else
  echo "Google Drive is not connected yet: the backup is kept on this server only"
fi
