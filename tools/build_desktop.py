"""Build Pipeline Studio portable for the current desktop operating system."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
DESKTOP = ROOT / 'desktop'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform', choices=('windows', 'linux'))
    parser.add_argument('--install', action='store_true', help='reinstall locked npm dependencies')
    args = parser.parse_args()
    platform = {'win32': 'windows', 'linux': 'linux'}.get(sys.platform)
    if args.platform != platform:
        parser.error(f'Run this build on {args.platform}.')

    npm = shutil.which('npm.cmd' if platform == 'windows' else 'npm')
    if not npm or not shutil.which('node'):
        parser.error('Node.js and npm are required.')

    env = os.environ.copy()
    env.pop('ELECTRON_RUN_AS_NODE', None)
    env.setdefault('ELECTRON_BUILDER_COMPRESSION_LEVEL', '3')
    env['STUDIO_BUILD_PYTHON'] = sys.executable
    version = (ROOT / 'VERSION').read_text('utf-8').strip()

    def run(command):
        subprocess.run(command, cwd=DESKTOP, env=env, check=True)

    modules = DESKTOP / 'node_modules'
    lock_digest = hashlib.sha256((DESKTOP / 'package-lock.json').read_bytes()).hexdigest()
    stamp = modules / '.studio-lock'
    electron = modules / 'electron' / 'package.json'
    builder = modules / 'electron-builder' / 'cli.js'
    if (args.install or not electron.is_file() or not builder.is_file()
            or not stamp.is_file() or stamp.read_text('ascii').strip() != lock_digest):
        run([npm, 'ci', '--include=dev', '--no-audit', '--no-fund'])
        stamp.write_text(lock_digest + '\n', encoding='ascii')

    run([npm, 'run', f'build:{platform}'])

    if (ROOT / 'VERSION').read_text('utf-8').strip() != version:
        raise SystemExit('VERSION changed during packaging. Restart the build.')
    suffix = 'windows-x64.zip' if platform == 'windows' else 'linux-x64.tar.gz'
    artifact = DESKTOP / 'dist' / platform / f'Pipeline-Studio-{version}-{suffix}'
    if not artifact.is_file() or not artifact.stat().st_size:
        raise SystemExit(f'Expected artifact is missing or empty: {artifact}')
    print(artifact)


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
