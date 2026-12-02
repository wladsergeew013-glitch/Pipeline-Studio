"""Extract a verified LibreOffice distribution for a portable Studio build."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

DESKTOP = Path(__file__).resolve().parents[1] / 'desktop'
RELEASE = json.loads((DESKTOP / 'packaging/libreoffice.json').read_text('utf-8'))
CHUNK_SIZE = 1024 * 1024


def sha256(file):
    digest = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(CHUNK_SIZE), b''):
            digest.update(chunk)
    return digest.hexdigest()


def archive_for(cache, package):
    archive = cache / package['url'].rsplit('/', 1)[1]
    if archive.is_file() and sha256(archive) == package['sha256']:
        return archive
    with tempfile.TemporaryDirectory(prefix='lo-download-', dir=cache) as tmp:
        pending = Path(tmp) / archive.name
        print(f'Downloading {archive.name}', flush=True)
        failures = []
        for url in (package['url'], package['archiveUrl']):
            try:
                with urllib.request.urlopen(url, timeout=90) as response, pending.open('wb') as stream:
                    shutil.copyfileobj(response, stream, CHUNK_SIZE)
                if sha256(pending) == package['sha256']:
                    pending.replace(archive)
                    return archive
                failures.append(f'SHA-256 mismatch from {url}')
            except OSError as error:
                failures.append(f'{url}: {error}')
        raise RuntimeError(f'Could not download {archive.name}\n' + '\n'.join(failures))


def command(name):
    exe = shutil.which(name)
    if not exe:
        raise RuntimeError(f'{name} is required to extract this LibreOffice package')
    return exe


def unpack_linux(archive, output, scratch):
    rpm2cpio, cpio = command('rpm2cpio'), command('cpio')
    payload = scratch / 'payload.rpm'
    with tarfile.open(archive, 'r:gz') as package:
        for member in package:
            if not member.isfile() or Path(member.name).parent.name != 'RPMS' or not member.name.endswith('.rpm'):
                continue
            with package.extractfile(member) as source, payload.open('wb') as target:
                shutil.copyfileobj(source, target, CHUNK_SIZE)
            with subprocess.Popen([rpm2cpio, payload], stdout=subprocess.PIPE) as rpm:
                subprocess.run([cpio, '-idm', '--quiet', '--no-absolute-filenames'], stdin=rpm.stdout, cwd=output, check=True)
                if rpm.wait():
                    raise RuntimeError(f'Could not unpack {member.name}')


def unpack_windows(archive, output):
    if sys.platform == 'win32':
        subprocess.run([command('msiexec.exe'), '/a', archive, f'TARGETDIR={output}', '/qn', '/norestart'], check=True)
    else:
        subprocess.run([command('msiextract'), '-C', output, archive], check=True, stdout=subprocess.DEVNULL)


def copy_windows_runtime(archive, program, scratch):
    # The MSI carries x86, x64, and ARM64 runtimes with overlapping DLL names.
    # Select the x64 entries by their original cabinet names.
    seven_zip = (DESKTOP / 'node_modules/electron-winstaller/vendor/7z-x64.exe'
                 if sys.platform == 'win32' else command('7z'))
    dlls = scratch / 'visual-cpp'
    subprocess.run([seven_zip, 'e', '-tCompound', '-y', f'-o{scratch}', archive, 'libreoffice1.cab'],
                   check=True, stdout=subprocess.DEVNULL)
    subprocess.run([seven_zip, 'e', '-tCab', '-y', f'-o{dlls}', scratch / 'libreoffice1.cab', '*.dll_amd64.*'],
                   check=True, stdout=subprocess.DEVNULL)
    for file in dlls.glob('*.dll_amd64.*'):
        shutil.copyfile(file, program / file.name.split('_amd64.', 1)[0])
    for name in ('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'):
        if not (program / name).is_file():
            raise RuntimeError(f'Missing LibreOffice x64 runtime library: {name}')


def prepare(platform, cache):
    package = RELEASE[platform]
    destination = cache / f'libreoffice-{platform}-{RELEASE["version"]}-{package["sha256"][:12]}'
    marker = destination / '.studio-office-package'
    required = [destination / 'program' / package['executable']]
    if platform == 'windows':
        required.append(destination / 'program' / 'vcruntime140_1.dll')

    def verified():
        return all(file.is_file() for file in required) and marker.is_file() and marker.read_text('ascii').strip() == package['sha256']

    if verified():
        return destination
    cache.mkdir(parents=True, exist_ok=True)
    archive = archive_for(cache, package)
    with tempfile.TemporaryDirectory(prefix='lo-extract-', dir=cache) as tmp:
        work = Path(tmp)
        output = work / 'files'
        output.mkdir()
        print(f'Extracting {archive.name}', flush=True)
        if platform == 'linux':
            unpack_linux(archive, output, work)
        else:
            unpack_windows(archive, output)
        roots = [file.parent.parent for file in output.rglob(package['executable'])
                 if file.parent.name == 'program' and (file.parent.parent / 'share').is_dir()]
        if len(roots) != 1:
            raise RuntimeError(f'Expected one LibreOffice runtime in {archive.name}')
        runtime = roots[0]
        if platform == 'windows':
            copy_windows_runtime(archive, runtime / 'program', work)
        (runtime / marker.name).write_text(package['sha256'] + '\n', encoding='ascii')
        try:
            runtime.rename(destination)
        except OSError:
            if not verified():
                raise
    return destination


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform', choices=('linux', 'windows'))
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    print(prepare(args.platform, args.cache.resolve()))
