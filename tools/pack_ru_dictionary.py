"""Pack LibreOffice's dict-ru extension for offline use in the editor."""
import base64
import gzip
import io
from pathlib import Path
import sys


def pack(extension):
    notice = (extension / 'README_ru_RU.txt').read_text('utf-8')
    data = io.BytesIO()
    with gzip.GzipFile(fileobj=data, mode='wb', mtime=0) as stream:
        for name in ('ru_RU.aff', 'ru_RU.dic'):
            stream.write((extension / name).read_bytes())
            if name.endswith('.aff'):
                stream.write(b'\x00')
    payload = base64.b64encode(data.getvalue()).decode('ascii')
    return ('/* LibreOffice dict-ru, original ru_RU.aff and ru_RU.dic, packed by '
            'tools/pack_ru_dictionary.py\n' + notice + '\n*/\n'
            "const STUDIO_RU_DICTIONARY='" + payload + "';\n")


if __name__ == '__main__':
    target = Path(__file__).resolve().parents[1] / 'app/static/ru-dictionary.js'
    target.write_text(pack(Path(sys.argv[1])), encoding='utf-8', newline='\n')
