# Sourced by encryption.sh and restore.sh: nothing else may start, replace or back up the site while
# its data and key are being changed. The watchdog would start it as soon as it doesn't answer, an
# update would too, and a backup could pack old data with a new key.
# What was running before goes on again when the script ends, however it ends.
paused=()
resume() { if (( ${#paused[@]} )); then systemctl start "${paused[@]}"; paused=(); fi; }
running() { [[ "$(systemctl is-active "$1" || true)" == "$2" ]]; }
pause() {
  local unit
  for unit in update watchdog backup; do
    if running "$SERVICE-$unit.timer" active; then
      paused+=("$SERVICE-$unit.timer")
      systemctl stop "$SERVICE-$unit.timer"
    fi
  done
  # with the timers stopped nothing new begins; what began before has to end first
  for unit in update backup; do
    if running "$SERVICE-$unit.service" activating; then
      echo "The site's $unit is running right now. Nothing was changed; try again in a few minutes." >&2
      exit 1
    fi
  done
  if running "$SERVICE-watchdog.service" activating; then systemctl stop "$SERVICE-watchdog.service"; fi
}
