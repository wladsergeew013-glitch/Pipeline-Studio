"""Release identity gate for checkout and extracted source archives."""
import argparse,json,re,sys
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from app.release import RELEASE_MARKER,read_version

def check(root,generated=True):
    version=read_version(root)
    app=(root/'app/static/app.js').read_text('utf8')
    assert app.count(RELEASE_MARKER)==1,'app.js must use the release placeholder'
    package=json.loads((root/'desktop/package.json').read_text('utf8'))
    lock=json.loads((root/'desktop/package-lock.json').read_text('utf8'))
    release=json.loads((root/'RELEASE.json').read_text('utf8'))
    for label,metadata in [('package',package),('lock',lock),('lock root',lock['packages']['']),('RELEASE.json',release)]:
        assert 'version' not in metadata,label+' must read the application version from VERSION'
    assert release['baseVersion']!=version and re.fullmatch('[a-f0-9]{40}',release['baseCommit']),'Invalid release base'
    report=root/release['report'];assert report.is_file(),'Missing release notes'
    if generated:
        for name in ['Pipeline-Studio.html','documents/Demo.html']:
            text=(root/name).read_text('utf8');assert "const RELEASE='"+version+"'" in text,name+' has stale UI code'
    return version

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--root',type=Path,default=ROOT);parser.add_argument('--inputs-only',action='store_true');args=parser.parse_args()
    print('Verified release identity',check(args.root,not args.inputs_only))
if __name__=='__main__':main()
