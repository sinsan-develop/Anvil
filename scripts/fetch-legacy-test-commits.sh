#!/usr/bin/env bash
# 일부 단위시험은 저장소를 옮기기 전 커밋의 원문을 기준으로 비교한다.
# 그 커밋들을 옛 저장소에서 읽어 로컬 전용 refs/legacy 아래에 둔다. branch·tag는 바꾸지 않고 아무 곳에도 push하지 않는다.
# 사용: scripts/fetch-legacy-test-commits.sh <옛 저장소의 로컬 경로>
set -euo pipefail
old=${1:?옛 저장소 경로가 필요합니다}
cd "$(dirname "$0")/.."
# 옛 저장소 폴더의 소유자가 다를 수 있어 이 명령에서만 safe.directory를 허용한다.
names=$(git grep -hoE '\b[0-9a-f]{8,40}\b' -- 'tests/*.ts' 'scripts/*.ts' 'scripts/*.mjs' | sort -u)
wanted=$(git -c safe.directory='*' -C "$old" cat-file --batch-check='%(objectname) %(objecttype)' <<<"$names" 2>/dev/null | awk '$2=="commit"{print $1}' | sort -u)
missing=()
for commit in $wanted; do git cat-file -e "$commit^{commit}" 2>/dev/null || missing+=("$commit:refs/legacy/$commit"); done
if [ ${#missing[@]} -gt 0 ]; then
  git fetch --no-tags --quiet --upload-pack='git -c safe.directory=* -c uploadpack.allowAnySHA1InWant=true upload-pack' "$old" "${missing[@]}"
fi
echo "참조 커밋 $(wc -w <<<"$wanted")개 중 새로 가져온 커밋 ${#missing[@]}개"
