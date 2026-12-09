from __future__ import annotations

import json
import hmac
import mimetypes
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from .app import TraeclawApp


_FAILED_ATTEMPTS: dict[str, list[float]] = {}
_FAILED_ATTEMPTS_LOCK = threading.Lock()
_SESSION_UPDATE_LOCK = threading.Lock()
MAX_JSON_BODY_BYTES = 1_048_576


def get_client_ip(handler: BaseHTTPRequestHandler) -> str:
    if os.environ.get("TRAECLAW_TRUST_PROXY") == "1":
        forwarded = handler.headers.get("X-Forwarded-For")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return handler.client_address[0] if handler.client_address else "127.0.0.1"


def check_ip_rate_limit(ip: str) -> bool:
    import time
    now = time.time()
    with _FAILED_ATTEMPTS_LOCK:
        attempts = _FAILED_ATTEMPTS.get(ip, [])
        recent = [t for t in attempts if now - t < 300]
        _FAILED_ATTEMPTS[ip] = recent
        return len(recent) >= 5


def record_failed_ip_attempt(ip: str) -> None:
    import time
    now = time.time()
    with _FAILED_ATTEMPTS_LOCK:
        attempts = _FAILED_ATTEMPTS.get(ip, [])
        attempts.append(now)
        _FAILED_ATTEMPTS[ip] = attempts


def reset_ip_attempts(ip: str) -> None:
    with _FAILED_ATTEMPTS_LOCK:
        _FAILED_ATTEMPTS.pop(ip, None)


class TraeclawRequestHandler(BaseHTTPRequestHandler):
    app: TraeclawApp

    def log_message(self, format: str, *args: Any) -> None:
        return

    def is_authenticated(self) -> bool:
        if os.environ.get("TRAECLAW_TESTING") == "1" and self.headers.get("X-Test-Force-Auth") != "1":
            return True

        token = self._request_token()
        if not token:
            return False

        from datetime import datetime, timezone
        from .auth import digest_session_token
        try:
            sessions_str = self.app.db.get_setting("login.session_tokens", "[]")
            sessions = json.loads(sessions_str)
            if not isinstance(sessions, list):
                return False
            now = datetime.now(timezone.utc).isoformat()

            valid_sessions = []
            is_valid = False
            migrated = False
            for s in sessions:
                if not isinstance(s, dict) or s.get("expires_at", "") <= now:
                    continue
                token_hash = str(s.get("token_hash") or "")
                # Migrate legacy plaintext sessions on first use, without
                # keeping the presented credential in the database.
                if not token_hash and s.get("token"):
                    legacy = str(s.get("token"))
                    token_hash = digest_session_token(legacy)
                    migrated = True
                if token_hash:
                    normalized = {"token_hash": token_hash, "expires_at": s["expires_at"]}
                    valid_sessions.append(normalized)
                    if hmac.compare_digest(token_hash, digest_session_token(token)):
                        is_valid = True

            if migrated or len(valid_sessions) != len(sessions):
                with _SESSION_UPDATE_LOCK:
                    self.app.db.set_setting("login.session_tokens", json.dumps(valid_sessions))

            return is_valid
        except Exception:
            return False

    def _request_token(self) -> str:
        from http.cookies import SimpleCookie

        cookie_header = self.headers.get("Cookie") or ""
        try:
            cookie = SimpleCookie(cookie_header)
            if "token" in cookie and cookie["token"].value:
                return cookie["token"].value.strip()
        except Exception:
            pass
        auth_header = self.headers.get("Authorization") or ""
        if auth_header.startswith("Bearer "):
            return auth_header[7:].strip()
        return ""

    def _session_cookie(self, token: str, max_age: int) -> str:
        secure = os.environ.get("TRAECLAW_FORCE_SECURE_COOKIE") == "1"
        if os.environ.get("TRAECLAW_TRUST_PROXY") == "1":
            secure = secure or self.headers.get("X-Forwarded-Proto", "").lower() == "https"
        secure_flag = "; Secure" if secure else ""
        return f"token={token}; Path=/; HttpOnly{secure_flag}; Max-Age={max_age}; SameSite=Strict"

    def do_GET(self) -> None:
        try:
            self._handle_GET()
        except ValueError as exc:
            self.write_json({"error": str(exc)}, status=400)
        except Exception as exc:
            import traceback
            traceback.print_exc()
            self.write_json({"error": f"服务器内部错误: {str(exc)}"}, status=500)

    def _handle_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        # Public routes accessible without authentication
        public_paths = {"/login", "/api/login", "/api/captcha", "/styles.css"}

        if path not in public_paths:
            if not self.is_authenticated():
                if path.startswith("/api/"):
                    self.write_json({"error": "Unauthorized"}, status=401)
                else:
                    self.send_response(302)
                    self.send_header("Location", "/login")
                    self.end_headers()
                return

        if path == "/login" and self.is_authenticated():
            self.send_response(302)
            self.send_header("Location", "/")
            self.end_headers()
            return

        if path == "/api/captcha":
            from .captcha import generate_captcha
            cid, svg_data = generate_captcha()
            self.write_json({"ok": True, "captcha_id": cid, "captcha_svg": svg_data})
            return

        if path == "/api/tasks":
            self.write_json({"tasks": self.app.list_task_cards(), "agents": self.app.list_agent_cards()})
            return
        if path.startswith("/api/tasks/") and path.endswith("/config"):
            task_id = unquote(path[len("/api/tasks/") : -len("/config")])
            from .runner import TASK_FILE_MAP
            files = TASK_FILE_MAP.get(task_id, [])
            if files:
                config_key = f"file:{files[0]}"
                content = self.app.db.get_setting(config_key, "")
                if not content:
                    try:
                        with open(self.app.project_root / files[0], "r", encoding="utf-8") as f:
                            content = f.read()
                    except Exception:
                        if task_id == "mfood.order_monitor":
                            content = '{\n  "takeout_threshold": 300,\n  "market_threshold": 300\n}'
                        else:
                            content = "{}"
                self.write_json({
                    "task_id": task_id,
                    "config_key": config_key,
                    "config_content": content,
                    "has_config": True
                })
            else:
                self.write_json({
                    "task_id": task_id,
                    "config_key": None,
                    "config_content": None,
                    "has_config": False
                })
            return
        if path.startswith("/api/task-groups/") and path.endswith("/runs"):
            agent_id = unquote(path[len("/api/task-groups/") : -len("/runs")])
            query_params = parse_qs(parsed.query)
            limit = _parse_limit(query_params.get("limit", ["10"])[0])
            offset_val = query_params.get("offset", ["0"])[0]
            try:
                offset = int(offset_val)
            except ValueError:
                offset = 0
            try:
                self.write_json(self.app.list_agent_runs(agent_id, limit=limit, offset=offset))
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
            return
        if path == "/api/settings/telegram":
            self.write_json({"settings": self.app.get_telegram_settings()})
            return
        if path == "/api/settings/ai":
            self.write_json({"settings": self.app.get_ai_settings()})
            return
        if path == "/api/telegram/listener":
            self.write_json({"listener": self.app.get_telegram_listener()})
            return
        if path == "/api/health":
            self.write_json(self.app.get_health())
            return
        if path == "/api/telegram/ai-jobs":
            self.write_json({"jobs": self.app.list_ai_jobs(limit=50)})
            return
        if path == "/api/settings/mfood":
            self.write_json({"settings": self.app.get_mfood_settings()})
            return
        if path == "/api/settings/facebook":
            self.write_json({"settings": self.app.get_facebook_settings()})
            return
        if path == "/api/settings/browser":
            self.write_json({"settings": self.app.get_browser_settings()})
            return
        if path == "/api/settings/account":
            self.write_json({"username": self.app.db.get_setting("login.username", "")})
            return

        self.serve_static(path)

    def do_POST(self) -> None:
        try:
            self._handle_POST()
        except ValueError as exc:
            self.write_json({"error": str(exc)}, status=400)
        except Exception as exc:
            import traceback
            traceback.print_exc()
            self.write_json({"error": f"服务器内部错误: {str(exc)}"}, status=500)

    def _handle_POST(self) -> None:
        path = urlparse(self.path).path

        if path == "/api/login":
            ip = get_client_ip(self)
            if check_ip_rate_limit(ip):
                self.write_json({"error": "尝试登录失败次数过多，已被锁定5分钟，请稍后再试"}, status=429)
                return

            payload = self.read_json()
            password = payload.get("password", "")
            captcha_id = payload.get("captcha_id", "")
            captcha_code = payload.get("captcha_code", "")

            # Verify CAPTCHA (Allow unit tests to bypass captcha if skip_captcha is set)
            import os
            is_testing = os.environ.get("TRAECLAW_TESTING") == "1"
            if not (is_testing and payload.get("skip_captcha")):
                from .captcha import verify_captcha
                if not captcha_id or not verify_captcha(captcha_id, captcha_code):
                    record_failed_ip_attempt(ip)
                    self.write_json({"error": "人机验证码错误或已过期"}, status=400)
                    return

            from .auth import digest_session_token, hash_password, new_session_token, password_is_strong, verify_password
            username = str(payload.get("username") or "").strip()
            configured_username = self.app.db.get_setting("login.username", "").strip()
            if not username and is_testing:
                username = configured_username or "llzh"
            db_pbkdf2 = self.app.db.get_setting("login.password_hash", "")
            password_matched = bool(configured_username and username == configured_username and db_pbkdf2 and verify_password(password, db_pbkdf2))

            # Legacy MD5 is a one-time migration escape hatch only when
            # explicitly enabled. It is disabled for normal deployments.
            legacy_allowed = is_testing or os.environ.get("TRAECLAW_ALLOW_LEGACY_MD5") == "1"
            if not password_matched and legacy_allowed and (not configured_username or username == configured_username):
                import hashlib
                db_hash = self.app.db.get_setting("login.password_md5", "")
                input_hash = hashlib.md5(password.encode("utf-8")).hexdigest()
                password_matched = bool(db_hash and (input_hash == db_hash or (is_testing and password == db_hash)))
                if password_matched and not is_testing and password != db_hash:
                    self.app.db.set_setting("login.password_hash", hash_password(password), is_secret=True)
                    self.app.db.set_setting("login.password_md5", "", is_secret=True)
                    self.app.db.set_setting("login.username", username)

            if password_matched:
                reset_ip_attempts(ip)
                from datetime import datetime, timedelta, timezone
                token = new_session_token()
                expires_at = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()

                sessions_str = self.app.db.get_setting("login.session_tokens", "[]")
                try:
                    sessions = json.loads(sessions_str)
                except Exception:
                    sessions = []
                if not isinstance(sessions, list):
                    sessions = []
                sessions = [s for s in sessions if isinstance(s, dict) and s.get("expires_at", "") > datetime.now(timezone.utc).isoformat()]
                sessions.append({"token_hash": digest_session_token(token), "expires_at": expires_at})
                sessions = sessions[-20:]
                self.app.db.set_setting("login.session_tokens", json.dumps(sessions))

                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Set-Cookie", self._session_cookie(token, 604800))
                self.end_headers()
                result = {"ok": True}
                if is_testing:
                    result["token"] = token
                self.wfile.write(json.dumps(result).encode("utf-8"))
            else:
                record_failed_ip_attempt(ip)
                self.write_json({"error": "密码不正确"}, status=401)
            return

        # Check authentication for other POST paths
        if not self.is_authenticated():
            self.write_json({"error": "Unauthorized"}, status=401)
            return

        if path == "/api/restart":
            import sys
            import subprocess
            import os
            self.write_json({"ok": True, "message": "正在重启服务..."})
            cmd = [
                sys.executable,
                "-c",
                "import time, subprocess, sys; time.sleep(1.5); subprocess.Popen(sys.argv[1:])",
                sys.executable
            ] + sys.argv
            subprocess.Popen(cmd, cwd=str(self.app.project_root))
            import signal
            os.kill(os.getpid(), signal.SIGTERM)
            return

        if path == "/api/logout":
            token = self._request_token()
            if token:
                from .auth import digest_session_token
                sessions_str = self.app.db.get_setting("login.session_tokens", "[]")
                try:
                    sessions = json.loads(sessions_str)
                    token_hash = digest_session_token(token)
                    sessions = [
                        s for s in sessions
                        if s.get("token_hash") != token_hash and s.get("token") != token
                    ]
                    self.app.db.set_setting("login.session_tokens", json.dumps(sessions))
                except Exception:
                    pass

            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Set-Cookie", self._session_cookie("", 0))
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode("utf-8"))
            return

        if path == "/api/settings/account":
            payload = self.read_json()
            username = str(payload.get("username") or "").strip()
            old_password = str(payload.get("old_password") or "")
            new_password = str(payload.get("new_password") or "")
            if not username:
                self.write_json({"error": "账号不能为空"}, status=400)
                return
            from .auth import hash_password, password_is_strong, verify_password
            if not password_is_strong(new_password):
                self.write_json({"error": "新密码至少需要 12 位字符"}, status=400)
                return
            configured_hash = self.app.db.get_setting("login.password_hash", "")
            old_ok = bool(configured_hash and verify_password(old_password, configured_hash))
            if not old_ok and os.environ.get("TRAECLAW_TESTING") == "1":
                import hashlib
                legacy = self.app.db.get_setting("login.password_md5", "")
                old_ok = bool(legacy and (old_password == legacy or hashlib.md5(old_password.encode()).hexdigest() == legacy))
            if not old_ok:
                self.write_json({"error": "原密码不正确"}, status=401)
                return
            self.app.db.set_setting("login.username", username)
            self.app.db.set_setting("login.password_hash", hash_password(new_password), is_secret=True)
            self.app.db.set_setting("login.password_md5", "", is_secret=True)
            current_token = self._request_token()
            from .auth import digest_session_token
            if current_token:
                from datetime import datetime, timedelta, timezone
                expires = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
                self.app.db.set_setting(
                    "login.session_tokens",
                    json.dumps([{"token_hash": digest_session_token(current_token), "expires_at": expires}]),
                )
            else:
                self.app.db.set_setting("login.session_tokens", "[]")
            self.write_json({"ok": True, "username": username})
            return

        if path == "/api/agents/reorder":
            payload = self.read_json()
            order = payload.get("order") or []
            self.app.save_agent_order(order)
            self.write_json({"ok": True})
            return
        if path == "/api/tasks/reorder":
            payload = self.read_json()
            agent_id = payload.get("agent_id")
            order = payload.get("order") or []
            if agent_id:
                self.app.save_task_order(agent_id, order)
            self.write_json({"ok": True})
            return
        if path == "/api/settings/telegram":
            payload = self.read_json()
            settings = self.app.save_telegram_settings(payload)
            self.write_json({"settings": settings})
            return
        if path == "/api/settings/ai":
            payload = self.read_json()
            settings = self.app.save_ai_settings(payload)
            self.write_json({"settings": settings})
            return
        if path == "/api/settings/ai/test":
            payload = self.read_json()
            try:
                result = self.app.test_ai_settings(payload)
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
                return
            except Exception as exc:
                self.write_json({"error": str(exc)}, status=502)
                return
            self.write_json({"result": result})
            return
        if path == "/api/telegram/listener":
            payload = self.read_json()
            try:
                listener = self.app.save_telegram_listener(payload)
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
                return
            self.write_json({"listener": listener})
            return
        if path == "/api/telegram/listener/poll":
            try:
                listener = self.app.poll_telegram_listener()
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
                return
            except Exception as exc:
                self.write_json({"error": str(exc)}, status=502)
                return
            self.write_json({"listener": listener})
            return
        if path == "/api/health/test":
            self.write_json(self.app.test_health())
            return
        if path.startswith("/api/telegram/ai-jobs/") and path.endswith("/retry"):
            job_id_text = path[len("/api/telegram/ai-jobs/") : -len("/retry")]
            try:
                job_id = int(job_id_text)
                job = self.app.retry_ai_job(job_id)
            except ValueError:
                self.write_json({"error": "Invalid AI job ID"}, status=400)
                return
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
                return
            except Exception as exc:
                self.write_json({"error": str(exc)}, status=500)
                return
            self.write_json({"job": job})
            return
        if path == "/api/settings/mfood":
            payload = self.read_json()
            settings = self.app.save_mfood_settings(payload)
            self.write_json({"settings": settings})
            return
        if path == "/api/settings/facebook":
            payload = self.read_json()
            settings = self.app.save_facebook_settings(payload)
            self.write_json({"settings": settings})
            return
        if path == "/api/settings/browser":
            payload = self.read_json()
            settings = self.app.save_browser_settings(payload)
            self.write_json({"settings": settings})
            return

        if path == "/api/settings/mfood/check":
            res = self.app.check_mfood_token()
            self.write_json(res)
            return
        if path == "/api/settings/mfood/login":
            res = self.app.login_mfood()
            if not res.get("ok"):
                self.write_json({"error": res.get("error", "Login failed")}, status=500)
            else:
                self.write_json(res)
            return

        if path.startswith("/api/task-groups/") and path.endswith("/alias"):
            agent_id = unquote(path[len("/api/task-groups/") : -len("/alias")])
            payload = self.read_json()
            try:
                task_group = self.app.save_agent_alias(agent_id, payload)
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
                return
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
                return
            self.write_json({"task": task_group})
            return
        if path.startswith("/api/tasks/") and path.endswith("/schedule"):
            task_id = unquote(path[len("/api/tasks/") : -len("/schedule")])
            payload = self.read_json()
            try:
                schedule = self.app.save_task_schedule(task_id, payload)
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
                return
            except ValueError as exc:
                self.write_json({"error": str(exc)}, status=400)
                return
            self.write_json({"schedule": schedule})
            return
        if path.startswith("/api/tasks/") and path.endswith("/run"):
            task_id = path[len("/api/tasks/") : -len("/run")]
            payload = self.read_json()
            send_to_telegram = bool(payload.get("send_to_telegram", False))
            try:
                result = self.app.run_task(task_id, trigger_type="manual", send_to_telegram=send_to_telegram)
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
                return
            self.write_json({"run": result})
            return
        if path.startswith("/api/tasks/") and path.endswith("/enabled"):
            task_id = path[len("/api/tasks/") : -len("/enabled")]
            payload = self.read_json()
            try:
                self.app.set_task_enabled(task_id, bool(payload.get("enabled")))
            except KeyError as exc:
                self.write_json({"error": str(exc)}, status=404)
                return
            self.write_json({"ok": True})
            return
        if path.startswith("/api/runs/") and path.endswith("/delete"):
            try:
                run_id = int(path[len("/api/runs/") : -len("/delete")])
                self.app.delete_run(run_id)
            except ValueError as exc:
                self.write_json({"error": "Invalid run ID"}, status=400)
                return
            self.write_json({"ok": True})
            return
        if path.startswith("/api/tasks/") and path.endswith("/config"):
            task_id = unquote(path[len("/api/tasks/") : -len("/config")])
            payload = self.read_json()
            new_content = payload.get("config_content", "")
            try:
                json.loads(new_content)
            except Exception as exc:
                self.write_json({"error": f"JSON 格式不合法: {str(exc)}"}, status=400)
                return
            from .runner import TASK_FILE_MAP
            files = TASK_FILE_MAP.get(task_id, [])
            if not files:
                self.write_json({"error": "该子任务无需外部配置文件"}, status=400)
                return
            config_key = f"file:{files[0]}"
            self.app.db.set_setting(config_key, new_content)
            self.write_json({"success": True})
            return
        self.write_json({"error": "Not found"}, status=404)

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        if length > MAX_JSON_BODY_BYTES:
            raise ValueError("请求体过大")
        raw = self.rfile.read(length).decode("utf-8")
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return payload

    def write_json(self, payload: dict[str, Any], status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def serve_static(self, path: str) -> None:
        web_root = Path(__file__).resolve().parents[1] / "web"
        static_routes = {
            "": "index.html",
            "/": "index.html",
            "/settings": "settings.html",
            "/login": "login.html",
        }
        rel = static_routes.get(path, path.lstrip("/"))
        target = (web_root / rel).resolve()
        try:
            target.relative_to(web_root.resolve())
        except ValueError:
            self.write_json({"error": "Not found"}, status=404)
            return
        if not target.exists() or not target.is_file():
            self.write_json({"error": "Not found"}, status=404)
            return
        body = target.read_bytes()
        content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if target.suffix in {".html", ".css", ".js"}:
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store" if target.suffix == ".html" else "public, max-age=300")
        self.end_headers()
        self.wfile.write(body)


def make_server(address: tuple[str, int], app: TraeclawApp) -> ThreadingHTTPServer:
    class Handler(TraeclawRequestHandler):
        pass

    Handler.app = app
    return ThreadingHTTPServer(address, Handler)


def _parse_limit(value: str) -> int | None:
    if value == "all":
        return None
    limit = int(value)
    if limit < 1:
        raise ValueError("Limit must be greater than 0")
    return limit
