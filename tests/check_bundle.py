#!/usr/bin/env python3
"""Read-only native release checks: check_bundle.py /path/藏星.app [--web-source /path/dist]."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('app', type=Path)
parser.add_argument('--web-source', type=Path, default=Path(__file__).resolve().parents[1] / 'Web')
parser.add_argument('--expected-id', default='studio.herarchive.mac')
parser.add_argument('--architectures', nargs='+', default=['arm64', 'x86_64'])
parser.add_argument('--require-distribution-signature', action='store_true')
args = parser.parse_args()
checks: list[str] = []
notes: list[str] = []

def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    checks.append(message)

def command(*argv: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(argv, capture_output=True, text=True, check=False)

try:
    app = args.app.expanduser().resolve(strict=True)
    check(app.is_dir() and app.suffix == '.app', 'Native .app bundle exists')
    contents = app / 'Contents'
    with (contents / 'Info.plist').open('rb') as stream:
        info = plistlib.load(stream)
    check(info.get('CFBundlePackageType') == 'APPL', 'Bundle package type is APPL')
    check(info.get('CFBundleIdentifier') == args.expected_id, 'Persistent bundle identifier matches')
    check(bool(info.get('CFBundleShortVersionString')) and bool(info.get('CFBundleVersion')), 'Version and build number exist')
    check(info.get('LSMultipleInstancesProhibited') is True, 'Duplicate instances are prohibited')
    check(not info.get('LSUIElement', False), 'App is a normal Dock application')
    minimum = info.get('LSMinimumSystemVersion', '')
    check(bool(re.fullmatch(r'\d+(?:\.\d+){0,2}', minimum)), 'Minimum supported macOS is declared')
    executable_name = info.get('CFBundleExecutable', '')
    check(bool(executable_name) and Path(executable_name).name == executable_name, 'Executable is bundle-relative')
    executable = contents / 'MacOS' / executable_name
    check(executable.is_file() and os.access(executable, os.X_OK), 'Native executable is executable')
    arch = command('/usr/bin/lipo', '-archs', str(executable))
    check(arch.returncode == 0 and set(args.architectures).issubset(set(arch.stdout.split())), 'Mach-O contains arm64 and x86_64')
    dependencies = command('/usr/bin/otool', '-L', str(executable))
    check(dependencies.returncode == 0, 'Mach-O dependencies can be read')
    # otool prints the inspected binary's absolute path as an unindented header;
    # only its indented install-name entries are runtime dependencies.
    linked = '\n'.join(line.strip().lower() for line in dependencies.stdout.splitlines() if line[:1].isspace())
    check('webkit.framework' in linked and ('appkit.framework' in linked or 'cocoa.framework' in linked), 'AppKit and WebKit are linked')
    check(not any(name in linked for name in ['libpython', 'python.framework', 'libnode', '/users/', '/opt/homebrew/', '/usr/local/']), 'No Python, Node, or developer-machine runtime dependency')
    icon_name = info.get('CFBundleIconFile', '')
    check(bool(icon_name) and Path(icon_name).name == icon_name, 'Bundle icon is declared')
    icon = contents / 'Resources' / (icon_name if icon_name.endswith('.icns') else icon_name + '.icns')
    icon_data = icon.read_bytes()
    check(icon_data[:4] == b'icns' and struct.unpack('>I', icon_data[4:8])[0] == len(icon_data), 'ICNS icon container is valid')
    check(len(icon_data) > 1000, 'App icon contains image data')
    ats = info.get('NSAppTransportSecurity', {})
    check(ats.get('NSAllowsLocalNetworking') is True, 'Local HTTP transport is permitted')
    check(not ats.get('NSAllowsArbitraryLoads', False), 'Arbitrary internet transport is not globally enabled')
    web = contents / 'Resources' / 'Web'
    source = args.web_source.expanduser().resolve(strict=True)
    check(web.is_dir(), 'Embedded Web resources exist')
    source_files = {p.relative_to(source) for p in source.rglob('*') if p.is_file() and p.name != '.DS_Store'}
    bundled_files = {p.relative_to(web) for p in web.rglob('*') if p.is_file() and p.name != '.DS_Store'}
    check(source_files == bundled_files, 'Embedded resource inventory equals validated software')
    for relative in sorted(source_files):
        actual = web / relative
        check(not actual.is_symlink(), 'Resource is not a symlink: ' + str(relative))
        if hashlib.sha256((source / relative).read_bytes()).digest() != hashlib.sha256(actual.read_bytes()).digest():
            raise AssertionError('Embedded resource differs from source: ' + str(relative))
    checks.append('Every embedded resource matches validated source bytes')
    html = (web / 'index.html').read_text()
    for relative in re.findall(r'(?:src|href)=["\']([^"\']+)["\']', html):
        if relative.startswith(('#', 'http:', 'https:', 'data:', 'blob:')):
            continue
        path = web / relative.split('?', 1)[0].split('#', 1)[0]
        check(path.is_file(), 'HTML local reference resolves: ' + relative)
    services = (web / 'services.js').read_text()
    check("'her-archive-local-v1'" in services, 'Existing IndexedDB name is preserved')
    check('version: BACKUP_VERSION' in services and '[1, 2, BACKUP_VERSION]' in services and 'diaryEntries' in services, 'Diary backup and legacy v1/v2 import logic are retained')
    for required in ['vendor/tesseract.min.js', 'vendor/worker.min.js', 'vendor/tesseract-core-lstm.wasm.js', 'vendor/tesseract-core-simd-lstm.wasm.js', 'vendor/tesseract-core-relaxedsimd-lstm.wasm.js', 'vendor/lang/eng.traineddata.gz', 'vendor/lang/chi_sim.traineddata.gz']:
        check((web / required).is_file(), 'Offline OCR asset is bundled: ' + required)
    signature = command('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=2', str(app))
    check(signature.returncode == 0, 'Code signature verifies with deep and strict checks')
    details = command('/usr/bin/codesign', '-d', '--verbose=4', str(app))
    signature_text = details.stdout + details.stderr
    check(details.returncode == 0, 'Code signature metadata can be read')
    distribution = any(authority in signature_text for authority in ['Authority=Developer ID Application:', 'Authority=Apple Distribution:', 'Authority=3rd Party Mac Developer Application:'])
    if args.require_distribution_signature:
        check(distribution, 'Developer distribution signature is present')
    else:
        check('Signature=adhoc' in signature_text or distribution, 'App has an ad-hoc or developer signature')
    if not distribution:
        notes.append('Ad-hoc signed local build; no Developer ID signature or Apple notarization is claimed.')
    print(json.dumps({'result': 'PASS', 'app': str(app), 'version': info['CFBundleShortVersionString'], 'architectures': arch.stdout.split(), 'checks': checks, 'notes': notes}, ensure_ascii=False, indent=2))
except (AssertionError, OSError, ValueError, plistlib.InvalidFileException) as error:
    print(json.dumps({'result': 'FAIL', 'error': str(error), 'checks_passed': len(checks)}, ensure_ascii=False, indent=2))
    sys.exit(1)
