"""Online Sequencer public search for Sledge Studio. Run with Python 3 and curl.

Run directly for a loopback-only connection, or serve 'application' with WSGI.
Only search, numeric sequence IDs, and their public note data can be requested.
"""
import json
import re
import subprocess
import sys
import threading
import time
import webbrowser
from html.parser import HTMLParser
from http import HTTPStatus
from urllib.parse import parse_qs, quote, urlencode
from wsgiref.simple_server import make_server

STUDIO = "https://tommytools.dev/projects/sledge-studio/"
SOURCE = "https://onlinesequencer.net"
ORIGINS = {"https://tommytools.dev", "https://www.tommytools.dev",
           "http://127.0.0.1:8507", "http://localhost:8507"}
ID = re.compile(r"[1-9][0-9]{0,8}")
LIMIT = 5_000_000
PORT = 38765


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def fetch(path, binary=False):
    # Never follow remote redirects or accept user-supplied hosts or curl flags.
    command = ["curl.exe" if sys.platform == "win32" else "curl", "-q", "--silent",
               "--globoff", "--max-time", "14", "--connect-timeout", "6",
               "--max-filesize", str(LIMIT), "--write-out", "\n%{http_code}", SOURCE + path]
    try:
        result = subprocess.run(command, capture_output=True, timeout=16, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Problem(503, "Cannot reach Online Sequencer. Check the connection and curl.") from exc
    body, _, code = result.stdout.rpartition(b"\n")
    if result.returncode == 63 or len(body) > LIMIT:
        raise Problem(413, "This sequence is larger than 5 MB.")
    if code == b"404":
        raise Problem(404, "Sequence not found. Check the link or ID.")
    if result.returncode or code != b"200" or not body:
        raise Problem(502, "Online Sequencer could not serve this request. Try opening it directly.")
    if binary and body.lstrip().startswith(b"<"):
        raise Problem(502, "Online Sequencer did not return note data.")
    return body if binary else body.decode("utf-8", "replace")


class Listings(HTMLParser):
    """Keep only text and numeric IDs from the public sequence cards."""
    def __init__(self):
        super().__init__()
        self.items = []
        self.more = self.empty = False
        self.field = self.item = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        classes = (a.get("class") or "").split()
        if "sequence-card" in classes:
            self.item = {}
            self.field = None
        if "page-next" in classes:
            self.more = True
        if "no-results" in classes:
            self.empty = True
        if self.item is None:
            return
        if "sequence-title" in classes:
            self.field = "title"
        elif "sequence-author" in classes:
            self.field = "by"
        elif "sequence-details-item" in classes:
            self.field = {"Duration": "duration", "Notes": "notes"}.get(a.get("title"))
        elif tag == "a" and self.field == "title":
            href = a.get("href") or ""
            if href.startswith("/") and ID.fullmatch(href[1:]) and len(self.items) < 40:
                self.item["id"] = href[1:]
                self.items.append(self.item)
        elif tag == "a" and self.field == "by":
            self.field = "author"

    def handle_data(self, text):
        if self.field and self.field != "by" and text.strip():
            self.item[self.field] = (self.item.get(self.field, "") + text.strip())[:200]

    def handle_endtag(self, tag):
        if tag in ("div", "a"):
            self.field = None


def search(query, order, page):
    if len(query) > 160 or order not in ("popular", "newest") or not 1 <= page <= 100:
        raise Problem(400, "Invalid search parameters.")
    params = {}
    if query:
        params["search"] = query
    if order == "popular":
        params.update(sort=2, date=4)
    if query:
        params.update(date=4, type=3)
    if page > 1:
        params["page"] = page
    parser = Listings()
    parser.feed(fetch("/sequences" + ("?" + urlencode(params) if params else "")))
    parser.close()
    if not parser.items and not parser.empty:
        raise Problem(502, "Online Sequencer did not return a readable list.")
    return {"items": parser.items, "more": parser.more and page < 100}


class SongTitle(HTMLParser):
    title = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("property") == "og:title":
            self.title = (a.get("content") or "")[:200]


def sequence(song_id):
    if not ID.fullmatch(song_id):
        raise Problem(400, "Use a numeric Online Sequencer ID.")
    html = fetch("/" + song_id)
    # Check that the normal public player presents the requested sequence.
    if not re.search(r"\bsong\.id\s*=\s*" + song_id + r"\s*;", html) or re.search(
            r"\bsong\.deleted\s*=\s*[1-9]", html):
        raise Problem(404, "This sequence is unavailable.")
    meta = SongTitle()
    meta.feed(html)
    version = re.search(r"\bsong\.version\s*=\s*([0-9]{1,9})\s*;", html)
    path = "/app/api/get_proto.php?v=2&id=" + song_id
    if version:
        path += "&r=" + version[1]
    return meta.title or "Sequence " + song_id, fetch(path, binary=True)


def application(env, start_response):
    origin = env.get("HTTP_ORIGIN", "")
    headers = [("Vary", "Origin"), ("X-Content-Type-Options", "nosniff")]
    if origin in ORIGINS:
        headers.extend([("Access-Control-Allow-Origin", origin),
                        ("Access-Control-Allow-Methods", "GET, OPTIONS"),
                        ("Access-Control-Expose-Headers", "X-Sequence-Title"),
                        ("Access-Control-Allow-Private-Network", "true")])
    path, method = env["PATH_INFO"], env["REQUEST_METHOD"]
    status = 200
    try:
        if origin and origin not in ORIGINS:
            raise Problem(403, "Unknown origin.")
        if method == "OPTIONS" or path == "/health":
            result = {"service": "sledge-search", "version": 1}
        elif method != "GET":
            raise Problem(405, "Only GET is supported.")
        elif path == "/search":
            args = parse_qs(env.get("QUERY_STRING", ""), max_num_fields=4)
            result = search(args.get("q", [""])[0].strip(), args.get("order", ["popular"])[0],
                            int(args.get("page", ["1"])[0]))
        elif path.startswith("/sequence/"):
            title, result = sequence(path[len("/sequence/"):])
            headers.append(("X-Sequence-Title", quote(title, safe="")))
        else:
            raise Problem(404, "Unknown route.")
    except Problem as exc:
        status, result = exc.status, {"error": str(exc)}
    except ValueError:
        status, result = 400, {"error": "Invalid search parameters."}
    binary = isinstance(result, bytes)
    body = result if binary else json.dumps(result).encode("utf-8")
    headers.extend([("Content-Type", "application/octet-stream" if binary else "application/json"),
                    ("Content-Length", str(len(body))),
                    ("Cache-Control", "private, max-age=120" if status == 200 else "no-store")])
    start_response(str(status) + " " + HTTPStatus(status).phrase, headers)
    return [body]


if __name__ == "__main__":
    from wsgiref.simple_server import WSGIRequestHandler

    class LocalHandler(WSGIRequestHandler):
        def log_message(self, fmt, *args):
            pass  # Keep search terms out of the console.

    def local(env, respond):
        if env.get("HTTP_HOST") != "127.0.0.1:" + str(PORT) or env.get("HTTP_ORIGIN") not in ORIGINS:
            respond("403 Forbidden", [])
            return [b""]
        return application(env, respond)

    def run():
        try:
            server = make_server("127.0.0.1", PORT, local, handler_class=LocalHandler)
        except OSError:
            from urllib.request import Request, urlopen
            check = Request("http://127.0.0.1:" + str(PORT) + "/health",
                            headers={"Origin": "https://tommytools.dev"})
            with urlopen(check, timeout=4) as response:
                if json.loads(response.read(256)).get("service") != "sledge-search":
                    raise RuntimeError("The search port is already in use.")
            if "--no-browser" not in sys.argv:
                webbrowser.open(STUDIO + "#local-search")
            return
        with server:
            print("Online Sequencer search is ready. Keep this window open while using Sledge Studio.")
            if "--no-browser" not in sys.argv:
                threading.Timer(0.3, webbrowser.open, args=[STUDIO + "#local-search"]).start()
                server.serve_forever()
            else:
                # A temporary background session stops after two idle hours.
                server.timeout = 7200
                while True:
                    before = time.monotonic()
                    server.handle_request()
                    if time.monotonic() - before >= server.timeout:
                        break

    try:
        run()
    except KeyboardInterrupt:
        pass
