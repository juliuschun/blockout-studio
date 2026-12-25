#!/bin/sh
# 로컬 검사. 외부 AI 호출이나 유료 생성 없이 실행한다.
set -eu
cd "$(dirname "$0")/.."
python3 -m unittest discover tests
for module in web/*.js web/engine/*.js; do
  node --check "$module"
done
for test in tests/*.mjs; do
  node "$test"
done
