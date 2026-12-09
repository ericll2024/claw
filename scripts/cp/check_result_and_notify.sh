#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT"
FETCH=$(python3 scripts/cp/fetch_ssq.py --mode latest --latest-pages 1 2>/tmp/cp_ssq_result.err || true)
if [ -n "$FETCH" ]; then
  echo "$FETCH"
fi
OUT=$(python3 scripts/cp/settle_prediction.py --latest)
echo "$OUT"
MODE=$(python3 - <<'PY' "$OUT"
import json, sys
obj=json.loads(sys.argv[1])
print(obj.get('mode',''))
PY
)
if [ "$MODE" = "settled" ] || [ "$MODE" = "already_settled" ]; then
  SUMMARY=$(python3 - <<'PY' "$OUT"
import json, sys
obj=json.loads(sys.argv[1])
draw=obj['draw']
lines=[f"第 {obj['issue_code']} 期复盘", f"开奖号码：红球 {','.join(f'{x:02d}' for x in draw['reds'])}｜蓝球 {draw['blue']:02d}"]
label_map={'main':'主推 8+1','reference':'参考 9+1','budget_500':'500元方案','budget_1000':'1000元方案'}
for plan in obj.get('plans', [])[:4]:
    result=plan.get('result') or {}
    summary=plan.get('summary') or {}
    label=label_map.get(plan['plan_type'], plan['plan_type'])
    sample=(summary.get('sample_reds') or [''])[0]
    lines.append(f"\n{label}: 红球 {sample}，蓝球 {summary.get('blues','')}，成本 {result.get('total_cost', summary.get('cost',0))} 元")
    lines.append(f"中獎金額：{result.get('total_bonus', 0)}元")
print('\n'.join(lines))
PY
)
  printf "\n%s\n" "$SUMMARY"
fi
