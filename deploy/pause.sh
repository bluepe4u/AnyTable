# Sourced by encryption.sh and restore.sh: nothing else may start or replace the site while its data
# is being changed. The watchdog would start it as soon as it doesn't answer, an update would too.
# What was running before goes on again when the script ends, however it ends.
paused=()
resume() { if (( ${#paused[@]} )); then systemctl start "${paused[@]}"; paused=(); fi; }
pause() {
  local unit
  if [[ "$(systemctl is-active "$SERVICE-update.service" || true)" == activating ]]; then
    echo "The site is being updated right now. Try again in a few minutes." >&2
    exit 1
  fi
  for unit in "$SERVICE-update.timer" "$SERVICE-watchdog.timer" "$SERVICE-backup.timer"; do
    if [[ "$(systemctl is-active "$unit" || true)" == active ]]; then
      paused+=("$unit")
      systemctl stop "$unit"
    fi
  done
  # one that is between its two looks at the site
  if [[ "$(systemctl is-active "$SERVICE-watchdog.service" || true)" == activating ]]; then systemctl stop "$SERVICE-watchdog.service"; fi
}
