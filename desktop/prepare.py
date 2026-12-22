"""Copy the current portable editor into the desktop bundle."""
from pathlib import Path
import shutil
import subprocess
import sys

desktop = Path(__file__).resolve().parent
root = desktop.parent
sys.path.insert(0, str(root))
from app.release import read_version, render_checklist

version = read_version(root)
if len(sys.argv) > 1 and sys.argv[1] != version:
    raise SystemExit('VERSION changed during packaging. Restart the build.')

subprocess.run([sys.executable, str(root / 'build_portable.py')], check=True)
html = root / 'Pipeline-Studio.html'
if f"const RELEASE='{version}'" not in html.read_text('utf-8'):
    raise SystemExit('HTML version differs from the package version. Restart the build.')

ui = desktop / 'ui'
ui.mkdir(exist_ok=True)
(ui / 'Checklist.html').write_text(render_checklist(root / 'app/static'), encoding='utf-8')
shutil.copyfile(html, ui / 'Pipeline-Studio.html')
print(f'Prepared desktop UI for {version}')
