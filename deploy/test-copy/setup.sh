#!/usr/bin/env bash
# A private test copy of the site on the same server, with bots to play against (see README.md here).
#
#   sudo ./deploy/test-copy/setup.sh houseruled.com   # set up or update it, and print its link
#   sudo ./deploy/test-copy/setup.sh stop             # take it down until the next setup
#   sudo ./deploy/test-copy/setup.sh remove           # take it down and delete its accounts and games
#
# It runs the live site's code from /opt/mafia with accounts and games of its own, and restarts
# with the site, so it is always the same version. Nothing of the live site is changed.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/mafia}"
APP_USER=mafia
NAME=mafia-test
BOTS=mafia-test-bots
BOTS_DIR=/opt/mafia-test-bots     # not in $APP_DIR: every update of the site replaces that folder
LOCAL_PORT=3100
PUBLIC_PORT=8443
KEY_FILE=/etc/$NAME.key
CADDY_FILE=/etc/caddy/conf.d/$NAME.caddy
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { echo "Error: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "run as root"
ufw_on() { command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; }

take_down() {
  systemctl disable --now "$BOTS" "$NAME" 2>/dev/null || true
  if [[ -f $CADDY_FILE ]]; then rm -f "$CADDY_FILE"; systemctl reload caddy; fi
  if ufw_on; then ufw delete allow "$PUBLIC_PORT/tcp" >/dev/null || true; fi
}

case "${1:-}" in
  stop) take_down; echo "The test copy is off."; exit 0 ;;
  remove)
    take_down
    rm -f "/etc/systemd/system/$NAME.service" "/etc/systemd/system/$BOTS.service" "$KEY_FILE"
    systemctl daemon-reload
    rm -rf "/var/lib/$NAME" "/var/lib/$BOTS" "$BOTS_DIR"
    echo "The test copy is gone."; exit 0 ;;
  *.*) DOMAIN="$1" ;;
  *) die "usage: $0 <domain> | stop | remove" ;;
esac
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "invalid domain: $DOMAIN"
[[ -f "$APP_DIR/server.js" && -f "$APP_DIR/dist/index.html" ]] || die "the site is not installed in $APP_DIR"
[[ -d /etc/caddy/conf.d ]] || die "Caddy is not set up by install.sh here"
if ! systemctl is-active -q "$NAME" && ss -ltnH "( sport = :$LOCAL_PORT or sport = :$PUBLIC_PORT )" | grep -q .; then
  [[ -f $CADDY_FILE ]] || die "port $LOCAL_PORT or $PUBLIC_PORT is already in use"
fi
NODE_BIN="$(command -v node)"

install -d -m 755 "$BOTS_DIR"
install -m 644 "$HERE"/{bots,socket}.js "$HERE/../../src/bots/moves.js" "$BOTS_DIR/"

# No EnvironmentFile: the copy gets none of the site's secrets, sends no mail and shares no Redis.
cat > "/etc/systemd/system/$NAME.service" <<UNIT
[Unit]
Description=Private test copy of the game site
After=network.target mafia.service
PartOf=mafia.service

[Service]
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production PORT=$LOCAL_PORT HOST=127.0.0.1 DATA_DIR=/var/lib/$NAME
StateDirectory=$NAME
StateDirectoryMode=0700
ExecStart=$NODE_BIN $APP_DIR/server.js
Restart=on-failure
RestartSec=2
MemoryMax=512M
CPUWeight=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
InaccessiblePaths=/var/lib/mafia

[Install]
WantedBy=multi-user.target
UNIT
cat > "/etc/systemd/system/$BOTS.service" <<UNIT
[Unit]
Description=Bots on the private test copy
After=$NAME.service
Wants=$NAME.service

[Service]
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$BOTS_DIR
Environment=TEST_URL=http://127.0.0.1:$LOCAL_PORT DATA_DIR=/var/lib/$NAME STATE_DIR=/var/lib/$BOTS
StateDirectory=$BOTS
StateDirectoryMode=0700
ExecStart=$NODE_BIN $BOTS_DIR/bots.js
Restart=always
RestartSec=5
MemoryMax=256M
CPUWeight=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
InaccessiblePaths=/var/lib/mafia

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "$NAME" "$BOTS" >/dev/null 2>&1
systemctl restart "$NAME"
for _ in $(seq 1 20); do curl -fsS "http://127.0.0.1:$LOCAL_PORT/health" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS "http://127.0.0.1:$LOCAL_PORT/health" >/dev/null || die "the test copy did not start: journalctl -u $NAME"
systemctl restart "$BOTS"

# Only a browser that opened the link once gets in: the link's key becomes a cookie.
[[ -s $KEY_FILE ]] || ( umask 077; openssl rand -hex 16 > "$KEY_FILE" )
KEY="$(cat "$KEY_FILE")"
( umask 077; cat > "$CADDY_FILE" <<CADDY
https://$DOMAIN:$PUBLIC_PORT {
	encode gzip
	header X-Robots-Tag noindex
	@link query key=$KEY
	handle @link {
		header Set-Cookie "testcopy=$KEY; Path=/; Max-Age=7776000; Secure; HttpOnly; SameSite=Lax"
		redir * / 302
	}
	@inside header_regexp Cookie (^|;\s*)testcopy=$KEY(;|\$)
	handle @inside {
		reverse_proxy 127.0.0.1:$LOCAL_PORT
	}
	handle {
		respond "This is a private test page." 403
	}
}
CADDY
)
chgrp caddy "$CADDY_FILE" && chmod 640 "$CADDY_FILE"
if ! out="$(caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1)"; then
  rm -f "$CADDY_FILE"
  echo "$out" >&2
  die "the Caddy settings were not accepted; they were taken out again and the site is untouched"
fi
systemctl reload caddy
if ufw_on; then ufw allow "$PUBLIC_PORT/tcp" >/dev/null; fi

echo "The test copy is on. Open this link on the device to test with, and keep it private:"
echo "https://$DOMAIN:$PUBLIC_PORT/?key=$KEY"
