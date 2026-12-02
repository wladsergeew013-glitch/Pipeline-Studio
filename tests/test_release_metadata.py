"""Release metadata must describe the current delivered source, never its predecessor."""
import json,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from tools.release_metadata import check
class ReleaseMetadataTests(unittest.TestCase):
    def test_current_identity(self):self.assertEqual(check(ROOT),(ROOT/'VERSION').read_text().strip())
    def test_only_version_controls_a_new_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)
            release=json.loads((ROOT/'RELEASE.json').read_text('utf8'))
            shutil.copytree(ROOT/'app/static',target/'app/static')
            for name in ['VERSION','RELEASE.json','app/release.py','app/data/seed.json','build_portable.py','desktop/package.json','desktop/package-lock.json',release['report']]:
                file=target/name;file.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/name,file)
            (target/'VERSION').write_text('1.2.3\n',encoding='utf8')
            subprocess.run([sys.executable,'build_portable.py'],cwd=target,check=True,capture_output=True)
            self.assertEqual(check(target),'1.2.3')
            (target/'VERSION').write_text('1.2.4\n',encoding='utf8')
            with self.assertRaisesRegex(AssertionError,'Pipeline-Studio.html'):check(target)
if __name__=='__main__':unittest.main(verbosity=2)
