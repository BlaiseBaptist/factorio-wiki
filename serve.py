#!/usr/bin/env python3
"""Static server for the generated Factorio wiki (safe to expose through Tailscale Funnel).

GET/HEAD only; no directory listings; no dotfiles; never follows paths outside the site root;
custom 404 page; conservative security headers. Default port 8749, root build/site.
"""
import http.server, io, os, re, sys, urllib.parse
from pathlib import Path

def parse_config(argv=None):
    """Parse CLI args and env for port, site root, bind host, and dev-server mode."""
    argv = list(sys.argv[1:] if argv is None else argv)
    flags = {a for a in argv if a in ("--dev", "--prod")}
    pos = [a for a in argv if a not in ("--dev", "--prod")]
    port = int(pos[0]) if len(pos) > 0 else 8749
    root = Path(pos[1] if len(pos) > 1 else Path(__file__).parent / "build" / "site").resolve()
    host = pos[2] if len(pos) > 2 else os.environ.get("BIND_HOST", "127.0.0.1")
    env = os.environ.get("WIKI_DEV", os.environ.get("DEV", "")).strip().lower()
    if "--prod" in flags or env in ("0", "false", "no", "off"):
        dev = False
    elif "--dev" in flags or env in ("1", "true", "yes", "on"):
        dev = True
    else:
        dev = port != 8749 or host != "127.0.0.1"
    return root, port, host, dev


ROOT, PORT, HOST, DEV = parse_config()

DEV_CSS = """
:root{--bg:#171124;--panel:#221836;--panel2:#2d2047;--line:#4b3770;--fg:#efe9fa;--muted:#b3a3ce;--accent:#cc9eff;--accent2:#ad70ff;--link:#d4adff}
body{background:radial-gradient(circle at top center,#271847 0%,var(--bg) 520px)}
header.top{background:#150d26ee;border-bottom:2px solid var(--accent);box-shadow:0 2px 18px #8c52ff38}
.brand::after{content:"DEV";font-size:.66rem;line-height:1;letter-spacing:.08em;padding:.22em .5em;border-radius:99px;background:#552b96;border:1px solid #d4b2ff;color:#f7f0ff;font-weight:700}
footer{background:#130d20}
pre{background:#120c1f}:not(pre)>code,.tag{background:#2f224a}
.bigicon,.sres img{background:#120d1f}.sline{border-bottom-color:#382957}
.btn:hover{background:#3a275e}
.calc select,.calc input,.calc button,.tpick,.rate-box,.seg,.flow-wrap,.bp textarea,.bpv-in textarea,.pop-search input{background:#130d21}
.tpick:hover,.tpick:focus-visible{background:#1e1533}.tpick .tpic{background:#0f0a1a}
.rate-box .step,ul.ctree .bstep button{background:#1f1636;border-color:var(--line)}
.rate-box .step:hover,ul.ctree .bstep button:hover:not(:disabled){background:#322452}
.setup{background:linear-gradient(180deg,#271b40,#1c132e)}.setup-opts{border-top-color:#3d2c60}
.seg button.on,.pop-item.cur,.da.on,.sortable-res.on{background:#3f2666;border-color:#9361e8;box-shadow:inset 0 0 0 1px #9361e8}
.pop-item.first{box-shadow:inset 0 0 0 1px #9361e8}
.pop{background:#1e1533;border-color:#573f85}.pop-item{background:#2b1f45}
.switch .track{background:#3f2e61}.switch input:checked+.track{background:#8b5cf6}.switch input:checked+.track::after{background:#f5ecff}
.calcbtn,.calcchip,.bp-btn,.bp-actions button,.bp-actions a,.bpv-file,.bpv-cact button{background:#31214f;border-color:#7c52c9}
.calcbtn:hover,.calcchip:hover,.bp-btn:hover,.bp-actions button:hover,.bp-actions a:hover{background:#432c6b}
.bp-prev{background-color:#110b1f;background-image:repeating-linear-gradient(0deg,#251940 0 1px,transparent 1px 14px),repeating-linear-gradient(90deg,#251940 0 1px,transparent 1px 14px)}
.bpv-thumb{background:#110b1f}.fcard.leaf{background:#1b132b}.fcard.root{box-shadow:0 0 0 1px #9361e8}
.scard.req{box-shadow:0 0 0 2px #ad70ff55}.stree .xlinks path{stroke:#9f78d6}.also,.uextra{color:#c9a8f5}
table.cmptable tbody tr:hover td,.sortable-res:hover{background:#2f224a}table.cmptable tr.cur td{background:#382359}
""".strip().encode()
DEV_STYLE_TAG = b'<style id="dev-theme">' + DEV_CSS + b"</style>"
_HEAD_END_RE = re.compile(rb"</head>", re.IGNORECASE)
_BODY_START_RE = re.compile(rb"<body\b", re.IGNORECASE)


def inject_dev_theme(body):
    """Inject the purplish dev-theme stylesheet into an HTML payload."""
    if b'id="dev-theme"' in body:
        return body
    if _HEAD_END_RE.search(body):
        return _HEAD_END_RE.sub(DEV_STYLE_TAG + b"</head>", body, count=1)
    if _BODY_START_RE.search(body):
        return _BODY_START_RE.sub(DEV_STYLE_TAG + b"<body", body, count=1)
    return DEV_STYLE_TAG + body
HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Permissions-Policy": "interest-cohort=()",
}

class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = "wiki"
    sys_version = ""

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        for k, v in HEADERS.items():
            self.send_header(k, v)
        # versioned assets (?v=hash) can be cached for good in prod; dev revalidates cleanly
        if DEV:
            self.send_header("Cache-Control", "no-store")
        elif self.path.startswith("/assets/") and "?v=" in self.path:
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        elif self.path.startswith("/icons/"):
            self.send_header("Cache-Control", "public, max-age=3600")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _dev_html_path(self):
        raw_path = urllib.parse.unquote(self.path.split("?", 1)[0].split("#", 1)[0])
        target = Path(self.translate_path(self.path))
        if target.is_dir():
            if not raw_path.endswith("/"):
                return None
            for index in ("index.html", "index.htm"):
                candidate = (target / index).resolve()
                if candidate.is_file() and ROOT in candidate.parents:
                    return candidate
            return None
        if target.is_file() and target.suffix.lower() in (".html", ".htm"):
            return target
        return None

    def send_head(self):
        if DEV:
            html_file = self._dev_html_path()
            if html_file is not None:
                try:
                    body = inject_dev_theme(html_file.read_bytes())
                except OSError:
                    self.send_error(404)
                    return None
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                return io.BytesIO(body)
        return super().send_head()

    def translate_path(self, path):
        p = Path(super().translate_path(path)).resolve()
        # stay inside the site root, refuse dotfiles anywhere in the path
        if (p != ROOT and ROOT not in p.parents) or any(part.startswith(".") for part in p.relative_to(ROOT).parts if p != ROOT):
            return str(ROOT / "__forbidden__")
        return str(p)

    def list_directory(self, path):
        self.send_error(404)
        return None

    def send_error(self, code, message=None, explain=None):
        page = ROOT / "404.html"
        if code == 404 and page.is_file():
            body = page.read_bytes()
            if DEV:
                body = inject_dev_theme(body)
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
            return
        super().send_error(code, message, explain)

    def _refuse(self):
        self.send_response(405)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_POST = do_DELETE = do_PUT = do_PATCH = do_OPTIONS = do_CONNECT = do_TRACE = _refuse

    def log_message(self, fmt, *args):
        pass  # no access logs

if __name__ == "__main__":
    class Server(http.server.ThreadingHTTPServer):
        daemon_threads = True
        def server_bind(self):
            # Skip HTTPServer's reverse-DNS getfqdn() lookup; it can stall startup for a long time.
            http.server.socketserver.TCPServer.server_bind(self)
            self.server_name, self.server_port = self.server_address[:2]
    with Server((HOST, PORT), Handler) as srv:
        srv.serve_forever()
