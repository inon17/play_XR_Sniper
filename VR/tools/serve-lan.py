#!/usr/bin/env python3
"""DUNEWATCH LAN server: serves the game over HTTPS so a Quest headset on the
home network can use WebXR (browsers only allow WebXR on secure origins).

Stdlib only, Python 3.8+. Serves ONLY index.html and files under src/.
Also accepts small client log posts at POST /__log (written to logs/client.log).

Usage (normally started by serve-lan.sh):
  python3 tools/serve-lan.py --bind 0.0.0.0 --port 8443
"""
import argparse
import logging
import logging.handlers
import os
import re
import socket
import ssl
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.realpath(os.path.join(ROOT, "src"))
INDEX = os.path.join(ROOT, "index.html")

TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".mp3": "audio/mpeg",
    ".glb": "model/gltf-binary",
    ".bin": "application/octet-stream",
    ".woff2": "font/woff2",
}

MAX_BODY = 8192
MAX_LINES = 20
MAX_LINE = 1000
LOG_BYTES = 5 * 1024 * 1024
RATE = 5.0      # log posts per second per IP (refill)
BURST = 60.0    # bucket size
MAX_IPS = 4096

BAD_CHARS = re.compile(
    "[\x00-\x08\x0b-\x1f\x7f-\x9f؜​-‏ -‮⁠-⁩﻿]"
)

server_log = logging.getLogger("server")
client_log = logging.getLogger("client")
console = logging.getLogger("console")

_buckets = {}
_bucket_lock = threading.Lock()


def clean(line):
    """Make a client-supplied line safe for a log file and a terminal."""
    line = line.replace("\t", " ")
    line = BAD_CHARS.sub("?", line)
    return line[:MAX_LINE]


def allow(ip):
    """Token bucket per client IP."""
    now = time.monotonic()
    with _bucket_lock:
        tokens, last = _buckets.get(ip, (BURST, now))
        tokens = min(BURST, tokens + (now - last) * RATE)
        if tokens < 1:
            _buckets[ip] = (tokens, now)
            return False
        if ip not in _buckets and len(_buckets) >= MAX_IPS:
            _buckets.clear()
        _buckets[ip] = (tokens - 1, now)
        return True


def resolve(raw_path):
    """Map a URL path to a file, or None. Allowlist: /, /index.html, /src/<file>."""
    path = unquote(urlsplit(raw_path).path)
    if path in ("/", "/index.html"):
        return INDEX if os.path.isfile(INDEX) else None
    if not path.startswith("/src/"):
        return None
    parts = path[len("/src/"):].split("/")
    for p in parts:
        if not p or p.startswith(".") or any(c in p for c in ("\\", ":", "\x00")):
            return None
    ext = os.path.splitext(parts[-1])[1].lower()
    if ext not in TYPES:
        return None
    full = os.path.realpath(os.path.join(SRC, *parts))
    try:
        if os.path.normcase(os.path.commonpath([full, SRC])) != os.path.normcase(SRC):
            return None
    except ValueError:
        return None
    return full if os.path.isfile(full) else None


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"
    request_queue_size = 32

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        # Skip HTTPServer.server_bind's getfqdn() (slow reverse DNS on some LANs).
        socket_server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        ip = client_address[0] if client_address else "?"
        benign = (ConnectionError, TimeoutError, socket.timeout,
                  ssl.SSLEOFError, ssl.SSLZeroReturnError)
        msg = "%s: %s" % (type(exc).__name__, exc)
        if isinstance(exc, benign):
            server_log.info("conn %s %s", ip, msg)
            return
        if "CERTIFICATE_UNKNOWN" in msg or "UNKNOWN_CA" in msg:
            server_log.info("tls %s %s", ip, msg)
            console.info("tls %s: certificate not accepted yet (normal until the "
                         "browser accepts it: Advanced > Proceed)", ip)
            return
        server_log.warning("error %s %s", ip, msg)
        console.warning("error %s: %s", ip, msg[:200])


def socket_server_bind(srv):
    import socketserver
    socketserver.TCPServer.server_bind(srv)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "dunewatch-lan"
    sys_version = ""
    timeout = 20

    def version_string(self):
        return self.server_version

    def setup(self):
        self.request.settimeout(self.timeout)
        self.request.do_handshake()
        super().setup()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def do_GET(self):
        self.serve_static(True)

    def do_HEAD(self):
        self.serve_static(False)

    def do_POST(self):
        if urlsplit(self.path).path == "/__log":
            self.receive_log()
        else:
            self.fail(404)

    def fail(self, code):
        self.close_connection = True
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def serve_static(self, body):
        f = resolve(self.path)
        if not f:
            self.fail(404)
            return
        ext = os.path.splitext(f)[1].lower()
        ctype = "text/html; charset=utf-8" if f == INDEX else TYPES[ext]
        with open(f, "rb") as fh:
            data = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if body:
            self.wfile.write(data)

    def receive_log(self):
        origin = self.headers.get("Origin")
        host = self.headers.get("Host", "")
        if origin is not None and origin != "https://" + host:
            self.fail(403)
            return
        if self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length") is None:
            self.fail(411)
            return
        cl = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"\d{1,6}", cl):
            self.fail(400)
            return
        n = int(cl)
        if n > MAX_BODY:
            self.fail(413)
            return
        ip = self.client_address[0]
        if not allow(ip):
            self.fail(429)
            return
        text = self.rfile.read(n).decode("utf-8", "replace")
        for line in text.split("\n")[:MAX_LINES]:
            line = clean(line)
            if not line:
                continue
            client_log.info("%s %s", ip, line)
            short = line if len(line) <= 160 else line[:160] + "..."
            console.info("client %s: %s", ip, short)
        self.send_response(204)
        self.end_headers()

    def log_request(self, code="-", size="-"):
        if self.command == "POST" and str(code) == "204":
            return
        line = "%s %s %s %s" % (self.client_address[0], self.command,
                                clean(self.path[:300]), code)
        server_log.info(line)
        c = int(code) if str(code).isdigit() else 0
        if c >= 400 or urlsplit(self.path).path in ("/", "/index.html"):
            console.info(line)

    def log_message(self, fmt, *args):
        msg = clean(fmt % args)
        if "Request timed out" in msg:
            server_log.info("%s %s", self.client_address[0], msg)
            return
        server_log.warning("%s %s", self.client_address[0], msg)


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))  # TEST-NET address: nothing is sent
        ip = s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()
    if ip.startswith(("0.", "127.", "169.254.")):
        return None
    return ip


def setup_logging(log_dir):
    os.makedirs(log_dir, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(message)s")
    for name, fname in (("server", "server.log"), ("client", "client.log")):
        h = logging.handlers.RotatingFileHandler(
            os.path.join(log_dir, fname), maxBytes=LOG_BYTES, backupCount=1,
            encoding="utf-8")
        h.setFormatter(fmt)
        lg = logging.getLogger(name)
        lg.addHandler(h)
        lg.setLevel(logging.INFO)
        lg.propagate = False
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    ch = logging.StreamHandler(sys.stdout)
    ch.setFormatter(logging.Formatter("%(asctime)s %(message)s", "%H:%M:%S"))
    console.addHandler(ch)
    console.setLevel(logging.INFO)
    console.propagate = False


def main():
    ap = argparse.ArgumentParser(description="DUNEWATCH HTTPS server for the home LAN")
    ap.add_argument("--bind", default="127.0.0.1",
                    help="address to listen on (0.0.0.0 = whole LAN; default 127.0.0.1)")
    ap.add_argument("--port", type=int, default=8443)
    ap.add_argument("--cert", default=os.path.join(ROOT, ".certs", "cert.pem"))
    ap.add_argument("--key", default=os.path.join(ROOT, ".certs", "key.pem"))
    ap.add_argument("--log-dir", default=os.path.join(ROOT, "logs"))
    ap.add_argument("--lan-ip", default=None, help="LAN address to show in the banner")
    a = ap.parse_args()

    if not (os.path.isfile(a.cert) and os.path.isfile(a.key)):
        print("No certificate found (%s). Run tools/serve-lan.sh first, "
              "or pass --cert and --key." % a.cert, file=sys.stderr)
        return 2

    setup_logging(a.log_dir)

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(a.cert, a.key)

    try:
        httpd = Server((a.bind, a.port), Handler)
    except OSError as e:
        code = e.errno if e.errno is not None else getattr(e, "winerror", None)
        if code in (98, 48, 10048):
            hint = "port %d is already in use (another copy running?)" % a.port
        elif code in (13, 10013):
            hint = ("permission refused for port %d (on Windows it may be a reserved "
                    "range: netsh interface ipv4 show excludedportrange protocol=tcp)" % a.port)
        elif code in (99, 10049):
            hint = "address %s does not belong to this machine" % a.bind
        else:
            hint = str(e)
        print("Cannot listen on %s:%d: %s" % (a.bind, a.port, hint), file=sys.stderr)
        return 3
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True,
                                   do_handshake_on_connect=False)

    ip = a.lan_ip or lan_ip()
    print("DUNEWATCH LAN server")
    print("  this machine : https://localhost:%d/" % a.port)
    if a.bind not in ("127.0.0.1", "localhost", "::1") and ip:
        print("  headset/LAN  : https://%s:%d/" % (ip, a.port))
    elif a.bind in ("127.0.0.1", "localhost", "::1"):
        print("  (bound to this machine only; use --bind 0.0.0.0 for the headset)")
    print("  First visit shows a certificate warning: Advanced > Proceed.")
    print("  Logs: %s   Stop: Ctrl+C" % a.log_dir)
    server_log.info("start bind=%s port=%d", a.bind, a.port)
    sys.stdout.flush()
    try:
        httpd.serve_forever(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        server_log.info("stop")
    print("Stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
