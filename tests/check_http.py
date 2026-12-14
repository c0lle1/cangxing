#!/usr/bin/env python3
"""Read-only HTTP checks against the app's own loopback static server."""
from __future__ import annotations
import argparse
import hashlib
import http.client
import json
from pathlib import Path
from urllib.parse import urlparse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--origin', default='http://127.0.0.1:18766/')
parser.add_argument('--web-source', type=Path, default=Path(__file__).resolve().parents[1] / 'Web')
args = parser.parse_args()
origin = urlparse(args.origin)
if origin.scheme != 'http' or origin.hostname != '127.0.0.1' or not origin.port:
    parser.error('Only the owned app server on http://127.0.0.1:<port> is allowed.')
checks: list[str] = []

def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    checks.append(message)

def request(method: str, path: str):
    connection = http.client.HTTPConnection(origin.hostname, origin.port, timeout=30)
    connection.request(method, path)
    response = connection.getresponse()
    body = response.read()
    headers = {key.lower(): value for key, value in response.getheaders()}
    status = response.status
    connection.close()
    return status, headers, body

try:
    source = args.web_source.resolve(strict=True)
    for relative, expected_type in [
        ('index.html', 'text/html'),
        ('app.js', 'application/javascript'),
        ('services.js', 'application/javascript'),
        ('styles.css', 'text/css'),
        ('assets/favicon.svg', 'image/svg+xml'),
        ('vendor/worker.min.js', 'application/javascript'),
        ('vendor/tesseract-core-lstm.wasm.js', 'application/javascript'),
        ('vendor/lang/eng.traineddata.gz', 'application/gzip'),
    ]:
        path = '/' if relative == 'index.html' else '/' + relative
        expected = (source / relative).read_bytes()
        status, headers, body = request('GET', path)
        check(status == 200, 'GET succeeds: ' + path)
        check(headers.get('content-type', '').startswith(expected_type), 'Correct MIME type: ' + path)
        check(int(headers.get('content-length', -1)) == len(body), 'Exact Content-Length: ' + path)
        check(hashlib.sha256(body).digest() == hashlib.sha256(expected).digest(), 'Exact resource bytes: ' + path)
        if relative.endswith('.gz'):
            check(body.startswith(b'\x1f\x8b') and 'content-encoding' not in headers, 'OCR compressed bytes remain compressed for Tesseract')
        status, headers, body = request('HEAD', path)
        check(status == 200 and body == b'' and int(headers.get('content-length', -1)) == len(expected), 'HEAD returns metadata without body: ' + path)
    status, _, body = request('GET', '/__her_archive_native_health')
    health = json.loads(body)
    check(status == 200 and health.get('app') == 'studio.herarchive.mac', 'Native health identifies the owned app')
    for path in ['/../Info.plist', '/%2e%2e/%2e%2e/Info.plist', '/missing-native-test-file']:
        status, _, _ = request('GET', path)
        check(status == 404, 'Traversal or missing path is rejected: ' + path)
    status, _, _ = request('GET', '/%5c..%5cInfo.plist')
    check(status == 400, 'Encoded backslash paths are rejected')
    status, _, _ = request('POST', '/__her_archive_native_health')
    check(status == 405, 'POST is rejected without accepting personal data')
    print(json.dumps({'result': 'PASS', 'origin': args.origin, 'checks': checks}, ensure_ascii=False, indent=2))
except (AssertionError, OSError, ValueError) as error:
    print(json.dumps({'result': 'FAIL', 'error': str(error), 'checks_passed': len(checks)}, ensure_ascii=False, indent=2))
    raise SystemExit(1)
