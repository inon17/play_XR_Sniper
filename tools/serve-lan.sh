#!/usr/bin/env bash
# DUNEWATCH LAN launcher (Linux home server; also works in Git Bash on Windows).
# - Creates a self-signed HTTPS certificate for this machine's LAN IP (once; idempotent).
# - Runs read-only checks (port in use, firewall status) and prints hints.
# - Starts tools/serve-lan.py.
#
# Usage:
#   tools/serve-lan.sh [--port 8443] [--bind 0.0.0.0] [--lan-ip 192.168.x.y] [--new-cert] [--dry-run] [--cert-only]
# Nothing here changes the firewall or system config; it only prints suggested commands.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT=8443
BIND=0.0.0.0
LAN_IP=""
NEW_CERT=0
DRY_RUN=0
CERT_ONLY=0
CERT_DIR="$ROOT/.certs"
LOG_DIR="$ROOT/logs"
LOG_FILE="$LOG_DIR/serve-lan.log"

usage() { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:?}"; shift 2 ;;
    --bind) BIND="${2:?}"; shift 2 ;;
    --lan-ip) LAN_IP="${2:?}"; shift 2 ;;
    --new-cert) NEW_CERT=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --cert-only) CERT_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

case "$PORT" in ''|*[!0-9]*) echo "Bad --port" >&2; exit 1 ;; esac
if [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65535 ]; then
  echo "--port must be 1024-65535 (no root needed)" >&2; exit 1
fi

mkdir -p "$LOG_DIR"
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$LOG_FILE"; }
run() {
  if [ "$DRY_RUN" -eq 1 ]; then log "[dry-run] would run: $*"; else "$@"; fi
}

[ "$DRY_RUN" -eq 1 ] && log "DRY RUN: nothing will be created or started"

# --- tools ------------------------------------------------------------------
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
    PY="$c"; break
  fi
done
[ -n "$PY" ] || { log "ERROR: Python 3.8+ not found (Debian/Ubuntu: sudo apt install python3)"; exit 1; }
command -v openssl >/dev/null 2>&1 || { log "ERROR: openssl not found (Debian/Ubuntu: sudo apt install openssl)"; exit 1; }

# --- LAN IP -------------------------------------------------------------------
if [ -z "$LAN_IP" ]; then
  LAN_IP="$("$PY" -c 'import socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    s.connect(("192.0.2.1", 9)); print(s.getsockname()[0])
except OSError:
    pass' 2>/dev/null || true)"
fi
case "$LAN_IP" in
  ''|127.*|0.*|169.254.*) log "WARNING: could not detect a LAN IP; pass --lan-ip"; LAN_IP="" ;;
  *[!0-9.]*) log "ERROR: --lan-ip must be an IPv4 address"; exit 1 ;;
esac

# --- certificate (idempotent) -------------------------------------------------
CERT="$CERT_DIR/cert.pem"
KEY="$CERT_DIR/key.pem"
SAN="DNS:localhost,IP:127.0.0.1"
[ -n "$LAN_IP" ] && SAN="$SAN,IP:$LAN_IP"

need_cert=""
if [ "$NEW_CERT" -eq 1 ]; then need_cert="--new-cert given"
elif [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then need_cert="no certificate yet"
elif [ "$(cat "$CERT_DIR/san.txt" 2>/dev/null || true)" != "$SAN" ]; then need_cert="LAN IP changed"
elif ! openssl x509 -in "$CERT" -noout -checkend 604800 >/dev/null 2>&1; then need_cert="expires within 7 days"
fi

if [ -n "$need_cert" ]; then
  log "Creating certificate ($need_cert) for: $SAN"
  if [ "$DRY_RUN" -eq 0 ]; then
    mkdir -p "$CERT_DIR"
    chmod 700 "$CERT_DIR" 2>/dev/null || true
    cnf="$CERT_DIR/openssl.cnf"
    cat > "$cnf" <<EOF
[req]
prompt = no
distinguished_name = dn
x509_extensions = v3_leaf
[dn]
CN = DUNEWATCH LAN dev
[v3_leaf]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = $SAN
subjectKeyIdentifier = hash
EOF
    openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 \
      -config "$cnf" -keyout "$KEY.new" -out "$CERT.new" >>"$LOG_FILE" 2>&1 \
      || { log "ERROR: openssl failed (see $LOG_FILE)"; exit 1; }
    chmod 600 "$KEY.new" 2>/dev/null || true
    mv -f "$KEY.new" "$KEY"
    mv -f "$CERT.new" "$CERT"
    printf '%s' "$SAN" > "$CERT_DIR/san.txt"
    log "Certificate ready: $CERT (valid 825 days)"
  else
    log "[dry-run] would create $CERT and $KEY"
  fi
else
  log "Certificate OK for: $SAN"
fi

[ "$CERT_ONLY" -eq 1 ] && exit 0

# --- read-only checks -----------------------------------------------------------
case "$BIND" in
  127.*|localhost|::1) log "NOTE: bound to this machine only; the headset cannot connect. Use --bind 0.0.0.0" ;;
esac

if command -v ss >/dev/null 2>&1; then
  if ss -Htln "sport = :$PORT" 2>/dev/null | grep -q .; then
    log "ERROR: port $PORT is already in use:"
    ss -Htlnp "sport = :$PORT" 2>/dev/null | tee -a "$LOG_FILE" || true
    log "Stop the other copy (sudo systemctl stop dunewatch) or use --port"
    exit 1
  fi
fi

# Firewall hints (status reads may need sudo; we never change anything here).
if command -v ufw >/dev/null 2>&1; then
  st="$(ufw status 2>/dev/null | head -n 1 || true)"
  if [ -z "$st" ]; then
    log "Firewall: ufw installed (run 'sudo ufw status' to check it)"
  elif printf '%s' "$st" | grep -qi 'inactive'; then
    log "Firewall: ufw inactive"
  else
    log "Firewall: ufw active. If the headset cannot connect, allow the LAN only:"
    log "  sudo ufw allow from <your-LAN>/24 to any port $PORT proto tcp comment 'DUNEWATCH'"
    log "  rollback: sudo ufw delete allow from <your-LAN>/24 to any port $PORT proto tcp"
  fi
elif command -v firewall-cmd >/dev/null 2>&1; then
  if firewall-cmd --state >/dev/null 2>&1; then
    log "Firewall: firewalld running. If the headset cannot connect:"
    log "  sudo firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=<your-LAN>/24 port port=$PORT protocol=tcp accept' && sudo firewall-cmd --reload"
    log "  rollback: same command with --remove-rich-rule"
  fi
fi

# --- start --------------------------------------------------------------------------
args=(--bind "$BIND" --port "$PORT" --cert "$CERT" --key "$KEY" --log-dir "$LOG_DIR")
[ -n "$LAN_IP" ] && args+=(--lan-ip "$LAN_IP")
log "Starting server: $PY tools/serve-lan.py ${args[*]}"
if [ "$DRY_RUN" -eq 1 ]; then
  log "[dry-run] server not started"
  exit 0
fi
exec "$PY" "$ROOT/tools/serve-lan.py" "${args[@]}"
