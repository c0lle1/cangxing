#!/usr/bin/env python3
"""Build a signed Universal app in hidden staging, then install it at --output."""
from pathlib import Path
import argparse
import concurrent.futures
import os
import plistlib
import shutil
import subprocess
import tempfile


PROJECT = Path(__file__).resolve().parents[1]
WEB = PROJECT / 'Web'
BUILD = PROJECT / '.build.noindex'
VERSION = '1.2.0'
BUILD_NUMBER = '120'


class InstallRecoveryError(RuntimeError):
    """Keep staging when automatic restoration could not safely finish."""


def install_bundle(staged_app: Path, output: Path, previous: Path) -> None:
    """Use same-volume renames; restore the original if installing the new app fails."""
    had_previous = output.exists()
    if had_previous:
        output.rename(previous)
    try:
        staged_app.rename(output)
    except BaseException as install_error:
        if had_previous:
            try:
                # Never overwrite a destination created by another process.
                if output.exists():
                    raise FileExistsError(str(output))
                previous.rename(output)
            except BaseException as restore_error:
                raise InstallRecoveryError(
                    f'Install failed; original app is preserved at {previous}. '
                    f'Restoration failed: {restore_error}'
                ) from install_error
        raise


def build_app(staging: Path, sdk: str, swiftc: str) -> Path:
    if not (WEB / 'index.html').is_file():
        raise RuntimeError('Missing native Web/index.html source')
    app = staging / '藏星.app'
    contents = app / 'Contents'
    for folder in ('MacOS', 'Resources'):
        (contents / folder).mkdir(parents=True, exist_ok=True)
    # Native Web/ is the source of truth. Never overwrite Mac changes from the
    # older browser application's dist/ during a build.
    shutil.copytree(WEB, contents / 'Resources/Web')
    shutil.copy2(PROJECT / 'Resources/AppIcon.icns', contents / 'Resources/AppIcon.icns')
    # Keep complete third-party licenses and their recorded sources in the app.
    licenses = contents / 'Resources/Licenses'
    shutil.copytree(PROJECT / 'LICENSES', licenses)
    shutil.copy2(PROJECT / 'THIRD_PARTY_NOTICES.md', licenses / 'THIRD_PARTY_NOTICES.md')
    info = {
        'CFBundleDevelopmentRegion': 'zh_CN', 'CFBundleLocalizations': ['zh-Hans', 'en'],
        'CFBundleName': '藏星', 'CFBundleDisplayName': '藏星',
        'CFBundleIdentifier': 'studio.herarchive.mac', 'CFBundleExecutable': 'HerArchive',
        'CFBundlePackageType': 'APPL', 'CFBundleShortVersionString': VERSION,
        'CFBundleVersion': BUILD_NUMBER, 'CFBundleIconFile': 'AppIcon.icns',
        'LSMinimumSystemVersion': '12.0',
        'LSApplicationCategoryType': 'public.app-category.graphics-design',
        'LSMultipleInstancesProhibited': True, 'NSHighResolutionCapable': True,
        'NSPrincipalClass': 'NSApplication', 'NSSupportsAutomaticGraphicsSwitching': True,
        'NSHumanReadableCopyright': '藏星 · 她的私人档案馆',
        'NSAppTransportSecurity': {
            'NSAllowsLocalNetworking': True,
            'NSExceptionDomains': {
                '127.0.0.1': {
                    'NSExceptionAllowsInsecureHTTPLoads': True,
                    'NSIncludesSubdomains': False,
                },
            },
        },
    }
    with (contents / 'Info.plist').open('wb') as stream:
        plistlib.dump(info, stream)
    (contents / 'PkgInfo').write_bytes(b'APPL????')
    sources = [str(PROJECT / 'Sources/App.swift'), str(PROJECT / 'Sources/LocalWebServer.swift')]

    def compile_arch(arch: str) -> Path:
        cache = PROJECT / 'module-cache' / arch
        cache.mkdir(parents=True, exist_ok=True)
        target = staging / f'HerArchive-{arch}'
        args = [
            swiftc, '-swift-version', '5', '-parse-as-library', '-O', '-sdk', sdk,
            '-target', f'{arch}-apple-macos12.0', '-module-cache-path', str(cache),
            '-o', str(target), *sources, '-framework', 'Cocoa', '-framework', 'WebKit',
            '-framework', 'UniformTypeIdentifiers',
        ]
        result = subprocess.run(args, text=True, capture_output=True)
        if result.returncode:
            raise RuntimeError(f'{arch} build failed:\n{result.stdout}\n{result.stderr}')
        if result.stderr:
            print(result.stderr, flush=True)
        print(f'{arch} native binary ready', flush=True)
        return target

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        binaries = list(pool.map(compile_arch, ['arm64', 'x86_64']))
    executable = contents / 'MacOS/HerArchive'
    subprocess.run(['/usr/bin/lipo', '-create', *map(str, binaries), '-output', str(executable)], check=True)
    executable.chmod(0o755)
    subprocess.run([
        '/usr/bin/codesign', '--force', '--sign',
        os.environ.get('HER_ARCHIVE_SIGN_IDENTITY', '-'), '--options', 'runtime', str(app),
    ], check=True)
    subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', str(app)], check=True)
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--output', type=Path, default=BUILD / '藏星.app',
        help='Final .app path (relative paths use the current directory; default: .build.noindex/藏星.app)',
    )
    args = parser.parse_args()
    requested_output = args.output.expanduser()
    if requested_output.is_symlink():
        parser.error('--output must not be a symlink')
    output = requested_output.resolve()
    if output.suffix != '.app':
        parser.error('--output must end in .app')
    if output.is_symlink() or (output.exists() and not output.is_dir()):
        parser.error('--output must be a directory path, not a file or symlink')
    if WEB == output or WEB in output.parents:
        parser.error('--output cannot be inside native Web source')
    sdk = subprocess.check_output(['/usr/bin/xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip()
    swiftc = subprocess.check_output(['/usr/bin/xcrun', '--find', 'swiftc'], text=True).strip()
    output.parent.mkdir(parents=True, exist_ok=True)
    # Staging lives next to the final target, so all installation renames stay on
    # one filesystem. The hidden .noindex folder is removed on success/failure.
    staging = Path(tempfile.mkdtemp(prefix='.her-archive-build-', suffix='.noindex', dir=output.parent))
    keep_staging = False
    try:
        staged_app = build_app(staging, sdk, swiftc)
        install_bundle(staged_app, output, staging / 'previous')
    except InstallRecoveryError:
        keep_staging = True
        raise
    finally:
        if not keep_staging:
            shutil.rmtree(staging)
    print(f'Built native Universal app: {output}', flush=True)


if __name__ == '__main__':
    main()
