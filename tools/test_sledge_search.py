"""Offline checks for the public sequence helper. Run with python tools/test_sledge_search.py."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "projects" / "sledge-studio"))
import sledge_search as api


def request(path, query="", origin="https://tommytools.dev"):
    response = {}
    env = {"HTTP_ORIGIN": origin, "REQUEST_METHOD": "GET", "PATH_INFO": path, "QUERY_STRING": query}

    def start(status, headers):
        response.update(code=int(status[:3]), headers=dict(headers))

    data = b"".join(api.application(env, start))
    return response["code"], response["headers"], data


class HelperTests(unittest.TestCase):
    @patch.object(api, "fetch")
    def test_listing(self, fetch):
        fetch.return_value = """
        <div class="sequence-card">
          <div class="sequence-title"><a href="/123">A &amp; B</a></div>
          <div class="sequence-author">by <a href="/members/9">Aria</a></div>
          <div class="sequence-details-item" title="Duration"><i></i> 1:20</div>
          <div class="sequence-details-item" title="Notes">1,300</div>
        </div><a class="page-next"></a>"""
        status, headers, body = request("/search", "q=A+%26+B&page=2")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "https://tommytools.dev")
        self.assertEqual(json.loads(body), {"items": [{"id": "123", "title": "A & B",
            "author": "Aria", "duration": "1:20", "notes": "1,300"}], "more": True})
        fetch.assert_called_once_with("/sequences?search=A+%26+B&sort=2&date=4&type=3&page=2")

    @patch.object(api, "fetch")
    def test_import(self, fetch):
        fetch.side_effect = ['<meta property="og:title" content="Été"><script>song.id = 42; '
                             'song.version = 2; song.deleted = 0;</script>', b"test"]
        status, headers, body = request("/sequence/42")
        self.assertEqual((status, body), (200, b"test"))
        self.assertEqual(headers["X-Sequence-Title"], "%C3%89t%C3%A9")
        fetch.assert_called_with("/app/api/get_proto.php?v=2&id=42&r=2", binary=True)

    @patch.object(api, "fetch")
    def test_reject_invalid_targets(self, fetch):
        for path in ["/sequence/0", "/sequence/12?foo", "/sequence/https://example.com", "/sequence/../"]:
            self.assertEqual(request(path)[0], 400)
        self.assertEqual(request("/search", "page=101")[0], 400)
        self.assertEqual(request("/search", origin="https://example.com")[0], 403)
        fetch.assert_not_called()

    @patch.object(api, "fetch")
    def test_empty_and_unavailable(self, fetch):
        fetch.return_value = '<div class="no-results">No results</div>'
        self.assertEqual(json.loads(request("/search")[2])["items"], [])
        fetch.return_value = "<html>Unavailable</html>"
        self.assertEqual(request("/search")[0], 502)
        fetch.return_value = "song.id = 14; song.deleted = 1;"
        self.assertEqual(request("/sequence/14")[0], 404)


if __name__ == "__main__":
    unittest.main()
