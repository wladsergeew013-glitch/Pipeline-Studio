"""Version shared by the server, standalone editor, and release tools."""
import json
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


def render_checklist(static_dir):
    template = (static_dir / 'acceptance.html').read_text('utf-8')
    tasks = json.loads((static_dir / 'acceptance-tasks.json').read_text('utf-8'))
    if not tasks or len({t['id'] for t in tasks}) != len(tasks):
        raise ValueError('Missing or duplicate acceptance task IDs')
    for task in tasks:
        if set(task) != {'id', 'title', 'text'} or not re.fullmatch(r'Д?[0-9]+', task['id']):
            raise ValueError('Expected public task definitions without personal data')
        task.update(status='todo', note='')
    marker = 'id="data">[]'
    if template.count(marker) != 1:
        raise ValueError('Expected checklist data placeholder')
    data = json.dumps(tasks, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    return template.replace(marker, 'id="data">' + data)


def read_editor_script(static_dir, version):
    importer = (static_dir / 'drawio.js').read_text('utf-8')
    icons = (static_dir / 'software-icons.js').read_text('utf-8')
    revisions = (static_dir / 'file-revisions.js').read_text('utf-8')
    archive = (static_dir / 'project-zip.js').read_text('utf-8')
    terms = (static_dir / 'ru-words.txt').read_text('utf-8-sig').split()
    if any(not re.fullmatch('[а-яА-ЯёЁ]{1,64}', word) for word in terms):
        raise ValueError('ru-words.txt must contain individual Russian words')
    spelling = '\n'.join([
        (static_dir / 'ru-dictionary.js').read_text('utf-8'),
        'const STUDIO_SHARED_WORDS=' + json.dumps(terms, ensure_ascii=False) + ';',
        (static_dir / 'proofreading.js').read_text('utf-8'),
    ])
    checklist = render_checklist(static_dir)
    components = '\n'.join([
        'const STUDIO_ACCEPTANCE_HTML=' + json.dumps(checklist, ensure_ascii=False).replace('<', '\\u003c') + ';',
        (static_dir / 'acceptance.js').read_text('utf-8'),
        (static_dir / 'pdfjs-bundle.js').read_text('utf-8'),
        (static_dir / 'pdf-fragments.js').read_text('utf-8'),
        (static_dir / 'block-effects.js').read_text('utf-8'),
        (static_dir / 'callouts.js').read_text('utf-8'),
        (static_dir / 'print-edits.js').read_text('utf-8'),
        (static_dir / 'pdf-preview.js').read_text('utf-8'),
        (static_dir / 'terms.js').read_text('utf-8'),
    ])
    editor = render_editor_script((static_dir / 'app.js').read_text('utf-8'), version)
    return "'use strict';\n" + importer + '\n' + icons + '\n' + revisions + '\n' + archive + '\n' + spelling + '\n' + components + '\n' + editor
