#!/bin/bash
# SessionStart hook (.claude/settings.json), for Claude Code cloud sessions only. The setup script's
# result (cloud-setup.sh) is cached for about two days, so the packages can be missing or older than
# package-lock.json; this reinstalls them then and does nothing the rest of the time.
# What it prints goes into Claude's context, so it speaks only when the install fails.

[ "$CLAUDE_CODE_REMOTE" = true ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 0

# a copy of the lockfile the packages came from; npm ci clears node_modules, so a failed install drops it
installed=node_modules/.installed-lock.json
cmp -s package-lock.json "$installed" && exit 0
if npm ci --no-audit --no-fund >/dev/null 2>&1; then
  cp package-lock.json "$installed"
else
  echo "The npm packages are missing or out of date and 'npm ci' failed: run it before the tests or the server."
fi
exit 0
