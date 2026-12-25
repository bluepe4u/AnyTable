#!/bin/bash
# Setup script for the Claude Code cloud environment: paste it into the environment's "Setup script"
# field at claude.ai/code. It runs as root after the clone and before Claude starts, and the result
# is cached for about two days. Node 22, Chrome, Redis and gh are already in the image, so only the
# npm packages are missing. No environment variables are needed to run the app or the tests.
#
# It always exits 0: a session without packages can still run `npm ci`, one that didn't start can't.

# the folder the script starts in isn't documented, so look for the clone
repo=
for dir in "$PWD" "$PWD"/* "$HOME"/* /home/*/* /workspace/*; do
  if grep -qs '"name": "mafia-game"' "$dir/package.json"; then repo=$dir; break; fi
done
if [ -z "$repo" ]; then
  echo "cloud-setup: no MafiaGame clone found from $PWD; run 'npm ci' in the session" >&2
  exit 0
fi

cd "$repo" || exit 0
echo "cloud-setup: $repo, node $(node -v)"
node -e "require('node:sqlite')" 2>/dev/null \
  || echo "cloud-setup: this Node has no node:sqlite; use /opt/node24/bin" >&2
npm ci --no-audit --no-fund || echo "cloud-setup: npm ci failed; run it again in the session" >&2
exit 0
