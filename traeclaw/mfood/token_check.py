from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from ..db import AppDatabase
from .login import MFoodLogin

TZ = ZoneInfo("Asia/Shanghai")

class MFoodTokenCheck:
    def __init__(self, db: AppDatabase, project_root: str | Path):
        self.db = db
        self.project_root = Path(project_root)

    def run(self) -> dict[str, Any]:
        now_str = datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")
        self.db.set_setting("mfood.login.last_check_time", now_str)

        lock_owner = self.db.try_acquire_lock("mfood.token.refresh", ttl_seconds=90)
        if not lock_owner:
            return {
                "ok": True,
                "status": "locked",
                "skipped": True,
                "business_status": "unknown",
                "message": "已有 mFood Token 检查或刷新任务正在执行，本次跳过",
                "checked_at": now_str,
            }

        try:
            login_handler = MFoodLogin(self.db, self.project_root)
            token = self.db.get_setting("mfood.login.token", "").strip()

            if token:
                ok, msg = login_handler.validate_token(token)
                if ok:
                    return self._success("valid", f"Token 有效 (用户: {msg})", token, now_str)

                # Token is invalid; refresh and let MFoodLogin verify the new
                # credential before it is persisted. Test doubles may return
                # a token directly, which keeps the existing unit contract.
                return self._refresh(login_handler, now_str, f"Token 校验失败：{msg}")

            return self._refresh(login_handler, now_str, "Token 未配置")
        except Exception as exc:
            return self._failure("relogin_failed", f"mFood Token 刷新失败：{str(exc)[:300]}", now_str)
        finally:
            self.db.release_lock("mfood.token.refresh", lock_owner)

    def _refresh(self, login_handler: MFoodLogin, now_str: str, reason: str) -> dict[str, Any]:
        try:
            res = login_handler.get_token(force_refresh=True)
            new_token = str((res or {}).get("token") or "").strip()
            if len(new_token) < 8:
                return self._failure("relogin_no_token", f"{reason}，登录未返回有效 Token", now_str)
            return self._success("relogged", "Token 已失效或缺失，自动重新登录成功", new_token, now_str)
        except Exception as exc:
            return self._failure("relogin_failed", f"{reason}，自动重新登录失败：{str(exc)[:300]}", now_str)

    def _success(self, status: str, message: str, token: str, now_str: str) -> dict[str, Any]:
        previous = self.db.get_setting("mfood.login.token_state", "unknown")
        self.db.set_setting("mfood.login.token_state", "valid")
        self.db.set_setting("mfood.login.token_fingerprint", hashlib.sha256(token.encode()).hexdigest()[:12])
        self.db.set_setting("mfood.login.last_validated_at", now_str)
        self.db.set_setting("mfood.login.consecutive_failures", "0")
        recovered = previous in {"invalid", "degraded", "unconfigured"}
        notify = recovered and self.db.get_setting("mfood.login.last_notified_state", "") != "valid"
        if notify:
            self.db.set_setting("mfood.login.last_notified_state", "valid")
        return {
            "ok": True,
            "status": status,
            "business_status": "normal",
            "notify": notify,
            "message": message,
            "checked_at": now_str,
        }

    def _failure(self, status: str, message: str, now_str: str) -> dict[str, Any]:
        try:
            failures = int(self.db.get_setting("mfood.login.consecutive_failures", "0")) + 1
        except ValueError:
            failures = 1
        state = "invalid" if failures >= 3 else "degraded"
        previous = self.db.get_setting("mfood.login.token_state", "unknown")
        self.db.set_setting("mfood.login.consecutive_failures", str(failures))
        self.db.set_setting("mfood.login.token_state", state)
        self.db.set_setting("mfood.login.last_error", message[:500])
        notify = state == "invalid" and previous != "invalid"
        if notify:
            self.db.set_setting("mfood.login.last_notified_state", state)
        return {
            "ok": False,
            "status": status,
            "business_status": "alert",
            "notify": notify,
            "message": f"{message} (连续失败 {failures} 次)",
            "checked_at": now_str,
        }

def main(argv: list[str] | None = None) -> int:
    root = Path(os.environ.get("TRAECLAW_PROJECT_ROOT", Path(__file__).resolve().parents[3])).resolve()
    db_path = Path(os.environ.get("TRAECLAW_DB_PATH", root / "data" / "traeclaw.sqlite3"))
    db = AppDatabase(db_path)
    db.initialize()
    
    checker = MFoodTokenCheck(db, root)
    result = checker.run()
    
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] or result.get("skipped") else 1

if __name__ == "__main__":
    raise SystemExit(main())
