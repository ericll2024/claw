#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT"
OUT=$(python3 scripts/cp/predict_and_record.py "$@")
echo "$OUT"
SUMMARY=$(python3 - <<'PY' "$OUT"
import json, sys
obj=json.loads(sys.argv[1])
plans=obj.get('plans', [])
lines=[]
lines.append(f"第 {obj['issue_code']} 期预测")
label_map={
    'main': ' 8+1:  ',
    'reference': ' 9+1:  ',
    'budget_500': '10+1: ',
    'budget_1000': '11+1: '
}
for plan in plans[:4]:
    summary=plan.get('summary') or {}
    label=label_map.get(plan.get('plan_type'), f"{plan.get('plan_type', '')}: ")
    sample=(summary.get('sample_reds') or [''])[0]
    lines.append(f"{label}红球 {sample}，蓝球 {summary.get('blues','')}，成本 {summary.get('cost',0)} 元")
print('\n'.join(lines))
PY
)
printf "\n%s\n" "$SUMMARY"
