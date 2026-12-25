"""시험에는 견본 단편과 공용 보관함, 실행에 필요한 파일만 복사한다."""
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def copy_sample(dest):
    for name in ('assets', 'sets', 'moves', 'motions'):
        shutil.copytree(ROOT/'library'/name, dest/'library'/name)
    sample = dest/'films/sample'
    shutil.copytree(ROOT/'films/sample/scenes', sample/'scenes')
    shutil.copyfile(ROOT/'films/sample/film.json', sample/'film.json')

def copy_studio(dest):
    copy_sample(dest)
    for name in ('server', 'web'):
        shutil.copytree(ROOT/name, dest/name, ignore=shutil.ignore_patterns('__pycache__'))
    (dest/'.codex').mkdir()
    for name in ('studio', '.codex/config.toml', '.mcp.json', 'AGENTS.md', 'CLAUDE.md'):
        shutil.copy2(ROOT/name, dest/name)
