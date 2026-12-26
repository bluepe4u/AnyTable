#!/usr/bin/env bash
# Install or update the Mafia game on an Ubuntu VPS (22.04 / 24.04).
#
#   sudo ./deploy/install.sh                  # serve on http://<server-ip>:3000
#   sudo ./deploy/install.sh mafia.example.com  # serve on https://mafia.example.com (auto TLS via Caddy)
#   sudo ./deploy/install.sh example.com www.example.com  # several domains: the first is the main one
#
# Run it from a checkout of the repo. Re-running after `git pull` updates the app in place.
# Env overrides: PORT (default 3000), APP_DIR (default /opt/mafia), NODE_MAJOR (default 22).
# AUTO_UPDATE=1 also turns on automatic updates from main (deploy/auto-update.sh); later runs keep them.
set -euo pipefail

DOMAINS=("$@")
DOMAIN="${1:-}"
PORT="${PORT:-3000}"
APP_DIR="${APP_DIR:-/opt/mafia}"
APP_USER="mafia"
SERVICE="mafia"
NODE_MAJOR="${NODE_MAJOR:-22}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root (sudo $0 $*)"
[[ -f "$SRC_DIR/server.js" ]] || die "can't find server.js in $SRC_DIR — run this from the repo checkout"
command -v apt-get >/dev/null || die "this script expects Ubuntu/Debian (apt-get)"
for d in "${DOMAINS[@]}"; do [[ "$d" =~ ^[A-Za-z0-9.-]+$ ]] || die "invalid domain: $d"; done
SITE_ADDRESSES="$(IFS=,; echo "${DOMAINS[*]}" | sed 's/,/, /g')"

export DEBIAN_FRONTEND=noninteractive

# --- Node.js -----------------------------------------------------------------
# building the pages (Astro) needs Node 22.23.4 or newer
node_ok() { command -v node >/dev/null && node -e 'const [a, b, c] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && (b > 23 || (b === 23 && c >= 4))) ? 0 : 1)'; }
if ! node_ok; then
  log "Installing Node.js ${NODE_MAJOR}.x (NodeSource)"
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs
  hash -r
  node_ok || die "Node.js 22.23.4 or newer is needed, but $(command -v node) is $(node -v)"
else
  log "Node.js $(node -v) already installed"
fi
NODE_BIN="$(command -v node)"
# Keep helpers run by root outside the app user's directory, even with automatic updates off.
UPDATE_DIR="/usr/local/lib/${SERVICE}-update"
install -d -m 0755 "$UPDATE_DIR"
install -m 0755 "$SRC_DIR/deploy/build.sh" "$UPDATE_DIR/"

# --- Pages -------------------------------------------------------------------
# Built in a temporary folder before the installed app is touched: if this fails, the running
# version stays as it is.
log "Building the pages"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
BUILD_DIR="$(APP_USER="$APP_USER" "$UPDATE_DIR/build.sh" pages "$SRC_DIR")"
trap 'rm -rf "$BUILD_DIR"' EXIT

# --- App files ---------------------------------------------------------------
log "Installing app to $APP_DIR"
install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
if [[ "$SRC_DIR" != "$APP_DIR" ]]; then
  # copy only what the app needs at runtime
  rm -rf "$APP_DIR/public" "$APP_DIR/src" "$APP_DIR/deploy" "$APP_DIR/content"
  cp -r "$SRC_DIR/public" "$SRC_DIR/src" "$SRC_DIR/deploy" "$SRC_DIR/content" "$APP_DIR/"
  cp "$SRC_DIR/server.js" "$SRC_DIR/package.json" "$SRC_DIR/package-lock.json" "$APP_DIR/"
fi
rm -rf "$APP_DIR/dist"
cp -r "$BUILD_DIR/dist" "$APP_DIR/dist"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
APP_USER="$APP_USER" "$UPDATE_DIR/build.sh" runtime "$APP_DIR"

# --- Secrets (not in git): /etc/mafia.env --------------------------------------
# TURN_SECRET / TURN_HOST: the voice relay. Add ANTHROPIC_API_KEY=... here yourself to turn on
# the AI read of Mafia games with voice transcripts (then: systemctl restart mafia).
ENV_FILE="/etc/${SERVICE}.env"
if [[ ! -f $ENV_FILE ]]; then
  ( umask 077; printf '# Secrets for the %s service (kept out of git)\n' "$SERVICE" > "$ENV_FILE" )
fi
grep -q '^TURN_SECRET=' "$ENV_FILE" || echo "TURN_SECRET=$(openssl rand -hex 32)" >> "$ENV_FILE"
if [[ -n "$DOMAIN" ]] && ! grep -q '^TURN_HOST=' "$ENV_FILE"; then echo "TURN_HOST=$DOMAIN" >> "$ENV_FILE"; fi
chmod 600 "$ENV_FILE"

# --- Redis: rate limits and email links (local only) ---------------------------
log "Installing Redis (localhost only)"
command -v redis-server >/dev/null || apt-get install -y -qq redis-server >/dev/null
if [[ -f /etc/redis/redis.conf ]]; then
  sed -i 's/^#\? *bind .*/bind 127.0.0.1 -::1/; s/^#\? *protected-mode .*/protected-mode yes/' /etc/redis/redis.conf
  grep -q '^maxmemory ' /etc/redis/redis.conf || printf 'maxmemory 128mb\nmaxmemory-policy volatile-lru\n' >> /etc/redis/redis.conf
fi
systemctl enable redis-server >/dev/null 2>&1 || true
systemctl restart redis-server
grep -q '^REDIS_URL=' "$ENV_FILE" || echo "REDIS_URL=redis://127.0.0.1:6379" >> "$ENV_FILE"
# links in emails go to the real address; SMTP_URL / MAIL_FROM are added by hand (see README)
if [[ -n "$DOMAIN" ]] && ! grep -q '^PUBLIC_URL=' "$ENV_FILE"; then echo "PUBLIC_URL=https://$DOMAIN" >> "$ENV_FILE"; fi

# --- systemd service ---------------------------------------------------------
# Behind Caddy the app only listens on localhost; without a domain it is exposed directly.
if [[ -n "$DOMAIN" ]]; then BIND=127.0.0.1; else BIND=0.0.0.0; fi
log "Writing systemd service ($SERVICE) on $BIND:$PORT"
cat > "/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=Mafia game server
After=network.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=HOST=$BIND
Environment=DATA_DIR=/var/lib/$SERVICE
EnvironmentFile=-$ENV_FILE
StateDirectory=$SERVICE
ExecStart=$NODE_BIN $APP_DIR/server.js
Restart=on-failure
RestartSec=2
# hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"

# --- Nightly backup ------------------------------------------------------------
# A dated archive of /var/lib/$SERVICE every night at 04:00, kept 14 days, and copied to
# Google Drive once connected (deploy/connect-gdrive.sh, run from your own computer).
log "Scheduling the nightly backup"
command -v rclone >/dev/null || apt-get install -y -qq rclone >/dev/null || echo "(rclone not installed: backups stay on this server)"
install -m 0755 "$SRC_DIR/deploy/backup.sh" "$SRC_DIR/deploy/update-tools.js" "$UPDATE_DIR/"
cat > "/etc/systemd/system/${SERVICE}-backup.service" <<EOF
[Unit]
Description=Back up the $SERVICE game data

[Service]
Type=oneshot
Environment=DATA_DIR=/var/lib/$SERVICE
Environment=APP_DIR=$APP_DIR
Environment=APP_USER=$APP_USER
ExecStart=$UPDATE_DIR/backup.sh --nightly
EOF
cat > "/etc/systemd/system/${SERVICE}-backup.timer" <<EOF
[Unit]
Description=Nightly backup of the $SERVICE game data

[Timer]
OnCalendar=*-*-* 04:00
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now "${SERVICE}-backup.timer" >/dev/null

# --- Watchdog ------------------------------------------------------------------
# systemd restarts the app when it crashes; this restarts it when it hangs (no answer on /health)
log "Scheduling the health watchdog"
cat > "/etc/systemd/system/${SERVICE}-watchdog.service" <<EOF
[Unit]
Description=Restart $SERVICE if it stops answering

[Service]
Type=oneshot
Environment=PORT=$PORT
Environment=SERVICE=$SERVICE
ExecStart=$APP_DIR/deploy/watchdog.sh
EOF
cat > "/etc/systemd/system/${SERVICE}-watchdog.timer" <<EOF
[Unit]
Description=Check $SERVICE every two minutes

[Timer]
OnBootSec=3min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now "${SERVICE}-watchdog.timer" >/dev/null

# --- Automatic updates (opt-in) -------------------------------------------------
# Every five minutes: if main has a new commit, test it and install it. The scripts run as root, so
# they live outside $APP_DIR, which belongs to the app user.
if [[ "${AUTO_UPDATE:-}" == 1 || -f "/etc/systemd/system/${SERVICE}-update.timer" ]]; then
  log "Scheduling automatic updates from main"
  install -m 0755 "$SRC_DIR/deploy/auto-update.sh" "$UPDATE_DIR/"
  cat > "/etc/systemd/system/${SERVICE}-update.service" <<EOF
[Unit]
Description=Update $SERVICE to the newest main
After=network-online.target

[Service]
Type=oneshot
TimeoutStartSec=30min
Environment=HOME=/root
Environment=PORT=$PORT
Environment=SERVICE=$SERVICE
Environment=APP_DIR=$APP_DIR
Environment=SRC_DIR=$SRC_DIR
ExecStart=$UPDATE_DIR/auto-update.sh ${DOMAINS[*]}
EOF
  cat > "/etc/systemd/system/${SERVICE}-update.timer" <<EOF
[Unit]
Description=Check for a new version of $SERVICE every five minutes

[Timer]
OnBootSec=5min
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now "${SERVICE}-update.timer" >/dev/null
fi

# --- Caddy (HTTPS) -----------------------------------------------------------
if [[ -n "$DOMAIN" ]]; then
  if ! command -v caddy >/dev/null; then
    log "Installing Caddy"
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl gnupg
    curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
      | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
      > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy
  fi
  log "Configuring Caddy for https://$SITE_ADDRESSES"
  install -d /etc/caddy/conf.d
  cat > /etc/caddy/conf.d/mafia.caddy <<EOF
$SITE_ADDRESSES {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
}
EOF
  CADDYFILE=/etc/caddy/Caddyfile
  if [[ ! -f $CADDYFILE ]] || grep -q '/usr/share/caddy' "$CADDYFILE"; then
    # stock Caddyfile (placeholder page on :80) — replace it so it doesn't grab port 80
    [[ -f $CADDYFILE ]] && cp "$CADDYFILE" "$CADDYFILE.orig"
    echo 'import /etc/caddy/conf.d/*.caddy' > "$CADDYFILE"
  elif ! grep -q 'import /etc/caddy/conf.d/\*.caddy' "$CADDYFILE"; then
    # existing custom config: keep it and add our site alongside
    printf '\nimport /etc/caddy/conf.d/*.caddy\n' >> "$CADDYFILE"
  fi
  if ! out="$(caddy validate --config "$CADDYFILE" --adapter caddyfile 2>&1)"; then
    echo "$out" >&2
    die "Caddy config is invalid — see above"
  fi
  systemctl enable caddy >/dev/null
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
fi

# --- Voice relay (TURN) ---------------------------------------------------------
# Voice chat is browser to browser; some home and mobile networks need a relay in between.
if [[ -n "$DOMAIN" ]]; then
  log "Configuring the voice relay (coturn)"
  command -v turnserver >/dev/null || apt-get install -y -qq coturn >/dev/null
  TURN_SECRET="$(grep '^TURN_SECRET=' "$ENV_FILE" | cut -d= -f2)"
  cat > /etc/turnserver.conf <<EOF
# Written by deploy/install.sh: a TURN relay for the game's voice chat only
listening-port=3478
fingerprint
use-auth-secret
static-auth-secret=$TURN_SECRET
realm=$DOMAIN
min-port=49160
max-port=50359
# one port per relayed link: a browser asks for up to four per person it talks to, and Mafia seats twelve
total-quota=1200
user-quota=60
no-tcp-relay
no-multicast-peers
no-cli
no-tlsv1
no-tlsv1_1
# never relay into private networks (or this server itself)
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
syslog
EOF
  chmod 640 /etc/turnserver.conf
  chgrp turnserver /etc/turnserver.conf 2>/dev/null || true
  [[ -f /etc/default/coturn ]] && sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn
  systemctl enable coturn >/dev/null 2>&1
  systemctl restart coturn
fi

# --- Firewall ----------------------------------------------------------------
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  log "Opening firewall ports (ufw)"
  if [[ -n "$DOMAIN" ]]; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
    ufw allow 3478/udp >/dev/null; ufw allow 3478/tcp >/dev/null; ufw allow 49160:50359/udp >/dev/null
  else ufw allow "$PORT/tcp" >/dev/null; fi
fi

# --- Check -------------------------------------------------------------------
log "Waiting for the app to come up"
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    if [[ -n "$DOMAIN" ]]; then
      URL="https://$DOMAIN"
      echo "Make sure the DNS A records for $SITE_ADDRESSES point to this server; Caddy fetches certificates on first request."
    else
      URL="http://$(hostname -I | awk '{print $1}'):$PORT"
    fi
    # tell the updater which version is installed
    if [[ -f "/etc/systemd/system/${SERVICE}-update.timer" ]] && sha="$(git -C "$SRC_DIR" rev-parse HEAD 2>/dev/null)"; then
      install -d -m 0700 "/var/lib/${SERVICE}-update"
      echo "$sha" > "/var/lib/${SERVICE}-update/deployed"
    fi
    log "Done. Mafia is running at $URL"
    echo "Logs:    journalctl -u $SERVICE -f"
    echo "Restart: systemctl restart $SERVICE   (games in progress are saved and resume)"
    echo "Backups: $APP_DIR/deploy/backup.sh (now) · deploy/restore.sh (put one back) · nightly at 04:00"
    exit 0
  fi
  sleep 0.5
done
systemctl status "$SERVICE" --no-pager || true
die "the app did not answer on port $PORT — see: journalctl -u $SERVICE -n 50"
