from __future__ import annotations

import subprocess
from pathlib import Path

from traeclaw.tasks import cp


def test_default_project_root_is_standalone_repo(monkeypatch):
    monkeypatch.delenv("TRAECLAW_PROJECT_ROOT", raising=False)

    expected = Path(__file__).resolve().parents[1]
    assert cp.project_root() == expected
    assert cp.scripts_dir() == expected / "scripts" / "cp"
    assert (cp.scripts_dir() / "fetch_ssq.py").is_file()


def test_outer_project_root_keeps_nested_code_layout_compatibility(monkeypatch, tmp_path):
    nested = tmp_path / "code"
    (nested / "scripts" / "cp").mkdir(parents=True)
    (nested / "data").mkdir()
    monkeypatch.setenv("TRAECLAW_PROJECT_ROOT", str(tmp_path))

    assert cp.project_root() == tmp_path
    assert cp.layout_root() == nested
    assert cp.scripts_dir() == nested / "scripts" / "cp"
    assert cp.db_path() == nested / "data" / "traeclaw.sqlite3"


def test_fetch_timeout_returns_structured_failure(monkeypatch, tmp_path):
    (tmp_path / "scripts" / "cp").mkdir(parents=True)
    monkeypatch.setenv("TRAECLAW_PROJECT_ROOT", str(tmp_path))

    def raise_timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], 180, output="partial", stderr="slow")

    monkeypatch.setattr(cp.subprocess, "run", raise_timeout)

    result = cp.fetch_latest()

    assert result["mode"] == "fetch_failed"
    assert result["error_type"] == "timeout"
    assert result["stdout"] == "partial"
    assert result["stderr"] == "slow"
    assert "超时" in result["summary_text"]


def test_fetch_start_failure_returns_structured_failure(monkeypatch, tmp_path):
    (tmp_path / "scripts" / "cp").mkdir(parents=True)
    monkeypatch.setenv("TRAECLAW_PROJECT_ROOT", str(tmp_path))

    def raise_os_error(*args, **kwargs):
        raise OSError("python unavailable")

    monkeypatch.setattr(cp.subprocess, "run", raise_os_error)

    result = cp.fetch_latest()

    assert result["mode"] == "fetch_failed"
    assert result["error_type"] == "os_error"
    assert result["stderr"] == "python unavailable"
    assert "启动失败" in result["summary_text"]


def test_prediction_summary_keeps_four_budget_tiers():
    result = {
        "issue_code": "2026092",
        "plans": [
            {"plan_type": "main", "summary": {"sample_reds": ["02,05,06,14,15,18,24,28"], "blues": "03", "cost": 56}},
            {"plan_type": "reference", "summary": {"sample_reds": ["02,05,06,07,14,15,18,24,28"], "blues": "03", "cost": 168}},
            {"plan_type": "budget_500", "summary": {"sample_reds": ["02,05,06,07,14,15,18,24,28,30"], "blues": "03", "cost": 420}},
            {"plan_type": "budget_1000", "summary": {"sample_reds": ["02,05,06,07,10,14,15,18,24,28,30"], "blues": "03", "cost": 924}},
        ],
    }

    assert cp._prediction_summary(result) == "\n".join([
        "第 2026092 期预测",
        " 8+1:  红球 02,05,06,14,15,18,24,28，蓝球 03，成本 56 元",
        " 9+1:  红球 02,05,06,07,14,15,18,24,28，蓝球 03，成本 168 元",
        "10+1: 红球 02,05,06,07,14,15,18,24,28,30，蓝球 03，成本 420 元",
        "11+1: 红球 02,05,06,07,10,14,15,18,24,28,30，蓝球 03，成本 924 元",
    ])


def test_settlement_summary_keeps_four_budget_tiers():
    result = {
        "mode": "settled",
        "issue_code": "2026088",
        "draw": {"reds": [6, 7, 11, 18, 22, 33], "blue": 5},
        "plans": [
            {"plan_type": "main", "summary": {"sample_reds": ["01,05,07,10,14,24,28,29"], "blues": "03", "cost": 56}, "result": {"total_cost": 56, "total_bonus": 0}},
            {"plan_type": "reference", "summary": {"sample_reds": ["01,05,07,10,14,15,24,28,29"], "blues": "03", "cost": 168}, "result": {"total_cost": 168, "total_bonus": 0}},
            {"plan_type": "budget_500", "summary": {"sample_reds": ["01,05,07,10,14,15,16,24,28,29"], "blues": "03", "cost": 420}, "result": {"total_cost": 420, "total_bonus": 0}},
            {"plan_type": "budget_1000", "summary": {"sample_reds": ["01,05,07,10,14,15,16,24,28,29,30"], "blues": "03", "cost": 924}, "result": {"total_cost": 924, "total_bonus": 0}},
        ],
    }

    assert cp._settle_summary(result) == "\n".join([
        "第 2026088 期复盘",
        "开奖号码：红球 06,07,11,18,22,33｜蓝球 05",
        "",
        "主推 8+1: 红球 01,05,07,10,14,24,28,29，蓝球 03，成本 56 元",
        "中獎金額：0元",
        "",
        "参考 9+1: 红球 01,05,07,10,14,15,24,28,29，蓝球 03，成本 168 元",
        "中獎金額：0元",
        "",
        "500元方案: 红球 01,05,07,10,14,15,16,24,28,29，蓝球 03，成本 420 元",
        "中獎金額：0元",
        "",
        "1000元方案: 红球 01,05,07,10,14,15,16,24,28,29,30，蓝球 03，成本 924 元",
        "中獎金額：0元",
    ])
