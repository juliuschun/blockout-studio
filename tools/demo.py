"""서버 없이 열리는 체험 페이지 만들기: python3 tools/demo.py 폴더   (먼저 스튜디오에서 각 씬을 한 번씩 열어 물리를 계산해 둔다)"""
import json, shutil, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R))
from server.docs import Store, read
out = Path(sys.argv[1]); s = Store('sample'); w = s.all()
shutil.copytree(R/'web', out, dirs_exist_ok=True)
shutil.copytree(R/'library/motions', out/'motions', ignore=shutil.ignore_patterns('*.json'), dirs_exist_ok=True)
shutil.copytree(R/'library/models', out/'models', dirs_exist_ok=True) if (R/'library/models').is_dir() else None
(out/'demo.json').write_text(json.dumps(dict(**w, id='sample', notes=[], history={}, editors=[], whisper=False, baked={k: b for k in w['scenes'] if (b := read(s.dir/'.bake'/f'{k}.json'))}), ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(out, round(sum(f.stat().st_size for f in out.rglob('*') if f.is_file()) / 1e6, 1), 'MB')
