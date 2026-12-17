"""Version shared by the server, standalone editor, and release tools."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RELEASE_MARKER = "const RELEASE='__STUDIO_RELEASE__'"


def read_version(root=ROOT):
    version = (root / 'VERSION').read_text('utf-8').strip()
    if not re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}', version):
        raise ValueError(f'Invalid VERSION: {version!r}')
    return version


def render_editor_script(source, version):
    if source.count(RELEASE_MARKER) != 1:
        raise ValueError('Expected one release placeholder in app.js')
    return source.replace(RELEASE_MARKER, f"const RELEASE='{version}'", 1)


def read_editor_script(static_dir, version):
    importer = (static_dir / 'drawio.js').read_text('utf-8')
    icons = (static_dir / 'software-icons.js').read_text('utf-8')
    revisions = (static_dir / 'file-revisions.js').read_text('utf-8')
    archive = (static_dir / 'project-zip.js').read_text('utf-8')
    editor = render_editor_script((static_dir / 'app.js').read_text('utf-8'), version)
    return "'use strict';\n" + importer + '\n' + icons + '\n' + revisions + '\n' + archive + '\n' + editor
