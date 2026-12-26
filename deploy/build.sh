#!/usr/bin/env bash
# install.sh calls "pages <checkout>" before touching the app, then "runtime <app dir>".
# Only the successful build directory goes to stdout. The installer takes over its cleanup.
set -euo pipefail

APP_USER="${APP_USER:-mafia}"
NPM_BIN="$(command -v npm)"
ci=(ci --no-audit --no-fund --no-update-notifier --loglevel=error)

as_app() {
  ( cd "$dir" && runuser -u "$APP_USER" -- env HOME="$dir" ASTRO_TELEMETRY_DISABLED=1 "$NPM_BIN" "$@" ) >&2
}

for attempt in 1 2; do
  if [[ $attempt == 2 ]]; then echo "Retrying $1 once after a failed attempt" >&2; fi
  case "$1" in
    pages)
      dir="$(mktemp -d)"
      trap 'rm -rf "$dir"' EXIT
      cp -r "$2/site" "$2/astro.config.mjs" "$2/package.json" "$2/package-lock.json" "$dir/"
      chown -R "$APP_USER:$APP_USER" "$dir"
      if as_app "${ci[@]}" && as_app run build --silent; then
        if [[ -f "$dir/dist/index.html" ]]; then
          trap - EXIT
          echo "$dir"
          exit 0
        fi
        echo "The build did not produce dist/index.html" >&2
      fi
      rm -rf "$dir"
      trap - EXIT
      ;;
    runtime)
      dir="$2"
      if as_app "${ci[@]}" --omit=dev; then exit 0; fi
      ;;
    *) echo "usage: $0 pages <checkout> | runtime <app dir>" >&2; exit 1 ;;
  esac
done
echo "$1 failed after two attempts" >&2
exit 1
