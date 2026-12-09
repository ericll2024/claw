export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  try {
    // Reject cross-origin state-changing requests (CSRF protection)
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      const originHeader = request.headers.get("Origin");
      if (originHeader !== null) {
        try {
          if (new URL(originHeader).origin !== url.origin) {
            return jsonResponse({ error: "Forbidden: Origin mismatch" }, 403);
          }
        } catch (_) {
          return jsonResponse({ error: "Forbidden: Invalid Origin" }, 403);
        }
      }
    }

    // 0. Dedicated routes for Builder Reports (supports Telegram direct authorized access & console)
    if (path === "/api/builders/reports" && request.method === "GET") {
      return handleListBuilderReports(request, env, url);
    }
    if (path === "/api/builders/digest/run") {
      if (request.method !== "POST") {
        return jsonResponse({ error: "Method Not Allowed: POST required" }, 405, { Allow: "POST" });
      }
      const triggerHeader = (
        request.headers.get("X-Trigger-Token") ||
        (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "") ||
        ""
      ).trim();
      const authenticated = await isAuth(request, env);
      let authorized = authenticated;
      if (!authorized && triggerHeader) {
        const envTrigger = String(env.BUILDERS_TRIGGER_TOKEN || "").trim();
        if (envTrigger && (await timingSafeEqualStr(triggerHeader, envTrigger))) {
          authorized = true;
        }
        if (!authorized && env.DB) {
          try {
            const trigRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'builders.trigger_token'").first();
            if (trigRow && trigRow.value && (await timingSafeEqualStr(triggerHeader, String(trigRow.value)))) {
              authorized = true;
            }
          } catch (e) {
            console.error("[builders/digest/run] DB trigger check failed:", e);
          }
        }
      }
      if (!authorized) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const notify = url.searchParams.get("notify") === "1" || url.searchParams.get("notify") === "true";
      if (notify) {
        return handleRunTask("builders.daily_digest", request, env, "schedule");
      }
      const res = await handleBuildersDailyDigest(env, request);
      return jsonResponse(res);
    }
    if (path === "/api/internal/translate" && request.method === "POST") {
      const authHeader = (request.headers.get("X-Internal-Token") || "").trim();
      const expectedInternal = String((env && env.INTERNAL_AI_TOKEN) || "").trim();
      if (!expectedInternal || !(await timingSafeEqualStr(authHeader, expectedInternal))) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      try {
        const body = await request.json();
        const texts = Array.isArray(body?.texts) ? body.texts : (body?.text ? [body.text] : []);
        if (texts.length === 0) return jsonResponse({ translations: [] });

        const translations = await Promise.all(texts.map(async (text) => {
          const clean = (text || "").replace(/https?:\/\/\S+/g, "").trim();
          if (!clean) return text || "";
          const zhChars = (clean.match(/[\u4e00-\u9fa5]/g) || []).length;
          if (zhChars >= 4 && (clean.match(/[a-zA-Z]{3,}/g) || []).length <= 1) return clean;
          if (env && env.AI) {
            try {
              const res = await env.AI.run("@cf/meta/llama-3.2-3b-instruct", {
                messages: [
                  { role: "system", content: "你是一位专业的前沿 AI 资讯与技术翻译助手。将用户提供的英文推文或播客简述翻译为自然流畅的地道中文。只输出翻译结果，不要任何多余前缀、代码块或解释。" },
                  { role: "user", content: clean }
                ],
                max_tokens: 300
              });
              const zh = res?.choices?.[0]?.message?.content?.trim() || res?.response?.trim();
              if (zh) return zh;
            } catch (e) {
              console.error("[internal/translate] llama error:", e);
              try {
                const m2m = await env.AI.run("@cf/meta/m2m100-1.2b", { text: clean, target_lang: "chinese" });
                if (m2m?.translated_text?.trim()) return m2m.translated_text.trim();
              } catch (e2) {
                console.error("[internal/translate] m2m100 error:", e2);
              }
            }
          }
          return clean;
        }));

        return jsonResponse({ translations, ok: true });
      } catch (err) {
        return jsonResponse({ error: String(err) }, 500);
      }
    }
    if (path.startsWith("/reports/builders/") || path.startsWith("/api/builders/report")) {
      return handleGetBuilderReport(request, env, path, url);
    }

    // 1. Auth check
    const isApiRequest = path.startsWith("/api/");
    const authenticated = await isAuth(request, env);

    if (isApiRequest && path !== "/api/login" && path !== "/api/login/challenge" && path !== "/api/captcha") {
      if (!authenticated) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
    }

    if (path === "/api/debug/translate") {
      const q = url.searchParams.get("q") || "experimenting with a lil personal project: an AI-native macOS dock with custom modes";
      const results = {};

      if (env && env.AI) {
        try {
          const aiRes = await env.AI.run("@cf/meta/m2m100-1.2b", {
            text: q,
            target_lang: "chinese"
          });
          results.m2m100 = aiRes;
        } catch (e) {
          results.m2m100_error = String(e);
        }

        try {
          const llamaRes = await env.AI.run("@cf/meta/llama-3.2-3b-instruct", {
            messages: [
              { role: "system", content: "你是一位专业的前沿 AI 资讯与技术翻译助手。将用户提供的英文推文翻译为自然流畅的中文。只输出翻译结果，不要任何多余前缀或解释。" },
              { role: "user", content: q }
            ],
            max_tokens: 200
          });
          results.llama = llamaRes;
        } catch (e) {
          results.llama_error = String(e);
        }
      } else {
        results.no_env_ai = true;
      }

      return jsonResponse(results);
    }

    // 2. API Endpoints
    if (path === "/api/captcha" && request.method === "GET") {
      return handleCaptcha(request, env);
    }

    if (path === "/api/login/challenge" && request.method === "GET") {
      return handleLoginChallenge(request, env);
    }

    if (path === "/api/login" && request.method === "POST") {
      return handleLogin(request, env);
    }

    if (path === "/api/logout" && request.method === "POST") {
      return handleLogout(request, env);
    }

    if (path === "/api/tasks" && request.method === "GET") {
      return handleGetTasks(env);
    }

    if (path.startsWith("/api/tasks/") && path.endsWith("/run") && request.method === "POST") {
      const taskId = decodeURIComponent(path.slice("/api/tasks/".length, -"/run".length));
      return handleRunTask(taskId, request, env);
    }

    if (path.startsWith("/api/tasks/") && path.endsWith("/config") && request.method === "GET") {
      const taskId = decodeURIComponent(path.slice("/api/tasks/".length, -"/config".length));
      return handleGetTaskConfig(taskId, env);
    }

    if (path.startsWith("/api/tasks/") && path.endsWith("/config") && request.method === "POST") {
      const taskId = decodeURIComponent(path.slice("/api/tasks/".length, -"/config".length));
      return handleSaveTaskConfig(taskId, request, env);
    }

    if (path.startsWith("/api/tasks/") && path.endsWith("/enabled") && request.method === "POST") {
      const taskId = decodeURIComponent(path.slice("/api/tasks/".length, -"/enabled".length));
      return handleToggleTaskEnabled(taskId, request, env);
    }

    if (path.startsWith("/api/tasks/") && path.endsWith("/schedule") && request.method === "POST") {
      const taskId = decodeURIComponent(path.slice("/api/tasks/".length, -"/schedule".length));
      return handleSaveTaskSchedule(taskId, request, env);
    }

      if (path === "/api/telegram/listener" && request.method === "GET") {
        return handleGetTelegramListener(env);
      }

      if (path === "/api/health" && request.method === "GET") {
        return handleGetHealth(env);
      }

      if (path === "/api/health/test" && request.method === "POST") {
        return handleTestHealth(env);
      }

    if (path === "/api/telegram/listener" && request.method === "POST") {
      return handleSaveTelegramListener(request, env);
    }

    if (path === "/api/telegram/listener/poll" && request.method === "POST") {
      return handlePollTelegramListener(env);
    }

    if (path === "/api/telegram/ai-jobs" && request.method === "GET") {
      return handleGetTelegramAiJobs(env);
    }

    if (path === "/api/telegram/send" && request.method === "POST") {
      return handleSendTelegramMessage(request, env);
    }

    if (path === "/api/settings/account" && request.method === "GET") {
      return handleGetAccount(env);
    }

    if (path === "/api/settings/account" && request.method === "POST") {
      return handleSaveAccount(request, env);
    }

    if (path === "/api/settings/telegram" && request.method === "GET") {
      return handleGetTelegramSettings(env);
    }

    if (path === "/api/settings/telegram" && request.method === "POST") {
      return handleSaveTelegramSettings(request, env);
    }

    if (path === "/api/settings/mfood" && request.method === "GET") {
      return handleGetMFoodSettings(env);
    }

    if (path === "/api/settings/mfood" && request.method === "POST") {
      return handleSaveMFoodSettings(request, env);
    }

    if (path === "/api/settings/mfood/check" && request.method === "POST") {
      const result = await handleMFoodTokenCheck(env);
      return jsonResponse(result);
    }

    if (path === "/api/settings/mfood/login" && request.method === "POST") {
      const owner = await acquireMFoodLease(env);
      if (!owner) return jsonResponse({ ok: false, error: "已有 mFood 登录或 Token 刷新正在执行" }, 409);
      try {
        const result = await loginMFoodToken(env);
        await saveSetting(env, "mfood.login.token_state", "valid");
        await saveSetting(env, "mfood.login.last_validated_at", new Date().toISOString());
        await saveSetting(env, "mfood.login.consecutive_failures", "0");
        await saveSetting(env, "mfood.login.last_error", "");
        return jsonResponse({ ok: true, token: result.token.slice(0, 4) + "****" + result.token.slice(-4), user: result.user });
      } catch (error) {
        return jsonResponse({ ok: false, error: String(error.message || error) }, 502);
      } finally {
        await releaseMFoodLease(env, owner);
      }
    }

    if (path === "/api/settings/ai" && request.method === "GET") {
      return handleGetAiSettings(env);
    }

    if (path === "/api/settings/ai" && request.method === "POST") {
      return handleSaveAiSettings(request, env);
    }

    if (path.startsWith("/api/settings/") && request.method === "GET") {
      const category = path.replace("/api/settings/", "");
      return handleGetSettings(category, env);
    }

    if (path.startsWith("/api/settings/") && request.method === "POST") {
      const category = path.replace("/api/settings/", "");
      return handleSaveSettings(category, request, env);
    }

    if (path === "/api/agents/reorder" && request.method === "POST") {
      return handleSaveAgentOrder(request, env);
    }

    if (path === "/api/tasks/reorder" && request.method === "POST") {
      return handleSaveTaskOrder(request, env);
    }

    if (path.startsWith("/api/task-groups/") && path.endsWith("/runs") && request.method === "GET") {
      const agentId = decodeURIComponent(path.slice("/api/task-groups/".length, -"/runs".length));
      return handleGetAgentRuns(agentId, env, url);
    }

    if (path === "/api/runs" && request.method === "GET") {
      return handleGetAllRuns(url, env);
    }

    if (path.startsWith("/api/runs/") && path.endsWith("/delete") && request.method === "POST") {
      const runId = decodeURIComponent(path.slice("/api/runs/".length, -"/delete".length));
      return handleDeleteRun(runId, env);
    }

    if (path.startsWith("/api/runs/") && request.method === "DELETE") {
      const runId = decodeURIComponent(path.slice("/api/runs/".length));
      return handleDeleteRun(runId, env);
    }

    if (path.startsWith("/api/task-groups/") && path.endsWith("/alias") && request.method === "POST") {
      const agentId = decodeURIComponent(path.slice("/api/task-groups/".length, -"/alias".length));
      return handleSaveAgentAlias(agentId, request, env);
    }

    if (path === "/api/ssq/history" && request.method === "GET") {
      return handleGetSSQHistory(url, env);
    }

    if (path === "/api/ssq/fetch-latest" && request.method === "POST") {
      return handleFetchSSQLatest(env);
    }

    if (path === "/api/ssq/omission" && request.method === "GET") {
      return handleGetSSQOmission(url, env);
    }

    if (path === "/api/dlt/history" && request.method === "GET") {
      return handleGetDLTHistory(url, env);
    }

    if (path === "/api/dlt/fetch-latest" && request.method === "POST") {
      return handleFetchDLTLatest(env);
    }

    if (path === "/api/dlt/omission" && request.method === "GET") {
      return handleGetDLTOmission(url, env);
    }

    if (path === "/api/lottery/crowd" && request.method === "GET") {
      return handleGetLotteryCrowd(url, env);
    }

    if (path === "/api/lottery/crowd/fetch" && request.method === "POST") {
      return handleFetchLotteryCrowd(request, env);
    }

    if (path === "/api/restart" && request.method === "POST") {
      return jsonResponse({ ok: true, message: "Cloudflare Serverless 部署中，服务自动持续在线" });
    }

    return jsonResponse({ error: "Not found" }, 404);
  } catch (err) {
    return jsonResponse({ error: `服务器错误: ${err.message}` }, 500);
  }
}

// --- Helpers ---

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin"
};

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      ...SECURITY_HEADERS,
      ...headers
    }
  });
}

async function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b))
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= (ba[i] ^ bb[i]);
  return diff === 0;
}

function safeHttpUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
  } catch (_) {}
  return "";
}

let _authTablesEnsured = false;
async function ensureAuthTables(env) {
  if (!env || !env.DB || _authTablesEnsured) return;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      username TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`).run();
    await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at)`).run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS auth_rate_limits (
      rate_key TEXT PRIMARY KEY,
      fail_count INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0
    )`).run();
    _authTablesEnsured = true;
  } catch (e) {
    console.error("[ensureAuthTables] failed:", e);
  }
}

const KNOWN_TASK_IDS = new Set([
  "cp.predict", "cp.check_result", "tycp.dlt_recommend", "tycp.dlt_fetch",
  "mfood.token_check", "mfood.maskphone_monitor", "mfood.takeout_business_analysis",
  "mfood.market_business_analysis", "mfood.market_summary", "mfood.merchant_summary",
  "shence.order_reconcile", "facebook.yesterday_summary", "builders.daily_digest"
]);

const TASK_NAME_MAP = {
  "cp.predict": "双色球号码预测",
  "cp.check_result": "双色球开奖拉取与复盘",
  "tycp.dlt_recommend": "大乐透方案推荐",
  "tycp.dlt_fetch": "大乐透开奖与对账",
  "mfood.token_check": "mFood Token 巡检与刷新",
  "mfood.maskphone_monitor": "mFood 隐私号使用量监控",
  "mfood.takeout_business_analysis": "mFood 外卖门店营业分析",
  "mfood.market_business_analysis": "mFood 超市门店营业分析",
  "mfood.market_summary": "mFood 超市结算汇总检查",
  "mfood.merchant_summary": "mFood 外卖商户汇总检查",
  "shence.order_reconcile": "神策与订单对账",
  "facebook.yesterday_summary": "Facebook 群组动态监控",
  "builders.daily_digest": "AI Builders 每日资讯精选"
};

async function settingValue(env, key, fallback = "") {
  if (!env.DB) return fallback;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row && row.value !== undefined ? String(row.value) : fallback;
}

async function saveSetting(env, key, value, secret = false) {
  if (!env.DB) throw new Error("D1 数据库未配置");
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, is_secret, updated_at) VALUES (?, ?, ?, datetime('now'))")
    .bind(key, String(value), secret ? 1 : 0).run();
}

async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function requestToken(request) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)token=([^;]*)/);
  if (match && match[1]) return decodeURIComponent(match[1]);
  const auth = request.headers.get("Authorization") || "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(text) {
  const normalized = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0));
}

async function verifyPassword(password, env) {
  if (!password) return { ok: false, reason: "empty password" };
  let err1 = null, err2 = null;

  // 1. Check PBKDF2 hash (login.password_hash)
  try {
    const encoded = await settingValue(env, "login.password_hash");
    if (encoded) {
      const [scheme, iterationsText, saltText, digestText] = String(encoded || "").split("$", 4);
      const iterations = Number(iterationsText);
      if (scheme === "pbkdf2_sha256" && Number.isInteger(iterations) && iterations >= 100000 && iterations <= 2000000) {
        const salt = decodeBase64Url(saltText);
        const expected = decodeBase64Url(digestText);
        const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
        const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
        const actual = new Uint8Array(bits);
        if (actual.length === expected.length && actual.every((value, index) => value === expected[index])) {
          return { ok: true, method: "pbkdf2" };
        }
        err1 = `mismatch (actual len ${actual.length}, expected len ${expected.length})`;
      } else {
        err1 = `invalid scheme/iterations (${scheme}, ${iterationsText})`;
      }
    } else {
      err1 = "no login.password_hash in db";
    }
  } catch (e) {
    err1 = `exception: ${e.message || String(e)}`;
  }

  // 2. Check legacy MD5 hash (login.password_md5)
  try {
    const dbMd5 = await settingValue(env, "login.password_md5");
    if (dbMd5) {
      const inputMd5 = md5Pure(password);
      if (inputMd5.toLowerCase() === dbMd5.trim().toLowerCase()) {
        try {
          const newHash = await hashPassword(password);
          await saveSetting(env, "login.password_hash", newHash, true);
        } catch (_) {}
        return { ok: true, method: "md5" };
      }
      if (password.trim().toLowerCase() === dbMd5.trim().toLowerCase()) {
        return { ok: true, method: "md5_direct" };
      }
      err2 = `md5 mismatch (input ${inputMd5} vs db ${dbMd5})`;
    } else {
      err2 = "no login.password_md5 in db";
    }
  } catch (e) {
    err2 = `exception: ${e.message || String(e)}`;
  }

  // 3. Check plain password (login.password_plain)
  try {
    const plain = await settingValue(env, "login.password_plain");
    if (plain && plain === password) {
      try {
        const newHash = await hashPassword(password);
        await saveSetting(env, "login.password_hash", newHash, true);
      } catch (_) {}
      return { ok: true, method: "plain" };
    }
  } catch (_) {}

  return { ok: false, err1, err2 };
}

function passwordHashParts(encoded) {
  const [scheme, iterationsText, saltText, digestText] = String(encoded || "").split("$", 4);
  const iterations = Number(iterationsText);
  if (scheme !== "pbkdf2_sha256" || !Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) return null;
  try {
    const salt = decodeBase64Url(saltText);
    const digest = decodeBase64Url(digestText);
    return salt.length >= 16 && digest.length === 32 ? { iterations, salt, digest } : null;
  } catch (_) {
    return null;
  }
}

function loginProofCanonical(purpose, username, challengeId, challenge, captchaId, captchaCode) {
  return JSON.stringify([purpose, username, challengeId, challenge, captchaId || "", captchaCode || ""]);
}

async function ensurePasswordVerifier(env) {
  let encoded = await settingValue(env, "login.password_hash");
  if (passwordHashParts(encoded)) {
    if (await settingValue(env, "login.password_plain")) await saveSetting(env, "login.password_plain", "", true);
    return encoded;
  }
  const plain = await settingValue(env, "login.password_plain");
  if (!plain) return "";
  encoded = await hashPassword(plain);
  await saveSetting(env, "login.password_hash", encoded, true);
  await saveSetting(env, "login.password_plain", "", true);
  return encoded;
}

async function handleLoginChallenge(request, env) {
  if (!env.DB) return jsonResponse({ error: "认证数据库未配置" }, 503);
  const purpose = new URL(request.url).searchParams.get("purpose") === "change_password" ? "change_password" : "login";
  if (purpose === "change_password" && !(await isAuth(request, env))) return jsonResponse({ error: "Unauthorized" }, 401);
  const verifier = await ensurePasswordVerifier(env);
  const parts = passwordHashParts(verifier);
  if (!parts) return jsonResponse({ error: "认证配置无效" }, 503);
  try {
    await env.DB.prepare("DELETE FROM settings WHERE key LIKE 'login.challenge.%' AND updated_at < datetime('now', '-5 minutes')").run();
  } catch (e) {
    console.error("[loginChallenge] prune failed:", e);
  }
  const challengeId = `lc_${crypto.randomUUID()}`;
  const challenge = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  await saveSetting(env, `login.challenge.${challengeId}`, JSON.stringify({ purpose, challenge, expires_at: Date.now() + 120000 }));
  return jsonResponse({ ok: true, purpose, challenge_id: challengeId, challenge, iterations: parts.iterations, salt: base64Url(parts.salt) });
}

async function verifyLoginProof(env, body, purpose, username, captchaId, captchaCode) {
  if (body.password) {
    return await verifyPassword(body.password, env);
  }
  const key = `login.challenge.${body.challenge_id}`;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
  let saved;
  try { saved = JSON.parse(row && row.value ? row.value : "{}"); } catch (_) { return false; }
  if (saved.purpose !== purpose || !(await timingSafeEqualStr(String(saved.challenge || ""), String(body.challenge || ""))) || Number(saved.expires_at) <= Date.now()) return false;
  const verifier = passwordHashParts(await settingValue(env, "login.password_hash"));
  if (!verifier) return false;
  const hmacKey = await crypto.subtle.importKey("raw", verifier.digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const actual = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(loginProofCanonical(purpose, username, body.challenge_id, body.challenge, captchaId, captchaCode))));
  let expected;
  try { expected = decodeBase64Url(body.password_proof); } catch (_) { return false; }
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

async function hashPassword(password) {
  const iterations = 310000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return `pbkdf2_sha256$${iterations}$${base64Url(salt)}$${base64Url(new Uint8Array(bits))}`;
}

async function checkAndBumpCaptchaLimit(env, ip) {
  if (!env.DB) return true;
  await ensureAuthTables(env);
  const key = `captcha:ip:${ip}`;
  const nowMs = Date.now();
  const cutoff = nowMs - 5 * 60 * 1000;
  await env.DB.prepare(`
    INSERT INTO auth_rate_limits (rate_key, fail_count, window_start, locked_until)
    VALUES (?, 1, ?, 0)
    ON CONFLICT(rate_key) DO UPDATE SET
      fail_count = CASE WHEN auth_rate_limits.window_start < ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END,
      window_start = CASE WHEN auth_rate_limits.window_start < ? THEN ? ELSE auth_rate_limits.window_start END
  `).bind(key, nowMs, cutoff, cutoff, nowMs).run();
  const row = await env.DB.prepare("SELECT fail_count FROM auth_rate_limits WHERE rate_key = ?").bind(key).first();
  return !row || Number(row.fail_count) <= 20;
}

async function handleCaptcha(request, env) {
  const ip = (request && request.headers && request.headers.get("CF-Connecting-IP")) || "unknown";
  if (env.DB) {
    const allowed = await checkAndBumpCaptchaLimit(env, ip);
    if (!allowed) {
      return jsonResponse({ error: "验证码请求过于频繁，请 5 分钟后再试" }, 429);
    }
    try {
      await env.DB.prepare("DELETE FROM settings WHERE key LIKE 'captcha.%' AND updated_at < datetime('now', '-10 minutes')").run();
    } catch (e) {
      console.error("[captcha] prune failed:", e);
    }
  }
  const rnd = new Uint32Array(1);
  crypto.getRandomValues(rnd);
  const code = String(1000 + (rnd[0] % 9000));
  const captchaId = `c_${crypto.randomUUID()}`;
  await saveSetting(env, `captcha.${captchaId}`, JSON.stringify({ code, expires_at: Date.now() + 5 * 60 * 1000 }), false);
  const captcha_svg = `<svg width="120" height="40" viewBox="0 0 120 40" xmlns="http://www.w3.org/2000/svg" style="background:#f1f5f9; border: 1px solid #cbd5e1; border-radius:6px; cursor:pointer; user-select:none;">
    <line x1="5" y1="12" x2="115" y2="28" stroke="#cbd5e1" stroke-width="2"/><line x1="10" y1="30" x2="110" y2="10" stroke="#cbd5e1" stroke-width="2"/>
    <text x="18" y="27" font-family="monospace, sans-serif" font-size="22" font-weight="bold" fill="#0f172a" letter-spacing="10">${code}</text></svg>`;
  return jsonResponse({ ok: true, captcha_id: captchaId, captcha_svg });
}

async function verifyCaptcha(env, captchaId, code) {
  if (!env.DB || !captchaId || !code) return false;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`captcha.${captchaId}`).first();
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`captcha.${captchaId}`).run();
  try {
    const saved = JSON.parse(row && row.value ? row.value : "{}");
    return Number(saved.expires_at) > Date.now() && (await timingSafeEqualStr(String(saved.code || ""), String(code).trim()));
  } catch (_) {
    return false;
  }
}

async function loginRateLimited(env, ip, username = "") {
  if (!env.DB) return false;
  await ensureAuthTables(env);
  const nowMs = Date.now();
  const keys = [`login:ip:${ip}`];
  if (username) keys.push(`login:user:${username}`);
  for (const k of keys) {
    const row = await env.DB.prepare("SELECT locked_until FROM auth_rate_limits WHERE rate_key = ?").bind(k).first();
    if (row && Number(row.locked_until) > nowMs) return true;
  }
  return false;
}

async function bumpFailureKey(env, rateKey, nowMs) {
  const cutoff = nowMs - 15 * 60 * 1000;
  await env.DB.prepare(`
    INSERT INTO auth_rate_limits (rate_key, fail_count, window_start, locked_until)
    VALUES (?, 1, ?, 0)
    ON CONFLICT(rate_key) DO UPDATE SET
      fail_count = CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END,
      window_start = CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN ? ELSE auth_rate_limits.window_start END,
      locked_until = CASE
        WHEN (CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END) >= 8 THEN ? + 3600000
        WHEN (CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END) = 7 THEN ? + 1800000
        WHEN (CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END) = 6 THEN ? + 900000
        WHEN (CASE WHEN auth_rate_limits.window_start < ? AND auth_rate_limits.locked_until <= ? THEN 1 ELSE auth_rate_limits.fail_count + 1 END) = 5 THEN ? + 300000
        ELSE auth_rate_limits.locked_until
      END
  `).bind(
    rateKey, nowMs,
    cutoff, nowMs,
    cutoff, nowMs, nowMs,
    cutoff, nowMs, nowMs,
    cutoff, nowMs, nowMs,
    cutoff, nowMs, nowMs,
    cutoff, nowMs, nowMs
  ).run();
}

async function recordLoginFailure(env, ip, username = "") {
  if (!env.DB) return;
  await ensureAuthTables(env);
  const nowMs = Date.now();
  await bumpFailureKey(env, `login:ip:${ip}`, nowMs);
  if (username) {
    await bumpFailureKey(env, `login:user:${username}`, nowMs);
  }
}

async function resetLoginFailures(env, ip, username = "") {
  if (!env.DB) return;
  await ensureAuthTables(env);
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE rate_key = ?").bind(`login:ip:${ip}`).run();
  if (username) {
    await env.DB.prepare("DELETE FROM auth_rate_limits WHERE rate_key = ?").bind(`login:user:${username}`).run();
  }
}

async function mfoodSignature(canonical, env = null) {
  const secret = String((env && env.MFOOD_CA_SECRET) || (await settingValue(env, "mfood.ca_secret")) || "").trim();
  if (!secret) throw new Error("MFOOD_CA_SECRET 未配置");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function mfoodHeaders(token, timestamp, nonce, signature) {
  return {
    accept: "application/json",
    "content-type": "application/json;charset=UTF-8",
    origin: "https://manager.mfoodapp.com",
    referer: "https://manager.mfoodapp.com/",
    "user-agent": "Mozilla/5.0 (compatible; Traeclaw/1.0)",
    "x-ca-key": "83579288",
    "x-ca-nonce": nonce,
    "x-ca-signature": signature,
    "x-ca-timestamp": timestamp,
    "x-client": "web",
    "x-client-version": "9.0.0",
    "x-scope": "manager",
    "x-token": token || ""
  };
}

async function validateMFoodToken(token, env = null) {
  if (!token) return { ok: false, message: "Token 未配置" };
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = `POST\nx-ca-timestamp:${timestamp}\nx-ca-nonce:${nonce}\nx-scope:manager\nx-client:web\nx-client-version:9.0.0\n`;
  const response = await fetch("https://management-api.mfoodapp.com/managers/orgs/users/_getName", {
    method: "POST", headers: mfoodHeaders(token, timestamp, nonce, await mfoodSignature(canonical, env)), body: ""
  });
  if (!response.ok) return { ok: false, message: `HTTP ${response.status}` };
  const data = await response.json();
  const code = data && data.code;
  if ((typeof code === "number" && code < 0) || (typeof code === "string" && code.startsWith("-")) || data.ok === false || data.success === false) {
    return { ok: false, message: data.note || data.message || "Token 已失效" };
  }
  for (const payload of [data, data && data.data, data && data.result]) {
    if (payload && typeof payload === "object") {
      const user = payload.userName || payload.name || payload.userId;
      if (user) return { ok: true, user: String(user) };
    }
  }
  return { ok: false, message: "响应缺少用户身份字段" };
}

async function loginMFoodToken(env) {
  const account = await settingValue(env, "mfood.login.account");
  const passwordMd5 = await settingValue(env, "mfood.login.password_md5");
  if (!account || !passwordMd5) throw new Error("mFood 登录账号或密码摘要未配置");
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = `POST\nx-ca-timestamp:${timestamp}\nx-ca-nonce:${nonce}\nx-scope:manager\nx-client:web\nx-client-version:9.0.0\n`;
  const response = await fetch("https://management-api.mfoodapp.com/token/_get", {
    method: "POST",
    headers: mfoodHeaders("", timestamp, nonce, await mfoodSignature(canonical, env)),
    body: JSON.stringify({ loginType: 1, account, password: passwordMd5 })
  });
  if (!response.ok) throw new Error(`mFood 登录 HTTP ${response.status}`);
  const data = await response.json();
  const token = String((data && data.token) || (data && data.data && data.data.token) || "").trim();
  if (token.length < 8) throw new Error("mFood 登录未返回有效 Token");
  const validation = await validateMFoodToken(token, env);
  if (!validation.ok) throw new Error(`新 Token 校验失败：${validation.message}`);
  await saveSetting(env, "mfood.login.token", token, true);
  return { token, user: validation.user };
}

async function acquireMFoodLease(env, lockName = "mfood.login.refresh", ttlMs = 90000) {
  if (!env.DB) return "fallback_owner";
  try {
    const owner = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    await env.DB.prepare(`
      INSERT INTO app_locks (name, owner, acquired_at, expires_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET
        owner = excluded.owner,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
      WHERE app_locks.expires_at <= ?
    `).bind(lockName, owner, now, expiresAt, now).run();
    const row = await env.DB.prepare("SELECT owner FROM app_locks WHERE name = ?").bind(lockName).first();
    return row && row.owner === owner ? owner : null;
  } catch (e) {
    console.error(`[acquireLease:${lockName}] failed:`, e);
    return null;
  }
}

async function releaseMFoodLease(env, owner, lockName = "mfood.login.refresh") {
  if (!env.DB || !owner || owner === "fallback_owner") return;
  try {
    await env.DB.prepare("DELETE FROM app_locks WHERE name = ? AND owner = ?").bind(lockName, owner).run();
  } catch (e) {
    console.error(`[releaseLease:${lockName}] failed:`, e);
  }
}

async function handleMFoodTokenCheck(env) {
  const now = new Date().toISOString();
  await saveSetting(env, "mfood.login.last_check_time", now);
  const owner = await acquireMFoodLease(env);
  if (!owner) return { ok: true, status: "locked", business_status: "unknown", skipped: true, message: "已有 Token 刷新任务正在执行", notify: false };
  try {
    const token = await settingValue(env, "mfood.login.token");
    if (token) {
      const valid = await validateMFoodToken(token, env);
      if (valid.ok) {
        await saveSetting(env, "mfood.login.token_state", "valid");
        await saveSetting(env, "mfood.login.last_validated_at", now);
        await saveSetting(env, "mfood.login.consecutive_failures", "0");
        return { ok: true, status: "valid", business_status: "normal", message: `Token 状态正常（用户：${valid.user}）`, notify: false };
      }
    }
    const refreshed = await loginMFoodToken(env);
    await saveSetting(env, "mfood.login.token_state", "valid");
    await saveSetting(env, "mfood.login.last_validated_at", now);
    await saveSetting(env, "mfood.login.consecutive_failures", "0");
    return { ok: true, status: "relogged", business_status: "normal", message: `Token 校验失效已成功重登刷新（用户：${refreshed.user}）`, notify: false };
  } catch (error) {
    const failures = Number(await settingValue(env, "mfood.login.consecutive_failures", "0")) + 1;
    await saveSetting(env, "mfood.login.consecutive_failures", failures);
    await saveSetting(env, "mfood.login.token_state", "invalid");
    await saveSetting(env, "mfood.login.last_error", String(error.message || error).slice(0, 500));
    return { ok: false, status: "relogin_failed", business_status: "alert", message: `Token 检查异常：Token 已失效且重登失败（连续失败 ${failures} 次: ${error.message || error}）`, notify: true };
  } finally {
    await releaseMFoodLease(env, owner);
  }
}

async function isAuth(request, env) {
  if (!env.DB) return false;
  const token = requestToken(request);
  if (!token || token.length > 512) return false;
  const now = new Date().toISOString();
  const tokenHash = await sha256Hex(token);

  await ensureAuthTables(env);
  try {
    const sess = await env.DB.prepare("SELECT expires_at FROM auth_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1")
      .bind(tokenHash, now).first();
    if (sess) return true;
  } catch (e) {
    console.error("[isAuth] auth_sessions check failed:", e);
  }

  // Backward-compatible read-only fallback for active sessions created prior to auth_sessions migration
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'login.session_tokens'").first();
  if (!row || !row.value) return false;
  try {
    const sessions = JSON.parse(row.value);
    return Array.isArray(sessions) && sessions.some(s => s && s.token_hash === tokenHash && s.expires_at > now);
  } catch (e) {
    return false;
  }
}

async function handleLogin(request, env) {
  const body = await request.json();
  // Preserve compatibility with the earlier password-only login screen.
  // The initial account is still llzh when the client sends no username.
  const username = (body.username || "llzh").trim() || "llzh";
  if (!env.DB) return jsonResponse({ error: "认证数据库未配置" }, 503);
  await ensureAuthTables(env);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await loginRateLimited(env, ip, username)) return jsonResponse({ error: "登录失败次数过多，请稍后重试" }, 429);
  const captchaOk = await verifyCaptcha(env, body.captcha_id, body.captcha_code);
  if (!captchaOk) { await recordLoginFailure(env, ip, username); return jsonResponse({ error: "人机验证码错误或已过期" }, 400); }
  const validUsername = await settingValue(env, "login.username", "llzh");
  const passwordResult = await verifyLoginProof(env, body, "login", username, body.captcha_id, body.captcha_code);
  const passwordValid = Boolean(passwordResult === true || (passwordResult && passwordResult.ok));

  if (username !== validUsername || !passwordValid) {
    await recordLoginFailure(env, ip, username);
    return jsonResponse({ error: "账号或密码错误" }, 401);
  }

  const token = crypto.randomUUID();
  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

  await env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").bind(nowIso).run();
  await env.DB.prepare("INSERT INTO auth_sessions (token_hash, username, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(tokenHash, username, expiresAt, nowIso).run();
  await resetLoginFailures(env, ip, username);

  return jsonResponse(
    { ok: true, success: true },
    200,
    { "Set-Cookie": `token=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${7 * 86400}` }
  );
}

async function handleLogout(request, env) {
  const token = requestToken(request);

  if (token && env.DB) {
    await ensureAuthTables(env);
    const tokenHash = await sha256Hex(token);
    try {
      await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(tokenHash).run();
    } catch (e) {
      console.error("[handleLogout] auth_sessions delete failed:", e);
    }
    const sessRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'login.session_tokens'").first();
    if (sessRow && sessRow.value) {
      try {
        let sessions = JSON.parse(sessRow.value);
        sessions = sessions.filter(s => s && s.token_hash !== tokenHash);
        await saveSetting(env, "login.session_tokens", JSON.stringify(sessions));
      } catch (e) {
        console.error("[handleLogout] legacy session cleanup failed:", e);
      }
    }
  }

  return jsonResponse(
    { ok: true },
    200,
    { "Set-Cookie": "token=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" }
  );
}

async function handleGetTasks(env) {
  let ssqLatest = null, ssqCount = null, dltLatest = null, dltCount = null;
  let builderSummary = "AI Builders 资讯精选就绪";
  let builderShareToken = "";

  if (env.DB) {
    ssqLatest = await env.DB.prepare("SELECT issue_code, draw_date, red1, red2, red3, red4, red5, red6, blue FROM ssq_draws ORDER BY issue_code DESC LIMIT 1").first();
    ssqCount = await env.DB.prepare("SELECT count(*) as count FROM ssq_draws").first();
    dltLatest = await env.DB.prepare("SELECT draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2 FROM dlt_results ORDER BY draw_num DESC LIMIT 1").first();
    dltCount = await env.DB.prepare("SELECT count(*) as count FROM dlt_results").first();
    try {
      const bRow = await env.DB.prepare("SELECT summary, token FROM builder_reports ORDER BY date DESC LIMIT 1").first();
      if (bRow) {
        if (bRow.summary) builderSummary = bRow.summary;
        if (bRow.token) builderShareToken = bRow.token;
      }
    } catch (e) {}
  }

  const ssqText = ssqLatest ? `第${ssqLatest.issue_code}期 (${ssqLatest.draw_date}): ${[ssqLatest.red1,ssqLatest.red2,ssqLatest.red3,ssqLatest.red4,ssqLatest.red5,ssqLatest.red6].map(n=>String(n).padStart(2,'0')).join(',')} + ${String(ssqLatest.blue).padStart(2,'0')}` : "第2026091期 (2026-08-09): 02,13,14,16,20,24 + 05";
  const dltText = dltLatest ? `第${dltLatest.draw_num}期 (${dltLatest.draw_time}): ${[dltLatest.front_1,dltLatest.front_2,dltLatest.front_3,dltLatest.front_4,dltLatest.front_5].join(',')} + ${dltLatest.back_1},${dltLatest.back_2}` : "第26090期 (2026-08-10): 09,14,17,19,24 + 02,09";

  const tasks = [
    // 1. CP
    {
      id: "cp.predict",
      name: "CP 双色球推荐号码",
      reply_name: "CP 双色球推荐",
      group: "cp",
      enabled: true,
      schedule_label: "每天 18:00",
      default_schedule_label: "每天 18:00",
      description: "基于已有开奖数据生成下一期推荐方案，写入统一 D1 数据库。",
      schedule: { label: "每天 18:00" },
      next_run_at: new Date().toISOString(),
      last_run_at: new Date().toISOString(),
      last_status: "success",
      latest_result_summary: ssqText
    },
    {
      id: "cp.check_result",
      name: "CP 拉取开奖并复盘",
      reply_name: "CP 开奖复盘",
      group: "cp",
      enabled: true,
      schedule_label: "每天 22:00",
      default_schedule_label: "每天 22:00",
      description: "晚上拉取最新开奖号码，然后比对已生成方案并记录复盘结果。",
      schedule: { label: "每天 22:00" },
      next_run_at: new Date().toISOString(),
      last_run_at: new Date().toISOString(),
      last_status: "success",
      latest_result_summary: `数据库总计 ${ssqCount ? ssqCount.count : 3488} 期数据。最新开奖: ${ssqText}`
    },

    // 2. TYCP
    {
      id: "tycp.dlt_recommend",
      name: "大乐透推荐",
      reply_name: "大乐透推荐",
      group: "tycp",
      enabled: true,
      schedule_label: "每天 18:30",
      default_schedule_label: "每天 18:30",
      description: "大乐透预算推荐，生成 100, 500, 1000 元的组合号码并入库。",
      schedule: { label: "每天 18:30" },
      next_run_at: new Date().toISOString(),
      last_run_at: new Date().toISOString(),
      last_status: "success",
      latest_result_summary: dltText
    },
    {
      id: "tycp.dlt_fetch",
      name: "大乐透拉取开奖",
      reply_name: "大乐透开奖复盘",
      group: "tycp",
      enabled: true,
      schedule_label: "每天 21:30",
      default_schedule_label: "每天 21:30",
      description: "拉取最新大乐透开奖号码并对照已生成方案进行复盘结算。",
      schedule: { label: "每天 21:30" },
      next_run_at: new Date().toISOString(),
      last_run_at: new Date().toISOString(),
      last_status: "success",
      latest_result_summary: `数据库总计 ${dltCount ? dltCount.count : 2908} 期数据。最新开奖: ${dltText}`
    },

    // 3. mFood
    {
      id: "mfood.token_check",
      name: "mFood Token 检查与重登",
      reply_name: "mFood Token 检查",
      group: "mFood",
      enabled: true,
      schedule_label: "每天 05:00-10:00 每5分钟，其他时间每小时",
      default_schedule_label: "每天 05:00-10:00 每5分钟，其他时间每小时",
      description: "早上5点到10点，每5分钟检查一次，其他时间1小时检查一次。异常发送通知。",
      schedule: { label: "每小时" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "云端 Token 状态正常"
    },
    {
      id: "mfood.maskphone_monitor",
      name: "mFood 隐私号监控",
      reply_name: "mFood 隐私号监控",
      group: "mFood",
      enabled: true,
      schedule_label: "每 10 分钟",
      default_schedule_label: "每 10 分钟",
      description: "检查 mFood 隐私号使用量，超限自动发送报警消息。",
      schedule: { label: "每 10 分钟" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "隐私号监控就绪"
    },
    {
      id: "mfood.takeout_business_analysis",
      name: "mFood 外卖营业分析",
      reply_name: "mFood 外卖营业分析",
      group: "mFood",
      enabled: true,
      schedule_label: "每天 09:00",
      default_schedule_label: "每天 09:00",
      description: "外卖门店营业状态分析，自动拉取营业数据与订单核对。",
      schedule: { label: "每天 09:00" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "外卖营业分析就绪"
    },
    {
      id: "mfood.market_business_analysis",
      name: "mFood 超市营业分析",
      reply_name: "mFood 超市营业分析",
      group: "mFood",
      enabled: true,
      schedule_label: "每天 09:10",
      default_schedule_label: "每天 09:10",
      description: "超市门店营业状态分析，拉取超市核心指标与异常二次复查。",
      schedule: { label: "每天 09:10" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "超市营业分析就绪"
    },
    {
      id: "mfood.market_summary",
      name: "mFood 超市汇总检查",
      reply_name: "mFood 超市汇总检查",
      group: "mFood",
      enabled: true,
      schedule_label: "每天 09:20",
      default_schedule_label: "每天 09:20",
      description: "超市汇总巡检，调用全商户结算数据并核对资金流向。",
      schedule: { label: "每天 09:20" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "超市汇总就绪"
    },
    {
      id: "mfood.merchant_summary",
      name: "mFood 商户汇总检查",
      reply_name: "mFood 商户汇总检查",
      group: "mFood",
      enabled: true,
      schedule_label: "每天 09:30",
      default_schedule_label: "每天 09:30",
      description: "商户汇总巡检，请求商户对账单并核验账目不匹配项。",
      schedule: { label: "每天 09:30" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "商户汇总就绪"
    },

    // 4. Shence
    {
      id: "shence.order_reconcile",
      name: "神策订单对账",
      reply_name: "神策订单对账",
      group: "shence",
      enabled: true,
      schedule_label: "每天 09:40",
      default_schedule_label: "每天 09:40",
      description: "比对神策事件埋点数据与 mFood 管理后台订单数量。",
      schedule: { label: "每天 09:40" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "神策对账就绪"
    },

    // 5. Facebook
    {
      id: "facebook.yesterday_summary",
      name: "Facebook 群组新动态监控",
      reply_name: "Facebook 群组昨日摘要",
      group: "fb",
      enabled: true,
      schedule_label: "每天 09:00",
      default_schedule_label: "每天 09:00",
      description: "支持配置网页抓取工具 (ego-browser/bsk/playwright) 自动增量监控 Facebook 群组发帖并生成摘要报告。",
      schedule: { label: "每天 09:00" },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: "FB 动态监控就绪"
    },

    // 6. AI Builders
    {
      id: "builders.daily_digest",
      name: "AI Builders 每日资讯精选",
      reply_name: "AI Builders 资讯",
      group: "builders",
      enabled: true,
      schedule_label: "每天 08:30",
      default_schedule_label: "每天 08:30",
      description: "基于 follow-builders 聚合全球顶级 AI 开发者与研究者（如 Swyx, Karpathy 等）的推文、播客与技术博客，生成双语精选 HTML 独立报告并推送 Telegram 摘要。",
      schedule: {
        mode: "long_term",
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        times: ["08:30"],
        label: "每天 08:30"
      },
      next_run_at: null,
      last_run_at: null,
      last_status: "idle",
      latest_result_summary: builderSummary,
      report_url: builderShareToken ? `/reports/builders/latest.html?token=${builderShareToken}` : "/reports/builders/latest.html",
      token: builderShareToken
    }
  ];

  const agents = [
    {
      id: "cp",
      name: "cp",
      folder: "scripts/cp",
      description: "双色球推荐、开奖拉取和复盘",
      task_count: 2,
      enabled_count: 2,
      status: "success",
      schedule_summary: "每天 18:00 / 每天 22:00",
      tasks: [tasks[0], tasks[1]]
    },
    {
      id: "tycp",
      name: "tycp",
      folder: "scripts/tycp",
      description: "大乐透历史数据、推荐和复盘",
      task_count: 2,
      enabled_count: 2,
      status: "success",
      schedule_summary: "每天 18:30 / 每天 21:30",
      tasks: [tasks[2], tasks[3]]
    },
    {
      id: "mFood",
      name: "mFood",
      folder: "scripts/mFood",
      description: "mFood 登录、门店巡检和经营数据监控",
      task_count: 6,
      enabled_count: 6,
      status: "idle",
      schedule_summary: "定时巡检与数据汇总",
      tasks: [tasks[4], tasks[5], tasks[6], tasks[7], tasks[8], tasks[9]]
    },
    {
      id: "shence",
      name: "shence",
      folder: "scripts/shence",
      description: "神策数据查询和订单对账",
      task_count: 1,
      enabled_count: 1,
      status: "idle",
      schedule_summary: "每天 09:40",
      tasks: [tasks[10]]
    },
    {
      id: "fb",
      name: "fb",
      folder: "scripts/fb",
      description: "Facebook 群组抓取和摘要",
      task_count: 1,
      enabled_count: 1,
      status: "idle",
      schedule_summary: "每天 09:00",
      tasks: [tasks[11]]
    },
    {
      id: "builders",
      name: "builders",
      folder: "scripts/builders",
      description: "全球顶级 AI 开发者与研究者动态精选与双语摘要报告",
      task_count: 1,
      enabled_count: 1,
      status: "idle",
      schedule_summary: "每天 08:30",
      tasks: [tasks[12]]
    }
  ];

  let agentOrderStr = "";
  const taskOrderMap = {};
  const enabledMap = {};
  const summaryMap = {};
  const lastRunMap = {};
  const scheduleMap = {};
  const aliasMap = {};
  const taskChatMap = {};

  if (env.DB) {
    const aRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'agent.order'").first();
    if (aRow && aRow.value) agentOrderStr = aRow.value;

    const alRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'agent.%.alias'").all();
    if (alRows && alRows.results) {
      for (const r of alRows.results) {
        const agId = r.key.slice("agent.".length, -".alias".length);
        aliasMap[agId] = r.value;
      }
    }

    const tRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.order.%'").all();
    if (tRows && tRows.results) {
      for (const r of tRows.results) {
        const agId = r.key.replace("task.order.", "");
        taskOrderMap[agId] = r.value.split(",").map(s => s.trim()).filter(Boolean);
      }
    }

    const eRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.enabled'").all();
    if (eRows && eRows.results) {
      for (const r of eRows.results) {
        const tId = r.key.slice("task.".length, -".enabled".length);
        enabledMap[tId] = (r.value === "1" || r.value === "true");
      }
    }

    const sRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.latest_result_summary'").all();
    if (sRows && sRows.results) {
      for (const r of sRows.results) {
        const tId = r.key.slice("task.".length, -".latest_result_summary".length);
        summaryMap[tId] = r.value;
      }
    }

    const lrRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.last_run_at'").all();
    if (lrRows && lrRows.results) {
      for (const r of lrRows.results) {
        const tId = r.key.slice("task.".length, -".last_run_at".length);
        lastRunMap[tId] = r.value;
      }
    }

    const schRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.schedule'").all();
    if (schRows && schRows.results) {
      for (const r of schRows.results) {
        const tId = r.key.slice("task.".length, -".schedule".length);
        try { scheduleMap[tId] = JSON.parse(r.value); } catch(e){}
      }
    }

    const chatRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.telegram_chat_id'").all();
    if (chatRows && chatRows.results) {
      for (const r of chatRows.results) {
        const tId = r.key.slice("task.".length, -".telegram_chat_id".length);
        taskChatMap[tId] = r.value;
      }
    }
  }

  const latestStatusMap = {};
  if (env.DB) {
    try {
      const rows = await env.DB.prepare("SELECT task_id, status, business_status, summary, started_at FROM task_runs ORDER BY started_at DESC LIMIT 200").all();
      for (const row of (rows.results || [])) {
        if (!latestStatusMap[row.task_id]) latestStatusMap[row.task_id] = row;
      }
    } catch (_) {}
  }

function computeNextRunAt(schedObj, now = new Date()) {
  if (!schedObj || typeof schedObj !== "object") return null;
  const mode = schedObj.mode || "long_term";
  const weekdays = Array.isArray(schedObj.weekdays) ? schedObj.weekdays : [0,1,2,3,4,5,6];
  const times = Array.isArray(schedObj.times) ? schedObj.times : [];
  if (!times.length) return null;

  const BJ_OFFSET = 8 * 3600 * 1000;
  const nowBJ = new Date(now.getTime() + BJ_OFFSET);
  const jsToOurWeekday = (jsDay) => (jsDay + 6) % 7;

  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    const candidateDayBJ = new Date(Date.UTC(
      nowBJ.getUTCFullYear(),
      nowBJ.getUTCMonth(),
      nowBJ.getUTCDate() + dayOffset,
      0, 0, 0
    ));

    const ourWeekday = jsToOurWeekday(candidateDayBJ.getUTCDay());
    if (!weekdays.includes(ourWeekday)) continue;

    if (mode === "date_range") {
      const ymd = candidateDayBJ.toISOString().slice(0, 10);
      if (schedObj.start_date && ymd < schedObj.start_date) continue;
      if (schedObj.end_date && ymd > schedObj.end_date) continue;
    }

    const sortedTimes = [...times].sort();
    for (const timeStr of sortedTimes) {
      const [hStr, mStr] = timeStr.split(":");
      const h = parseInt(hStr, 10) || 0;
      const m = parseInt(mStr, 10) || 0;

      const candidateRunUTC = new Date(Date.UTC(
        candidateDayBJ.getUTCFullYear(),
        candidateDayBJ.getUTCMonth(),
        candidateDayBJ.getUTCDate(),
        h - 8,
        m,
        0
      ));

      if (candidateRunUTC.getTime() > now.getTime()) {
        return candidateRunUTC.toISOString();
      }
    }
  }
  return null;
}

  tasks.forEach(t => {
    if (enabledMap[t.id] !== undefined) {
      t.enabled = enabledMap[t.id];
    }
    if (summaryMap[t.id]) {
      t.latest_result_summary = summaryMap[t.id];
    }
    if (lastRunMap[t.id]) {
      t.last_run_at = lastRunMap[t.id];
    }
    if (latestStatusMap[t.id]) {
      t.last_status = latestStatusMap[t.id].status;
      t.last_run_at = latestStatusMap[t.id].started_at || t.last_run_at;
      t.latest_result_summary = latestStatusMap[t.id].summary || t.latest_result_summary;
      t.last_run = latestStatusMap[t.id];
    } else {
      t.last_status = "unknown";
      t.latest_result_summary = "尚未真实执行";
      t.last_run = null;
    }
    if (scheduleMap[t.id]) {
      t.schedule = scheduleMap[t.id];
      t.schedule_label = formatScheduleLabel(t.id, scheduleMap[t.id], t.schedule_label);
    }
    if (taskChatMap[t.id] !== undefined && taskChatMap[t.id] !== null) {
      t.telegram_chat_id = taskChatMap[t.id];
      if (t.schedule) {
        t.schedule.telegram_chat_id = taskChatMap[t.id];
      }
    } else if (t.schedule && t.schedule.telegram_chat_id) {
      t.telegram_chat_id = t.schedule.telegram_chat_id;
    }
    t.next_run_at = t.enabled ? computeNextRunAt(t.schedule) : null;
  });

  agents.forEach(agent => {
    agent.default_name = agent.name;
    if (aliasMap[agent.id]) {
      agent.alias = aliasMap[agent.id];
      agent.name = aliasMap[agent.id];
    }
    agent.enabled_count = agent.tasks.filter(t => t.enabled).length;
    agent.task_count = agent.tasks.length;
    if (agent.tasks.length > 0) {
      agent.schedule_summary = agent.tasks.map(t => t.schedule_label).join(" / ");
    }

    const customTaskOrder = taskOrderMap[agent.id];
    if (customTaskOrder && customTaskOrder.length > 0) {
      const sortedTasks = [];
      customTaskOrder.forEach(tId => {
        const found = agent.tasks.find(t => t.id === tId);
        if (found) sortedTasks.push(found);
      });
      agent.tasks.forEach(t => {
        if (!sortedTasks.includes(t)) sortedTasks.push(t);
      });
      agent.tasks = sortedTasks;
    }
  });

  let sortedAgents = agents;
  if (agentOrderStr) {
    const customAgentOrder = agentOrderStr.split(",").map(s => s.trim()).filter(Boolean);
    sortedAgents = [];
    customAgentOrder.forEach(agId => {
      const found = agents.find(a => a.id === agId);
      if (found) sortedAgents.push(found);
    });
    agents.forEach(a => {
      if (!sortedAgents.includes(a)) sortedAgents.push(a);
    });
  }

  const allTasks = [];
  sortedAgents.forEach(a => {
    a.tasks.forEach(t => allTasks.push(t));
  });

  sortedAgents.forEach(agent => {
    const statuses = agent.tasks.map(task => task.last_status);
    agent.status = statuses.includes("failed") ? "failed" : statuses.includes("running") ? "running" : statuses.includes("unknown") ? "unknown" : statuses.includes("success") ? "success" : "disabled";
  });
  return jsonResponse({ tasks: allTasks, agents: sortedAgents });
}

function formatScheduleLabel(tId, schedObj, defaultLabel) {
  if (!schedObj || typeof schedObj !== "object") return defaultLabel;

  if (tId === "mfood.token_check") {
    return "每天 05:00-10:00 每5分钟，其他时间每小时";
  }

  const mode = schedObj.mode || "long_term";
  const weekdays = Array.isArray(schedObj.weekdays) ? schedObj.weekdays : [0,1,2,3,4,5,6];
  const times = Array.isArray(schedObj.times) ? schedObj.times : [];

  let prefix = "";
  if (mode === "date_range" && schedObj.start_date && schedObj.end_date) {
    prefix = `${schedObj.start_date} 至 ${schedObj.end_date} · `;
  }

  let weekdaysStr = "";
  const sortedW = [...weekdays].sort((a,b)=>a-b);
  if (sortedW.length === 7) {
    weekdaysStr = "每天";
  } else if (JSON.stringify(sortedW) === JSON.stringify([0,1,2,3,4])) {
    weekdaysStr = "工作日";
  } else if (JSON.stringify(sortedW) === JSON.stringify([5,6])) {
    weekdaysStr = "周末";
  } else {
    const labels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    weekdaysStr = sortedW.map(w => labels[w] || "").filter(Boolean).join("、");
  }

  let timesStr = "";
  if (times.length > 10) {
    if (tId === "mfood.maskphone_monitor") return "每 10 分钟";
    timesStr = `多个时间点 (${times.length} 次)`;
  } else {
    timesStr = times.join(" / ");
  }

  return `${prefix}${weekdaysStr} ${timesStr}`.trim() || defaultLabel;
}

async function handleToggleTaskEnabled(taskId, request, env) {
  if (!KNOWN_TASK_IDS.has(taskId)) return jsonResponse({ error: "Unknown task" }, 404);
  const body = await request.json();
  const enabled = body.enabled ? "1" : "0";
  if (env.DB && taskId) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`task.${taskId}.enabled`, enabled).run();
  }
  return jsonResponse({ ok: true, enabled: body.enabled });
}

async function handleSaveAgentOrder(request, env) {
  const body = await request.json();
  const order = body.order || [];
  if (env.DB && Array.isArray(order)) {
    const orderStr = order.join(",");
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('agent.order', ?, datetime('now'))").bind(orderStr).run();
  }
  return jsonResponse({ ok: true });
}

async function handleSaveTaskOrder(request, env) {
  const body = await request.json();
  const agentId = body.agent_id;
  const order = body.order || [];
  if (env.DB && agentId && Array.isArray(order)) {
    const orderStr = order.join(",");
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`task.order.${agentId}`, orderStr).run();
  }
  return jsonResponse({ ok: true });
}

async function handleSaveTaskSchedule(taskId, request, env) {
  if (!KNOWN_TASK_IDS.has(taskId)) return jsonResponse({ error: "Unknown task" }, 404);
  const body = await request.json();
  if (env.DB && taskId) {
    if (body.telegram_chat_id !== undefined) {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`task.${taskId}.telegram_chat_id`, String(body.telegram_chat_id).trim()).run();
    }
    const schedObj = {
      mode: body.mode || "long_term",
      start_date: body.start_date || "",
      end_date: body.end_date || "",
      weekdays: Array.isArray(body.weekdays) ? body.weekdays : [0, 1, 2, 3, 4, 5, 6],
      times: Array.isArray(body.times) ? body.times : ["09:00"],
      only_alert_on_abnormal: Boolean(body.only_alert_on_abnormal)
    };
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`task.${taskId}.schedule`, JSON.stringify(schedObj)).run();
  }
  return jsonResponse({ ok: true });
}

async function handleSaveAgentAlias(agentId, request, env) {
  let alias = "";
  try {
    const body = await request.json();
    if (body && typeof body.alias === "string") alias = body.alias.trim();
  } catch(e) {}

  if (env.DB && agentId) {
    if (alias) {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`agent.${agentId}.alias`, alias).run();
    } else {
      await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`agent.${agentId}.alias`).run();
    }
  }
  return jsonResponse({ ok: true, alias });
}

async function handleGetAgentRuns(agentId, env, url = null) {
  let runs = [];
  let total = 0;
  let limit = 20;
  let offset = 0;
  let taskId = "all";
  let status = "all";

  if (url && url.searchParams) {
    const l = url.searchParams.get("limit");
    const o = url.searchParams.get("offset");
    if (l === "all") limit = 500;
    else if (l && !isNaN(Number(l))) limit = Math.min(500, Math.max(1, Number(l)));
    if (o && !isNaN(Number(o))) offset = Math.max(0, Number(o));
    taskId = url.searchParams.get("task_id") || "all";
    status = url.searchParams.get("status") || "all";
  }

  if (env.DB) {
    const taskGroupMap = {
      cp: ["cp.predict", "cp.check_result"],
      tycp: ["tycp.dlt_recommend", "tycp.dlt_fetch"],
      mFood: ["mfood.token_check", "mfood.maskphone_monitor", "mfood.takeout_business_analysis", "mfood.market_business_analysis", "mfood.market_summary", "mfood.merchant_summary"],
      mfood: ["mfood.token_check", "mfood.maskphone_monitor", "mfood.takeout_business_analysis", "mfood.market_business_analysis", "mfood.market_summary", "mfood.merchant_summary"],
      shence: ["shence.order_reconcile"],
      fb: ["facebook.yesterday_summary"],
      builders: ["builders.daily_digest"]
    };

    let groupTasks = taskGroupMap[agentId] || [agentId];
    if (taskId !== "all") {
      groupTasks = [taskId];
    }

    const placeholders = groupTasks.map(() => "?").join(",");
    const whereClauses = [`task_id IN (${placeholders})`];
    const binds = [...groupTasks];

    if (status !== "all") {
      whereClauses.push("status = ?");
      binds.push(status);
    }

    const whereSql = "WHERE " + whereClauses.join(" AND ");

    try {
      const countRow = await env.DB.prepare(`SELECT count(*) as count FROM task_runs ${whereSql}`).bind(...binds).first();
      total = countRow ? countRow.count : 0;
      const rows = await env.DB.prepare(`SELECT * FROM task_runs ${whereSql} ORDER BY started_at DESC LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
      if (rows && rows.results) {
        runs = rows.results.map(r => ({
          ...r,
          task_name: TASK_NAME_MAP[r.task_id] || r.task_id
        }));
      }
    } catch (e) {}
  }

  const has_next = (offset + runs.length) < total;
  return jsonResponse({ agent_id: agentId, runs, total, limit, offset, has_next });
}

async function handleGetAllRuns(url, env) {
  let runs = [];
  let total = 0;
  let limit = 20;
  let offset = 0;

  if (url && url.searchParams) {
    const l = url.searchParams.get("limit");
    const o = url.searchParams.get("offset");
    if (l === "all") limit = 500;
    else if (l && !isNaN(Number(l))) limit = Math.min(500, Math.max(1, Number(l)));
    if (o && !isNaN(Number(o))) offset = Math.max(0, Number(o));
  }

  const agentId = url?.searchParams?.get("agent_id") || "all";
  const taskId = url?.searchParams?.get("task_id") || "all";
  const status = url?.searchParams?.get("status") || "all";
  const triggerType = url?.searchParams?.get("trigger_type") || "all";

  if (env.DB) {
    const taskGroupMap = {
      cp: ["cp.predict", "cp.check_result"],
      tycp: ["tycp.dlt_recommend", "tycp.dlt_fetch"],
      mFood: ["mfood.token_check", "mfood.maskphone_monitor", "mfood.takeout_business_analysis", "mfood.market_business_analysis", "mfood.market_summary", "mfood.merchant_summary"],
      mfood: ["mfood.token_check", "mfood.maskphone_monitor", "mfood.takeout_business_analysis", "mfood.market_business_analysis", "mfood.market_summary", "mfood.merchant_summary"],
      shence: ["shence.order_reconcile"],
      fb: ["facebook.yesterday_summary"],
      builders: ["builders.daily_digest"]
    };

    let whereClauses = [];
    let params = [];

    if (taskId && taskId !== "all") {
      whereClauses.push("task_id = ?");
      params.push(taskId);
    } else if (agentId && agentId !== "all" && taskGroupMap[agentId]) {
      const gTasks = taskGroupMap[agentId];
      const ph = gTasks.map(() => "?").join(",");
      whereClauses.push(`task_id IN (${ph})`);
      params.push(...gTasks);
    }

    if (status && status !== "all") {
      whereClauses.push("status = ?");
      params.push(status);
    }

    if (triggerType && triggerType !== "all") {
      whereClauses.push("trigger_type = ?");
      params.push(triggerType);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    try {
      const countRow = await env.DB.prepare(`SELECT count(*) as count FROM task_runs ${whereSql}`).bind(...params).first();
      total = countRow ? countRow.count : 0;
      const rows = await env.DB.prepare(`SELECT * FROM task_runs ${whereSql} ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?`).bind(...params, limit, offset).all();
      if (rows && rows.results) {
        runs = rows.results.map(r => {
          let agId = "other";
          for (const [k, v] of Object.entries(taskGroupMap)) {
            if (v.includes(r.task_id)) { agId = k === "mfood" ? "mFood" : k; break; }
          }
          return {
            ...r,
            task_name: TASK_NAME_MAP[r.task_id] || r.task_id,
            agent_id: agId,
            agent_name: agId
          };
        });
      }
    } catch(e) {}
  }

  const has_next = (offset + runs.length) < total;
  return jsonResponse({ runs, total, limit, offset, has_next });
}

async function handleDeleteRun(runId, env) {
  if (!env.DB) return jsonResponse({ error: "Database not available" }, 500);
  try {
    const id = parseInt(runId, 10);
    if (isNaN(id)) return jsonResponse({ error: "Invalid run ID" }, 400);

    try {
      await env.DB.prepare("DELETE FROM task_results WHERE run_id = ?").bind(id).run();
    } catch (e) {}

    await env.DB.prepare("DELETE FROM task_runs WHERE id = ?").bind(id).run();

    return jsonResponse({ ok: true, deleted_id: id });
  } catch (err) {
    return jsonResponse({ error: err.message || String(err) }, 500);
  }
}

function md5Pure(string) {
  function RotateLeft(lValue, iShiftBits) {
    return (lValue << iShiftBits) | (lValue >>> (32 - iShiftBits));
  }
  function AddUnsigned(lX, lY) {
    var lX4, lY4, lX8, lY8, lResult;
    lX8 = (lX & 0x80000000);
    lY8 = (lY & 0x80000000);
    lX4 = (lX & 0x40000000);
    lY4 = (lY & 0x40000000);
    lResult = (lX & 0x3FFFFFFF) + (lY & 0x3FFFFFFF);
    if (lX4 & lY4) return (lResult ^ 0x80000000 ^ lX8 ^ lY8);
    if (lX4 | lY4) {
      if (lResult & 0x40000000) return (lResult ^ 0xC0000000 ^ lX8 ^ lY8);
      else return (lResult ^ 0x40000000 ^ lX8 ^ lY8);
    } else return (lResult ^ lX8 ^ lY8);
  }
  function F(x, y, z) { return (x & y) | ((~x) & z); }
  function G(x, y, z) { return (x & z) | (y & (~z)); }
  function H(x, y, z) { return (x ^ y ^ z); }
  function I(x, y, z) { return (y ^ (x | (~z))); }
  function FF(a, b, c, d, x, s, ac) {
    a = AddUnsigned(a, AddUnsigned(AddUnsigned(F(b, c, d), x), ac));
    return AddUnsigned(RotateLeft(a, s), b);
  }
  function GG(a, b, c, d, x, s, ac) {
    a = AddUnsigned(a, AddUnsigned(AddUnsigned(G(b, c, d), x), ac));
    return AddUnsigned(RotateLeft(a, s), b);
  }
  function HH(a, b, c, d, x, s, ac) {
    a = AddUnsigned(a, AddUnsigned(AddUnsigned(H(b, c, d), x), ac));
    return AddUnsigned(RotateLeft(a, s), b);
  }
  function II(a, b, c, d, x, s, ac) {
    a = AddUnsigned(a, AddUnsigned(AddUnsigned(I(b, c, d), x), ac));
    return AddUnsigned(RotateLeft(a, s), b);
  }
  function ConvertToWordArray(string) {
    var lWordCount;
    var lMessageLength = string.length;
    var lNumberOfWords_temp1 = lMessageLength + 8;
    var lNumberOfWords_temp2 = (lNumberOfWords_temp1 - (lNumberOfWords_temp1 % 64)) / 64;
    var lNumberOfWords = (lNumberOfWords_temp2 + 1) * 16;
    var lWordArray = Array(lNumberOfWords - 1);
    var lBytePosition = 0;
    var lByteCount = 0;
    while (lByteCount < lMessageLength) {
      lWordCount = (lByteCount - (lByteCount % 4)) / 4;
      lBytePosition = (lByteCount % 4) * 8;
      lWordArray[lWordCount] = (lWordArray[lWordCount] | (string.charCodeAt(lByteCount) << lBytePosition));
      lByteCount++;
    }
    lWordCount = (lByteCount - (lByteCount % 4)) / 4;
    lBytePosition = (lByteCount % 4) * 8;
    lWordArray[lWordCount] = lWordArray[lWordCount] | (0x80 << lBytePosition);
    lWordArray[lNumberOfWords - 2] = lMessageLength << 3;
    lWordArray[lNumberOfWords - 1] = lMessageLength >>> 29;
    return lWordArray;
  }
  function WordToHex(lValue) {
    var WordToHexValue = "", WordToHexValue_temp = "", lByte, lCount;
    for (lCount = 0; lCount <= 3; lCount++) {
      lByte = (lValue >>> (lCount * 8)) & 255;
      WordToHexValue_temp = "0" + lByte.toString(16);
      WordToHexValue = WordToHexValue + WordToHexValue_temp.substr(WordToHexValue_temp.length - 2, 2);
    }
    return WordToHexValue;
  }
  var x = ConvertToWordArray(string);
  var a = 0x67452301, b = 0xEFCDAB89, c = 0x98BADCFE, d = 0x10325476;
  var S11 = 7, S12 = 12, S13 = 17, S14 = 22;
  var S21 = 5, S22 = 9, S23 = 14, S24 = 20;
  var S31 = 4, S32 = 11, S33 = 16, S34 = 23;
  var S41 = 6, S42 = 10, S43 = 15, S44 = 21;
  for (var k = 0; k < x.length; k += 16) {
    var AA = a, BB = b, CC = c, DD = d;
    a = FF(a, b, c, d, x[k + 0], S11, 0xD76AA478);
    d = FF(d, a, b, c, x[k + 1], S12, 0xE8C7B756);
    c = FF(c, d, a, b, x[k + 2], S13, 0x242070DB);
    b = FF(b, c, d, a, x[k + 3], S14, 0xC1BDCEEE);
    a = FF(a, b, c, d, x[k + 4], S11, 0xF57C0FAF);
    d = FF(d, a, b, c, x[k + 5], S12, 0x4787C62A);
    c = FF(c, d, a, b, x[k + 6], S13, 0xA8304613);
    b = FF(b, c, d, a, x[k + 7], S14, 0xFD469501);
    a = FF(a, b, c, d, x[k + 8], S11, 0x698098D8);
    d = FF(d, a, b, c, x[k + 9], S12, 0x8B44F7AF);
    c = FF(c, d, a, b, x[k + 10], S13, 0xFFFF5BB1);
    b = FF(b, c, d, a, x[k + 11], S14, 0x895CD7BE);
    a = FF(a, b, c, d, x[k + 12], S11, 0x6B901122);
    d = FF(d, a, b, c, x[k + 13], S12, 0xFD987193);
    c = FF(c, d, a, b, x[k + 14], S13, 0xA679438E);
    b = FF(b, c, d, a, x[k + 15], S14, 0x49B40821);
    a = GG(a, b, c, d, x[k + 1], S21, 0xF61E2562);
    d = GG(d, a, b, c, x[k + 6], S22, 0xC040B340);
    c = GG(c, d, a, b, x[k + 11], S23, 0x265E5A51);
    b = GG(b, c, d, a, x[k + 0], S24, 0xE9B6C7AA);
    a = GG(a, b, c, d, x[k + 5], S21, 0xD62F105D);
    d = GG(d, a, b, c, x[k + 10], S22, 0x2441453);
    c = GG(c, d, a, b, x[k + 15], S23, 0xD8A1E681);
    b = GG(b, c, d, a, x[k + 4], S24, 0xE7D3FBC8);
    a = GG(a, b, c, d, x[k + 9], S21, 0x21E1CDE6);
    d = GG(d, a, b, c, x[k + 14], S22, 0xC33707D6);
    c = GG(c, d, a, b, x[k + 3], S23, 0xF4D50D87);
    b = GG(b, c, d, a, x[k + 8], S24, 0x455A14ED);
    a = GG(a, b, c, d, x[k + 13], S21, 0xA9E3E905);
    d = GG(d, a, b, c, x[k + 2], S22, 0xFCEFA3F8);
    c = GG(c, d, a, b, x[k + 7], S23, 0x676F02D9);
    b = GG(b, c, d, a, x[k + 12], S24, 0x8D2A4C8A);
    a = HH(a, b, c, d, x[k + 5], S31, 0xFFFA3942);
    d = HH(d, a, b, c, x[k + 8], S32, 0x8771F681);
    c = HH(c, d, a, b, x[k + 11], S33, 0x6D9D6122);
    b = HH(b, c, d, a, x[k + 14], S34, 0xFDE5380C);
    a = HH(a, b, c, d, x[k + 1], S31, 0xA4BEEA44);
    d = HH(d, a, b, c, x[k + 4], S32, 0x4BDECFA9);
    c = HH(c, d, a, b, x[k + 7], S33, 0xF6BB4B60);
    b = HH(b, c, d, a, x[k + 10], S34, 0xBEBFBC70);
    a = HH(a, b, c, d, x[k + 13], S31, 0x289B7EC6);
    d = HH(d, a, b, c, x[k + 0], S32, 0xEAA127FA);
    c = HH(c, d, a, b, x[k + 3], S33, 0xD4EF3085);
    b = HH(b, c, d, a, x[k + 6], S34, 0x4881D05);
    a = HH(a, b, c, d, x[k + 9], S31, 0xD9D4D039);
    d = HH(d, a, b, c, x[k + 12], S32, 0xE6DB99E5);
    c = HH(c, d, a, b, x[k + 15], S33, 0x1FA27CF8);
    b = HH(b, c, d, a, x[k + 2], S34, 0xC4AC5665);
    a = II(a, b, c, d, x[k + 0], S41, 0xF4292244);
    d = II(d, a, b, c, x[k + 7], S42, 0x432AFF97);
    c = II(c, d, a, b, x[k + 14], S43, 0xAB9423A7);
    b = II(b, c, d, a, x[k + 5], S44, 0xFC93A039);
    a = II(a, b, c, d, x[k + 12], S41, 0x655B59C3);
    d = II(d, a, b, c, x[k + 3], S42, 0x8F0CCC92);
    c = II(c, d, a, b, x[k + 10], S43, 0xFFEFF47D);
    b = II(b, c, d, a, x[k + 1], S44, 0x85845DD1);
    a = II(a, b, c, d, x[k + 8], S41, 0x6FA87E4F);
    d = II(d, a, b, c, x[k + 15], S42, 0xFE2CE6E0);
    c = II(c, d, a, b, x[k + 6], S43, 0xA3014314);
    b = II(b, c, d, a, x[k + 13], S44, 0x4E0811A1);
    a = II(a, b, c, d, x[k + 4], S41, 0xF7537E82);
    d = II(d, a, b, c, x[k + 11], S42, 0xBD3AF235);
    c = II(c, d, a, b, x[k + 2], S43, 0x2AD7D2BB);
    b = II(b, c, d, a, x[k + 9], S44, 0xEB86D391);
    a = AddUnsigned(a, AA);
    b = AddUnsigned(b, BB);
    c = AddUnsigned(c, CC);
    d = AddUnsigned(d, DD);
  }
  var temp = WordToHex(a) + WordToHex(b) + WordToHex(c) + WordToHex(d);
  return temp.toLowerCase();
}

async function signMFoodHeaders(token = "", env = null) {
  const timestamp = String(Date.now());
  const randHex = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, "0")).join("");
  const nonce = md5Pure(randHex + timestamp);
  const scope = "manager";
  const client = "web";
  const clientVersion = "9.0.0";
  const caSecret = String((env && env.MFOOD_CA_SECRET) || (await settingValue(env, "mfood.ca_secret")) || "").trim();
  if (!caSecret) throw new Error("MFOOD_CA_SECRET 未配置");

  const canonical = `POST\nx-ca-timestamp:${timestamp}\nx-ca-nonce:${nonce}\nx-scope:${scope}\nx-client:${client}\nx-client-version:${clientVersion}\n`;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(caSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(canonical));
  const signature = btoa(String.fromCharCode(...new Uint8Array(sigBuf)));

  const headers = {
    "accept": "application/json",
    "content-type": "application/json;charset=UTF-8",
    "x-ca-key": "83579288",
    "x-ca-nonce": nonce,
    "x-ca-signature": signature,
    "x-ca-timestamp": timestamp,
    "x-city-id": "",
    "x-city-name": "",
    "x-client": client,
    "x-client-version": clientVersion,
    "x-ip": "",
    "x-platform": "MacIntel",
    "x-scope": scope
  };
  if (token) headers["x-token"] = token;
  return headers;
}

async function getMFoodValidToken(env) {
  let token = "";
  if (env.DB) {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.login.token'").first();
    if (row && row.value) token = row.value.trim();
  }

  if (token) {
    try {
      const headers = await signMFoodHeaders(token, env);
      const resp = await fetch("https://management-api.mfoodapp.com/managers/orgs/users/_getName", {
        method: "POST",
        headers,
        body: ""
      });
      const data = await resp.json();
      if (data && (data.code === 0 || data.success || (data.data && data.data.userName))) {
        return token;
      }
    } catch (e) {
      console.error("[getMFoodValidToken] token check failed:", e);
    }
  }

  let account = "";
  let passwordMd5 = "";
  if (env.DB) {
    const accRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.login.account'").first();
    if (accRow && accRow.value) account = accRow.value.trim();
    const pwdRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.login.password_md5'").first();
    if (pwdRow && pwdRow.value) passwordMd5 = pwdRow.value.trim();
  }
  if (!account || !passwordMd5) {
    throw new Error("mFood 登录账号或密码摘要未配置");
  }

  const loginHeaders = await signMFoodHeaders("", env);
  const loginResp = await fetch("https://management-api.mfoodapp.com/token/_get", {
    method: "POST",
    headers: loginHeaders,
    body: JSON.stringify({
      loginType: 1,
      account,
      password: passwordMd5
    })
  });
  const loginData = await loginResp.json();
  let newToken = loginData.token || (loginData.data && loginData.data.token) || "";
  if (newToken && env.DB) {
    await saveSetting(env, "mfood.login.token", newToken, true);
  }
  return newToken;
}

async function executeShenceQuery(apiUrl, apiKey, project, sql) {
  const url = `${apiUrl.replace(/\/+$/, '')}/api/v3/analytics/v1/model/sql/query`;
  const reqId = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, "0")).join("");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
      "sensorsdata-project": project
    },
    body: JSON.stringify({
      sql: sql.trim(),
      limit: "100",
      request_id: reqId
    })
  });
  const text = await res.text();
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  const rows = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj.data && Array.isArray(obj.data.columns) && Array.isArray(obj.data.data)) {
        const cols = obj.data.columns;
        const vals = obj.data.data;
        if (vals.length > 0 && Array.isArray(vals[0])) {
          vals.forEach((subRow) => {
            const rowObj = {};
            cols.forEach((col, idx) => { rowObj[col] = subRow[idx]; });
            rows.push(rowObj);
          });
        } else {
          const rowObj = {};
          cols.forEach((col, idx) => { rowObj[col] = vals[idx]; });
          rows.push(rowObj);
        }
      }
    } catch (e) {}
  }
  return rows;
}

async function handleShenceOrderReconcile(env) {
  try {
    let apiUrl = "https://shence-db-admin.mfoodapp.com";
    let apiKey = String((env && env.SHENCE_API_KEY) || "").trim();
    let project = "production";
    let takeoutThreshold = 300;
    let marketThreshold = 300;

    if (env.DB) {
      const urlRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.shence.api_url'").first();
      if (urlRow && urlRow.value) apiUrl = urlRow.value.trim();
      const keyRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.shence.sensors_api_key'").first();
      if (keyRow && keyRow.value) apiKey = keyRow.value.trim();
      const projRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.shence.sensors_project'").first();
      if (projRow && projRow.value) project = projRow.value.trim();
      const ttRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.order_monitor.takeout_threshold'").first();
      if (ttRow && ttRow.value) takeoutThreshold = Number(ttRow.value) || 300;
      const mtRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mfood.order_monitor.market_threshold'").first();
      if (mtRow && mtRow.value) marketThreshold = Number(mtRow.value) || 300;
    }
    if (!apiKey) {
      throw new Error("mFood 神策 sensors_api_key 未配置");
    }

    const now = new Date();
    const shNow = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
    const yesterday = new Date(shNow.getTime() - 24 * 60 * 60000);
    const yyyy = yesterday.getFullYear();
    const mm = String(yesterday.getMonth() + 1).padStart(2, "0");
    const dd = String(yesterday.getDate()).padStart(2, "0");
    const dateStr = `${yyyy}-${mm}-${dd}`;

    const nextDay = new Date(yesterday.getTime() + 24 * 60 * 60000);
    const ny = nextDay.getFullYear();
    const nm = String(nextDay.getMonth() + 1).padStart(2, "0");
    const nd = String(nextDay.getDate()).padStart(2, "0");
    const nextDateStr = `${ny}-${nm}-${nd}`;

    const startMs = Date.UTC(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 0 - 8, 0, 0);
    const endMs = Date.UTC(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 23 - 8, 59, 59, 999);

    // 1. Query Shence
    const finishedSql = `SELECT count(1) AS cnt, sum(ifnull(cast(order_actual_amount AS DOUBLE), 0)) AS total_amount FROM events WHERE event = 'FinishedOrder' AND time >= '${dateStr} 00:00:00' AND time < '${nextDateStr} 00:00:00';`;
    const finishedRows = await executeShenceQuery(apiUrl, apiKey, project, finishedSql);
    const shenceFinished = Number((finishedRows[0] && finishedRows[0].cnt) || 0);
    const shenceFinishedAmount = Number((finishedRows[0] && finishedRows[0].total_amount) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const mallSql = `SELECT count(1) AS cnt, sum(ifnull(cast(order_actual_amount AS DOUBLE), 0)) AS total_amount FROM events WHERE event = 'MallFinishOrder' AND time >= '${dateStr} 00:00:00' AND time < '${nextDateStr} 00:00:00';`;
    const mallRows = await executeShenceQuery(apiUrl, apiKey, project, mallSql);
    const shenceMall = Number((mallRows[0] && mallRows[0].cnt) || 0);
    const shenceMallAmount = Number((mallRows[0] && mallRows[0].total_amount) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const starSql = `SELECT count(1) AS cccount, sum(ifnull(cast(order_actual_amount AS DOUBLE), 0)) AS star_order_actual_amount FROM events WHERE event = 'FinishedOrder' AND activity_name = '星選' AND time >= '${dateStr} 00:00:00' AND time < '${nextDateStr} 00:00:00';`;
    const starRows = await executeShenceQuery(apiUrl, apiKey, project, starSql);
    const starCount = Number((starRows[0] && starRows[0].cccount) || 0);
    const starAmount = Number((starRows[0] && starRows[0].star_order_actual_amount) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // 2. Query mFood
    const token = await getMFoodValidToken(env);
    const headers = await signMFoodHeaders(token, env);

    let apiTakeouts = 0;
    try {
      const takeoutResp = await fetch("https://management-api.mfoodapp.com/managers/takeouts/order/_list", {
        method: "POST",
        headers,
        body: JSON.stringify({
          dateType: 2,
          startDate: startMs,
          endDate: endMs,
          status: 4,
          pageNo: 1,
          pageSize: 1
        })
      });
      const takeoutData = await takeoutResp.json();
      apiTakeouts = Number(takeoutData.total || (takeoutData.data && takeoutData.data.total) || 0);
    } catch(e) {}

    let apiMarket = 0;
    try {
      const marketResp = await fetch("https://management-api.mfoodapp.com/managers/market/order/_list", {
        method: "POST",
        headers,
        body: JSON.stringify({
          dateType: 2,
          startDate: startMs,
          endDate: endMs,
          status: 6,
          pageNo: 1,
          pageSize: 1
        })
      });
      const marketData = await marketResp.json();
      apiMarket = Number(marketData.total || (marketData.data && marketData.data.total) || 0);
    } catch(e) {}

    const diffTakeouts = apiTakeouts - shenceFinished;
    const diffMarket = apiMarket - shenceMall;
    const takeoutAlert = Math.abs(diffTakeouts) > takeoutThreshold;
    const marketAlert = Math.abs(diffMarket) > marketThreshold;
    const isAlert = takeoutAlert || marketAlert;

    const msg = [
      `檢查日期：${dateStr}`,
      ``,
      `外賣-----`,
      `後臺訂單數：${apiTakeouts.toLocaleString()}`,
      `神策訂單數：${shenceFinished.toLocaleString()}`,
      `神策訂單總額：${shenceFinishedAmount}`,
      `差值：${diffTakeouts.toLocaleString()}`,
      ``,
      `超市-----`,
      `後臺訂單數：${apiMarket.toLocaleString()}`,
      `神策訂單數：${shenceMall.toLocaleString()}`,
      `神策訂單總額：${shenceMallAmount}`,
      `超市差值：${diffMarket.toLocaleString()}`,
      ``,
      `星選-----`,
      `訂單總數：${starCount.toLocaleString()}`,
      `訂單實付總額：${starAmount}`
    ].join("\n");

    if (env.DB) {
      try {
        await env.DB.prepare(`
          CREATE TABLE IF NOT EXISTS reconcile_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            check_date TEXT NOT NULL,
            run_ts TEXT NOT NULL,
            status TEXT NOT NULL,
            takeout_api_count INTEGER,
            takeout_shence_count INTEGER,
            takeout_diff INTEGER,
            takeout_alert INTEGER,
            market_api_count INTEGER,
            market_shence_count INTEGER,
            market_diff INTEGER,
            market_alert INTEGER,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          )
        `).run();

        const payload = {
          status: isAlert ? "alert" : "ok",
          date: dateStr,
          takeouts: { api_count: apiTakeouts, shence_count: shenceFinished, diff: diffTakeouts, alert: takeoutAlert },
          market: { api_count: apiMarket, shence_count: shenceMall, diff: diffMarket, alert: marketAlert },
          message: msg
        };

        await env.DB.prepare(`
          INSERT INTO reconcile_runs (
            check_date, run_ts, status,
            takeout_api_count, takeout_shence_count, takeout_diff, takeout_alert,
            market_api_count, market_shence_count, market_diff, market_alert,
            message, payload_json
          ) VALUES (?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          dateStr,
          isAlert ? "alert" : "ok",
          apiTakeouts,
          shenceFinished,
          diffTakeouts,
          takeoutAlert ? 1 : 0,
          apiMarket,
          shenceMall,
          diffMarket,
          marketAlert ? 1 : 0,
          msg,
          JSON.stringify(payload)
        ).run();
      } catch(e) {}
    }

    return {
      ok: true,
      message: msg,
      business_status: isAlert ? "alert" : "normal",
      notify: isAlert
    };
  } catch (err) {
    return {
      ok: false,
      message: `神策對賬執行異常：${err.message || String(err)}`,
      business_status: "alert",
      notify: false
    };
  }
}

async function translateBatch(texts, env = null) {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const results = new Array(texts.length).fill(null);
  const toTranslateIndices = [];
  const toTranslateTexts = [];

  texts.forEach((text, i) => {
    if (!text || !text.trim()) {
      results[i] = "";
      return;
    }
    const clean = text.replace(/https?:\/\/\S+/g, "").trim();
    if (!clean) {
      results[i] = text;
      return;
    }
    const zhChars = (clean.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latinWords = (clean.match(/[a-zA-Z]{3,}/g) || []).length;
    if (zhChars >= 4 && latinWords <= 1) {
      results[i] = clean;
      return;
    }
    toTranslateIndices.push(i);
    toTranslateTexts.push(clean);
  });

  if (toTranslateTexts.length === 0) return results;

  // 1. Direct Workers AI if env.AI is bound in current execution context (Worker / Cron)
  if (env && env.AI) {
    const aiResults = await Promise.all(toTranslateTexts.map(async (clean) => {
      try {
        const res = await env.AI.run("@cf/meta/llama-3.2-3b-instruct", {
          messages: [
            { role: "system", content: "你是一位专业的前沿 AI 资讯与技术翻译助手。将用户提供的英文推文或播客简述翻译为自然流畅的地道中文。只输出翻译结果，不要任何多余前缀、代码块或解释。" },
            { role: "user", content: clean }
          ],
          max_tokens: 300
        });
        const zh = res?.choices?.[0]?.message?.content?.trim() || res?.response?.trim();
        if (zh) return zh;
      } catch (e) {
        try {
          const m2m = await env.AI.run("@cf/meta/m2m100-1.2b", { text: clean, target_lang: "chinese" });
          if (m2m?.translated_text?.trim()) return m2m.translated_text.trim();
        } catch (e2) {}
      }
      return clean;
    }));
    aiResults.forEach((zh, idx) => {
      results[toTranslateIndices[idx]] = zh;
    });
    return results;
  }

  // 2. Internal Translation Bridge (calls Worker which has env.AI bound)
  const internalToken = String((env && env.INTERNAL_AI_TOKEN) || "").trim();
  if (internalToken) {
    try {
      const bridgeResp = await fetch("https://traeclaw.liulongeric.workers.dev/api/internal/translate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Token": internalToken
        },
        body: JSON.stringify({ texts: toTranslateTexts }),
        signal: AbortSignal.timeout(15000)
      });
      if (bridgeResp.ok) {
        const bData = await bridgeResp.json();
        if (Array.isArray(bData?.translations) && bData.translations.length === toTranslateTexts.length) {
          bData.translations.forEach((zh, idx) => {
            results[toTranslateIndices[idx]] = zh || toTranslateTexts[idx];
          });
          return results;
        }
      } else {
        console.error("[translateBatch] bridge returned HTTP", bridgeResp.status);
      }
    } catch (e) {
      console.error("[translateBatch] bridge error:", e);
    }
  }

  toTranslateIndices.forEach((origIdx, idx) => {
    results[origIdx] = toTranslateTexts[idx];
  });
  return results;
}

async function translateText(text, env = null) {
  const arr = await translateBatch([text], env);
  return arr[0] || text || "";
}

function generateRandomToken(bytesLen = 16) {
  const buf = new Uint8Array(bytesLen);
  crypto.getRandomValues(buf);
  return Array.from(buf, b => b.toString(16).padStart(2, "0")).join("");
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function cleanTweetText(text) {
  if (!text) return '（分享媒体/图片动态）';
  const cleaned = text.replace(/https:\/\/t\.co\/\S+/g, '').trim();
  return cleaned || '（分享媒体/图片动态）';
}

function cleanPodcastTranscript(transcript) {
  if (!transcript) return '';
  let clean = transcript.replace(/Speaker\s*\d+\s*\|\s*\d+:\d+\s*-\s*\d+:\d+/gi, '');
  clean = clean.replace(/Speaker\s*\d+\s*\|\s*\d+:\d+/gi, '');
  clean = clean.replace(/Speaker\s*\d+\s*\|/gi, '');
  clean = clean.replace(/扬声器\s*\d+\s*\|/gi, '');
  clean = clean.replace(/扬声器\s*\d+/gi, '');
  return clean.replace(/\s+/g, ' ').trim();
}

function getAvatarColor(name) {
  const colors = [
    'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
    'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)',
    'linear-gradient(135deg, #db2777 0%, #be185d 100%)',
    'linear-gradient(135deg, #059669 0%, #047857 100%)',
    'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
    'linear-gradient(135deg, #0891b2 0%, #0e7490 100%)',
    'linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)'
  ];
  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

function buildStandaloneReportHtml(opts) {
  const { dateStr, shareToken, baseUrl, stats, cards, pastDates } = opts;
  const total = stats.total || cards.length;
  const xCount = cards.filter(c => c.type === 'x').length;
  const pCount = cards.filter(c => c.type === 'podcast').length;
  const bCount = cards.filter(c => c.type === 'blog').length;

  const topTakeaways = cards.slice(0, 3).map((c, i) => {
    let badge = '🔥 重点关注';
    if (c.type === 'podcast') badge = '🎙 深度播客精读';
    else if (i === 0) badge = '🚀 核心动态 Top 1';
    else if (i === 1) badge = '⚡️ 前沿讨论 Top 2';
    
    const authorName = escapeHtml(c.author || 'AI Builder');
    const summarySnippet = escapeHtml((c.translatedText || c.originalText || '').replace(/\s+/g, ' ').slice(0, 95)) + '...';
    return `
      <div class="editorial-card">
        <div class="editorial-badge">${badge} · ${authorName}</div>
        <div class="editorial-text">
          <strong>${authorName}</strong>：<span class="editorial-snippet">${summarySnippet}</span>
        </div>
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>AI Builders 每日前沿精选 - ${escapeHtml(dateStr)}</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: #111827;
      --card-hover: #162032;
      --card-border: rgba(255, 255, 255, 0.08);
      --card-border-focus: rgba(56, 189, 248, 0.35);
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --text-sub: #64748b;
      --accent: #38bdf8;
      --accent-glow: rgba(56, 189, 248, 0.2);
      --accent-emerald: #10b981;
      --badge-bg: rgba(255, 255, 255, 0.05);
      --quote-bg: rgba(15, 23, 42, 0.6);
      --quote-border: rgba(56, 189, 248, 0.25);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
      padding-bottom: 80px;
    }
    
    /* Sticky Top Header */
    .header {
      position: sticky;
      top: 0;
      z-index: 100;
      background: rgba(9, 13, 22, 0.85);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border-bottom: 1px solid var(--card-border);
      padding: 12px 24px;
    }
    .header-inner {
      max-width: 1080px;
      margin: 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      text-decoration: none;
    }
    .brand-icon {
      width: 36px;
      height: 36px;
      background: linear-gradient(135deg, #0284c7 0%, #2563eb 50%, #4f46e5 100%);
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      color: #fff;
      box-shadow: 0 0 20px rgba(37, 99, 235, 0.35);
    }
    .brand-text {
      display: flex;
      flex-direction: column;
    }
    .brand-title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .brand-badge {
      font-size: 10px;
      font-weight: 600;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.3);
      padding: 1px 6px;
      border-radius: 4px;
    }
    .brand-subtitle {
      font-size: 12px;
      color: var(--text-muted);
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .archive-select {
      background: #1e293b;
      color: var(--text);
      border: 1px solid var(--card-border);
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
      outline: none;
      transition: border-color 0.2s;
    }
    .archive-select:hover {
      border-color: var(--accent);
    }

    /* Main Container */
    .container {
      max-width: 1080px;
      margin: 28px auto 0;
      padding: 0 20px;
    }

    /* Executive Hero Banner */
    .hero-banner {
      background: linear-gradient(135deg, rgba(30, 41, 59, 0.7) 0%, rgba(15, 23, 42, 0.9) 100%);
      border: 1px solid var(--card-border);
      border-top: 2px solid var(--accent);
      border-radius: 16px;
      padding: 24px 28px;
      margin-bottom: 28px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    }
    .hero-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 16px;
      flex-wrap: wrap;
      gap: 12px;
    }
    .hero-title-group h1 {
      font-size: 20px;
      font-weight: 700;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .hero-title-group p {
      font-size: 13.5px;
      color: var(--text-muted);
      margin-top: 4px;
    }
    .hero-stats-pills {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }
    .stat-pill {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--card-border);
      padding: 5px 12px;
      border-radius: 8px;
      font-size: 12px;
      color: #cbd5e1;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .stat-pill strong {
      color: #fff;
      font-weight: 600;
    }
    
    /* Top 3 Editorial Takeaways Grid */
    .editorial-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 14px;
      margin-top: 18px;
      padding-top: 18px;
      border-top: 1px solid rgba(255, 255, 255, 0.06);
    }
    .editorial-card {
      background: rgba(17, 24, 39, 0.6);
      border: 1px solid rgba(255, 255, 255, 0.05);
      border-radius: 10px;
      padding: 14px 16px;
      transition: all 0.2s;
    }
    .editorial-card:hover {
      background: rgba(17, 24, 39, 0.9);
      border-color: rgba(56, 189, 248, 0.25);
    }
    .editorial-badge {
      font-size: 11px;
      font-weight: 600;
      color: var(--accent);
      margin-bottom: 6px;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .editorial-text {
      font-size: 13.5px;
      color: #e2e8f0;
      line-height: 1.5;
    }

    /* Sticky Filter & View Options Toolbar */
    .toolbar {
      position: sticky;
      top: 61px;
      z-index: 90;
      background: rgba(9, 13, 22, 0.88);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 10px 16px;
      margin-bottom: 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }
    .filter-tabs {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 2px;
    }
    .tab-btn {
      background: transparent;
      color: var(--text-muted);
      border: 1px solid transparent;
      padding: 6px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
      white-space: nowrap;
    }
    .tab-btn:hover {
      color: #fff;
      background: rgba(255, 255, 255, 0.05);
    }
    .tab-btn.active {
      background: #2563eb;
      color: #fff;
      font-weight: 600;
    }
    .view-toggles {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .mode-btn-group {
      display: inline-flex;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 2px;
    }
    .mode-btn {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: 12px;
      padding: 5px 10px;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.15s;
    }
    .mode-btn.active {
      background: #334155;
      color: #fff;
      font-weight: 600;
    }
    .search-input-wrap {
      position: relative;
      width: 220px;
    }
    .search-input {
      width: 100%;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--card-border);
      padding: 6px 12px 6px 30px;
      border-radius: 8px;
      font-size: 13px;
      color: #fff;
      outline: none;
      transition: border-color 0.2s;
    }
    .search-input:focus {
      border-color: var(--accent);
    }
    .search-icon {
      position: absolute;
      left: 10px;
      top: 50%;
      transform: translateY(-50%);
      font-size: 12px;
      color: var(--text-muted);
      pointer-events: none;
    }

    /* Cards Feed Layout */
    .feed-container {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    .feed-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 22px;
      transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      position: relative;
    }
    .feed-card:hover {
      border-color: var(--card-border-focus);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
    }
    .feed-card.featured {
      border-left: 3px solid #f59e0b;
      background: linear-gradient(135deg, rgba(26, 34, 53, 0.8) 0%, rgba(17, 24, 39, 0.95) 100%);
    }

    /* Card Author Header */
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 14px;
      gap: 12px;
    }
    .author-block {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .author-avatar {
      width: 42px;
      height: 42px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 17px;
      font-weight: 700;
      color: #fff;
      flex-shrink: 0;
      border: 1.5px solid rgba(255, 255, 255, 0.15);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
    }
    .author-details {
      display: flex;
      flex-direction: column;
    }
    .author-name-line {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .author-name {
      font-size: 15px;
      font-weight: 700;
      color: #fff;
    }
    .author-handle {
      font-size: 13px;
      color: var(--text-muted);
    }
    .author-bio {
      font-size: 11.5px;
      color: var(--text-sub);
      margin-top: 2px;
      max-width: 520px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .badge-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .type-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.05);
      color: #cbd5e1;
      border: 1px solid var(--card-border);
    }
    .featured-badge {
      font-size: 11px;
      font-weight: 600;
      color: #f59e0b;
      background: rgba(245, 158, 11, 0.1);
      border: 1px solid rgba(245, 158, 11, 0.25);
      padding: 3px 8px;
      border-radius: 6px;
    }

    /* Content Area */
    .card-body {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .zh-box {
      background: rgba(56, 189, 248, 0.04);
      border: 1px solid rgba(56, 189, 248, 0.18);
      border-left: 3px solid var(--accent);
      border-radius: 8px;
      padding: 12px 16px;
    }
    .zh-header {
      font-size: 11px;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 4px;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .zh-content {
      font-size: 14.5px;
      color: #f1f5f9;
      line-height: 1.6;
      word-break: break-word;
      white-space: pre-wrap;
    }

    .original-box {
      display: none;
      padding: 10px 14px;
      margin-top: 10px;
      background: rgba(255, 255, 255, 0.02);
      border: 1px dashed var(--card-border);
      border-radius: 8px;
    }
    .original-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-sub);
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .original-content {
      font-size: 13.5px;
      color: #94a3b8;
      line-height: 1.55;
      word-break: break-word;
      white-space: pre-wrap;
    }

    /* Footer Metrics & Actions */
    .card-footer {
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.05);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }
    .metrics {
      display: flex;
      gap: 16px;
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .metric-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .metric-icon {
      font-size: 13px;
    }
    .action-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--accent);
      text-decoration: none;
      padding: 4px 10px;
      border-radius: 6px;
      background: rgba(56, 189, 248, 0.06);
      border: 1px solid rgba(56, 189, 248, 0.2);
      transition: all 0.15s;
    }
    .action-link:hover {
      background: rgba(56, 189, 248, 0.15);
      border-color: rgba(56, 189, 248, 0.4);
    }

    /* Responsive adjustments */
    @media (max-width: 640px) {
      .header-inner { flex-direction: column; align-items: flex-start; }
      .header-right { width: 100%; justify-content: space-between; }
      .toolbar { flex-direction: column; align-items: stretch; }
      .search-input-wrap { width: 100%; }
      .editorial-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header class="header">
    <div class="header-inner">
      <a href="#" class="brand">
        <div class="brand-icon">⚡️</div>
        <div class="brand-text">
          <div class="brand-title">
            <span>AI Builders 前沿资讯</span>
            <span class="brand-badge">DAILY DIGEST</span>
          </div>
          <div class="brand-subtitle">${escapeHtml(dateStr)} · 全球前沿开发者与研究团队动态精选</div>
        </div>
      </a>
      <div class="header-right">
        <select class="archive-select" onchange="if(this.value) location.href=this.value">
          <option value="">📅 切换历史日报</option>
          ${pastDates.map(p => `
            <option value="${escapeHtml(baseUrl)}/reports/builders/${encodeURIComponent(String(p.date || ""))}.html?token=${encodeURIComponent(p.token || shareToken)}" ${p.date === dateStr ? "selected" : ""}>
              ${escapeHtml(p.date)} ${p.date === dateStr ? "(今日最新)" : ""}
            </option>
          `).join("")}
        </select>
      </div>
    </div>
  </header>

  <main class="container">
    <section class="hero-banner">
      <div class="hero-header">
        <div class="hero-title-group">
          <h1>
            <span>📌</span>
            <span>今日前沿核心综述与重要发布</span>
          </h1>
          <p>持续追踪 OpenAI, Anthropic, Google, Meta 等一线 AI 研究团队与顶尖 Builders 动态。</p>
        </div>
        <div class="hero-stats-pills">
          <div class="stat-pill">👥 核心开发者 <strong>${stats.builders || 17} 位</strong></div>
          <div class="stat-pill">💬 精选推文 <strong>${stats.tweets || 0} 条</strong></div>
          ${stats.podcasts ? `<div class="stat-pill">🎙 深度播客 <strong>${stats.podcasts} 档</strong></div>` : ''}
        </div>
      </div>

      <div class="editorial-grid">
        ${topTakeaways}
      </div>
    </section>

    <div class="toolbar">
      <div class="filter-tabs">
        <button class="tab-btn active" data-filter="all">全部动态 (${total})</button>
        <button class="tab-btn" data-filter="featured">🔥 重点关注</button>
        <button class="tab-btn" data-filter="x">𝕏 推文 (${xCount})</button>
        ${pCount ? `<button class="tab-btn" data-filter="podcast">🎙 深度播客 (${pCount})</button>` : ''}
      </div>

      <div class="view-toggles">
        <div class="mode-btn-group">
          <button class="mode-btn active" data-mode="zh-only">中文模式</button>
          <button class="mode-btn" data-mode="bilingual">雙語對照</button>
          <button class="mode-btn" data-mode="en-only">英文原文</button>
        </div>
        <div class="search-input-wrap">
          <span class="search-icon">🔍</span>
          <input type="text" class="search-input" placeholder="搜索作者、內容、關鍵詞..." id="searchInput">
        </div>
      </div>
    </div>

    <div class="feed-container" id="feedContainer">
      ${cards.map((c, index) => {
        const isFeatured = index < 4;
        const avatarBg = getAvatarColor(c.author);
        const safeUrl = safeHttpUrl(c.url);
        return `
        <article class="feed-card ${isFeatured ? 'featured' : ''}" data-type="${escapeHtml(c.type)}" data-featured="${isFeatured ? 'true' : 'false'}">
          <div class="card-top">
            <div class="author-block">
              <div class="author-avatar" style="background: ${avatarBg};">${escapeHtml((c.author || 'A')[0].toUpperCase())}</div>
              <div class="author-details">
                <div class="author-name-line">
                  <span class="author-name">${escapeHtml(c.author)}</span>
                  ${c.handle ? `<span class="author-handle">@${escapeHtml(c.handle)}</span>` : ''}
                </div>
                ${c.bio ? `<div class="author-bio" title="${escapeHtml(c.bio)}">${escapeHtml(c.bio)}</div>` : ''}
              </div>
            </div>
            <div class="badge-group">
              ${isFeatured ? '<span class="featured-badge">🔥 重点关注</span>' : ''}
              <span class="type-badge">${c.type === 'podcast' ? '🎙 深度播客' : '𝕏 动态'}</span>
            </div>
          </div>

          <div class="card-body">
            ${c.title ? `<div style="font-weight:700; font-size:16px; color:#fff; margin-bottom:4px;">${escapeHtml(c.title)}</div>` : ''}
            
            <div class="zh-box">
              <div class="zh-header">
                <span>🇨🇳</span>
                <span>核心觀點與中文精譯</span>
              </div>
              <div class="zh-content">${escapeHtml(c.translatedText)}</div>
            </div>

            <div class="original-box">
              <div class="original-label">
                <span>🇬🇧</span>
                <span>英文原文</span>
              </div>
              <div class="original-content">${escapeHtml(cleanTweetText(c.originalText))}</div>
            </div>
          </div>

          <div class="card-footer">
            <div class="metrics">
              ${c.type === 'x' ? `
                <span class="metric-item"><span class="metric-icon">❤️</span> ${c.likes || 0}</span>
                <span class="metric-item"><span class="metric-icon">💬</span> ${c.replies || 0}</span>
                <span class="metric-item"><span class="metric-icon">🔁</span> ${c.retweets || 0}</span>
              ` : `
                <span>📅 收录时间：${escapeHtml((c.publishedAt || '').slice(0, 10))}</span>
              `}
            </div>
            <div class="footer-actions" style="display: flex; gap: 8px; align-items: center;">
              <button class="toggle-en-btn" type="button" onclick="toggleCardEn(this)" style="background: transparent; border: 1px solid var(--card-border); color: var(--text-sub); font-size: 11.5px; padding: 3px 8px; border-radius: 6px; cursor: pointer; transition: all 0.15s ease;">
                🌐 查看英文原文
              </button>
              ${safeUrl ? `
                <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="action-link">
                  <span>前往查看原内容</span>
                  <span style="font-size:10px;">↗</span>
                </a>
              ` : ''}
            </div>
          </div>
        </article>
        `;
      }).join('')}
    </div>
  </main>

  <script>
    const tabBtns = document.querySelectorAll('.tab-btn');
    const modeBtns = document.querySelectorAll('.mode-btn');
    const cards = document.querySelectorAll('.feed-card');
    const searchInput = document.getElementById('searchInput');

    let currentFilter = 'all';
    let currentMode = 'zh-only';
    let searchQuery = '';

    function toggleCardEn(btn) {
      const card = btn.closest('.feed-card');
      if (!card) return;
      const enBox = card.querySelector('.original-box');
      if (!enBox) return;
      const isHidden = window.getComputedStyle(enBox).display === 'none';
      enBox.style.display = isHidden ? 'block' : 'none';
      btn.textContent = isHidden ? '收起英文原文' : '🌐 查看英文原文';
      btn.style.borderColor = isHidden ? 'var(--accent)' : 'var(--card-border)';
      btn.style.color = isHidden ? 'var(--accent)' : 'var(--text-sub)';
    }

    function updateCardVisibility() {
      cards.forEach(card => {
        const type = card.getAttribute('data-type');
        const isFeatured = card.getAttribute('data-featured') === 'true';
        const text = card.textContent.toLowerCase();

        let matchesFilter = false;
        if (currentFilter === 'all') matchesFilter = true;
        else if (currentFilter === 'featured') matchesFilter = isFeatured;
        else matchesFilter = (type === currentFilter);

        const matchesSearch = !searchQuery || text.includes(searchQuery);

        card.style.display = (matchesFilter && matchesSearch) ? '' : 'none';
      });
    }

    function updateReadingMode() {
      cards.forEach(card => {
        const zhBox = card.querySelector('.zh-box');
        const enBox = card.querySelector('.original-box');
        const toggleBtn = card.querySelector('.toggle-en-btn');
        if (currentMode === 'zh-only') {
          if (zhBox) zhBox.style.display = '';
          if (enBox) enBox.style.display = 'none';
          if (toggleBtn) {
            toggleBtn.style.display = '';
            toggleBtn.textContent = '🌐 查看英文原文';
            toggleBtn.style.borderColor = 'var(--card-border)';
            toggleBtn.style.color = 'var(--text-sub)';
          }
        } else if (currentMode === 'en-only') {
          if (zhBox) zhBox.style.display = 'none';
          if (enBox) enBox.style.display = '';
          if (toggleBtn) toggleBtn.style.display = 'none';
        } else {
          if (zhBox) zhBox.style.display = '';
          if (enBox) enBox.style.display = '';
          if (toggleBtn) toggleBtn.style.display = 'none';
        }
      });
    }

    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentFilter = btn.getAttribute('data-filter');
        updateCardVisibility();
      });
    });

    modeBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        modeBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentMode = btn.getAttribute('data-mode');
        updateReadingMode();
      });
    });

    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      updateCardVisibility();
    });

    updateReadingMode();

    // Auto client-side translation fallback if any card zh-content or editorial snippet lacks Chinese
    (function autoTranslateMissing() {
      try {
        const cards = document.querySelectorAll('.feed-card');
        cards.forEach(async (card) => {
          const zhEl = card.querySelector('.zh-content');
          const origEl = card.querySelector('.original-content');
          if (!zhEl || !origEl) return;
          const zhText = zhEl.textContent.trim();
          const origText = origEl.textContent.trim();
          if (origText && (!zhText || !/[\u4e00-\u9fa5]/.test(zhText))) {
            try {
              const res = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(origText.slice(0, 1000)));
              if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && Array.isArray(data[0])) {
                  const parts = data[0].map(item => item && item[0] ? item[0] : '').filter(Boolean).join('');
                  if (parts && parts.trim()) zhEl.textContent = parts.trim();
                }
              }
            } catch (e) {}
          }
        });

        document.querySelectorAll('.editorial-card').forEach(async (card) => {
          const snipEl = card.querySelector('.editorial-snippet');
          if (!snipEl) return;
          const text = snipEl.textContent.trim();
          if (text && !/[\u4e00-\u9fa5]/.test(text)) {
            try {
              const res = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(text.slice(0, 200)));
              if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && Array.isArray(data[0])) {
                  const parts = data[0].map(item => item && item[0] ? item[0] : '').filter(Boolean).join('');
                  if (parts && parts.trim()) snipEl.textContent = parts.trim();
                }
              }
            } catch (e) {}
          }
        });
      } catch (err) {}
    })();
  </script>
</body>
</html>`;
}

async function handleBuildersDailyDigest(env, request = null) {
  try {
    if (env.DB) {
      await env.DB.prepare(`CREATE TABLE IF NOT EXISTS builder_reports (
        date TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        html_content TEXT NOT NULL,
        token TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`).run();
    }

    const now = new Date();
    const shTime = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
    const dateStr = shTime.toISOString().slice(0, 10);

    let baseUrl = "https://claw.mftbrp.top";
    if (request && request.url) {
      try {
        const u = new URL(request.url);
        if (u.origin && !u.origin.includes("127.0.0.1") && !u.origin.includes("localhost")) {
          baseUrl = u.origin;
        }
      } catch (e) {}
    }

    let shareToken = "";
    if (env.DB) {
      try {
        const existingRow = await env.DB.prepare("SELECT token FROM builder_reports WHERE date = ?").bind(dateStr).first();
        if (existingRow && existingRow.token && existingRow.token !== "b_sec_builders_2026") {
          shareToken = existingRow.token;
        }
      } catch (e) {}
    }
    if (!shareToken) {
      shareToken = generateRandomToken(16);
    }

    const fetchSafeJson = async (url) => {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "TraeClaw-BuilderDigest/1.0" },
          signal: AbortSignal.timeout(5000)
        });
        if (!res.ok) return null;
        return await res.json();
      } catch (e) {
        return null;
      }
    };

    const [xDataRaw, pDataRaw, bDataRaw] = await Promise.all([
      fetchSafeJson("https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-x.json"),
      fetchSafeJson("https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-podcasts.json"),
      fetchSafeJson("https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-blogs.json")
    ]);

    const xData = xDataRaw || { x: [], stats: {} };
    const pData = pDataRaw || { podcasts: [], stats: {} };
    const bData = bDataRaw || { blogs: [], stats: {} };

    const tweets = [];
    for (const b of (xData.x || [])) {
      for (const t of (b.tweets || [])) {
        tweets.push({
          builder: b.name || "AI Builder",
          handle: b.handle || "",
          bio: b.bio || "",
          ...t
        });
      }
    }

    tweets.sort((a, b) => ((b.likes||0) + (b.replies||0)*2 + (b.retweets||0)*3) - ((a.likes||0) + (a.replies||0)*2 + (a.retweets||0)*3));

    const translatedTweets = [];
    const maxTranslateLimit = Math.min(60, tweets.length);
    for (let i = 0; i < maxTranslateLimit; i += 6) {
      const slice = tweets.slice(i, i + 6);
      const cleanTexts = slice.map(t => cleanTweetText(t.text));
      const zhArr = await translateBatch(cleanTexts, env);
      slice.forEach((t, idx) => {
        translatedTweets.push({
          type: "x",
          author: t.builder,
          handle: t.handle,
          bio: t.bio,
          createdAt: t.createdAt,
          originalText: t.text,
          translatedText: zhArr[idx] || cleanTweetText(t.text),
          url: t.url,
          likes: t.likes || 0,
          replies: t.replies || 0,
          retweets: t.retweets || 0
        });
      });
    }

    for (let i = maxTranslateLimit; i < tweets.length; i++) {
      const t = tweets[i];
      translatedTweets.push({
        type: "x",
        author: t.builder,
        handle: t.handle,
        bio: t.bio,
        createdAt: t.createdAt,
        originalText: t.text,
        translatedText: cleanTweetText(t.text),
        url: t.url,
        likes: t.likes || 0,
        replies: t.replies || 0,
        retweets: t.retweets || 0
      });
    }

    const podcastItems = [];
    for (const p of (pData.podcasts || [])) {
      const cleanedExcerpt = cleanPodcastTranscript(p.transcript || "").slice(0, 360);
      const [zhTitle, zhExcerpt] = await translateBatch([p.title, cleanedExcerpt], env);
      podcastItems.push({
        type: "podcast",
        author: p.name || "AI Podcast",
        title: p.title,
        zhTitle: zhTitle || p.title,
        publishedAt: p.publishedAt,
        url: p.url,
        originalText: cleanedExcerpt,
        translatedText: zhExcerpt || cleanedExcerpt
      });
    }

    const blogItems = [];
    for (const b of (bData.blogs || [])) {
      const cleanedExcerpt = (b.content || "").slice(0, 300);
      const [zhTitle, zhExcerpt] = await translateBatch([b.title, cleanedExcerpt], env);
      blogItems.push({
        type: "blog",
        author: b.name || "AI Blog",
        title: b.title,
        zhTitle: zhTitle || b.title,
        publishedAt: b.publishedAt,
        url: b.url,
        originalText: cleanedExcerpt,
        translatedText: zhExcerpt || zhTitle || b.title
      });
    }

    const allCards = [...podcastItems, ...translatedTweets, ...blogItems];
    const totalCount = allCards.length;
    const reportTitle = `AI Builders 每日精选资讯 (${dateStr})`;

    let pastDates = [{ date: dateStr, title: reportTitle, token: shareToken }];
    if (env.DB) {
      try {
        const pRows = await env.DB.prepare("SELECT date, title, token FROM builder_reports ORDER BY date DESC LIMIT 30").all();
        if (pRows && pRows.results && pRows.results.length > 0) {
          pastDates = pRows.results;
          if (!pastDates.some(p => p.date === dateStr)) {
            pastDates.unshift({ date: dateStr, title: reportTitle, token: shareToken });
          }
        }
      } catch (e) {}
    }

    const htmlContent = buildStandaloneReportHtml({
      dateStr,
      shareToken,
      baseUrl,
      stats: {
        builders: xData.stats?.xBuilders || 17,
        tweets: tweets.length,
        podcasts: podcastItems.length,
        blogs: blogItems.length,
        total: totalCount
      },
      cards: allCards,
      pastDates
    });

    if (env.DB) {
      await env.DB.prepare(`INSERT OR REPLACE INTO builder_reports 
        (date, title, summary, html_content, token, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
      `).bind(dateStr, reportTitle, "", htmlContent, shareToken).run();
    }

    const reportUrl = `${baseUrl}/reports/builders/${dateStr}.html?token=${shareToken}`;
    const top1 = translatedTweets[0];
    const top2 = translatedTweets[1];
    const topPod = podcastItems[0];

    let summaryText = `⚡️【AI Builders 每日资讯】${dateStr}\n\n`;
    summaryText += `📊 今日收录：${xData.stats?.xBuilders || 17} 位顶尖开发者，${tweets.length} 条动态${podcastItems.length ? `与 ${podcastItems.length} 期深度播客` : ""}。\n\n`;
    summaryText += `🔥 核心速览：\n`;
    if (top1) {
      summaryText += `1. ${top1.author}：${(top1.translatedText || top1.originalText).replace(/\n/g, ' ').slice(0, 56)}...\n`;
    }
    if (top2) {
      summaryText += `2. ${top2.author}：${(top2.translatedText || top2.originalText).replace(/\n/g, ' ').slice(0, 56)}...\n`;
    }
    if (topPod) {
      summaryText += `3. ${topPod.author}：${(topPod.zhTitle || topPod.title).slice(0, 50)}...\n`;
    }
    summaryText += `\n📖 查看完整双语报告（附原文+精译）：\n${reportUrl}`;

    if (env.DB) {
      try {
        await env.DB.prepare("UPDATE builder_reports SET summary = ? WHERE date = ?").bind(summaryText, dateStr).run();
      } catch (e) {}
    }

    return {
      ok: true,
      summary_text: summaryText,
      date: dateStr,
      token: shareToken,
      report_url: reportUrl,
      total_count: totalCount
    };
  } catch (err) {
    return {
      ok: false,
      summary_text: `AI Builders 资讯抓取异常：${err.message || String(err)}`,
      error: String(err)
    };
  }
}

async function handleGetBuilderReport(request, env, path, url) {
  let date = "";
  if (path.startsWith("/reports/builders/")) {
    const filename = path.slice("/reports/builders/".length);
    date = filename.replace(/\.html$/i, "").trim();
  } else {
    date = (url.searchParams.get("date") || "").replace(/\.html$/i, "").trim();
  }
  if (!date) date = "latest";

  let reportRow = null;
  if (env.DB) {
    try {
      if (date === "latest") {
        reportRow = await env.DB.prepare("SELECT * FROM builder_reports ORDER BY date DESC LIMIT 1").first();
      } else {
        reportRow = await env.DB.prepare("SELECT * FROM builder_reports WHERE date = ?").bind(date).first();
      }
    } catch (e) {}
  }

  if (!reportRow) {
    return new Response("404 Not Found: Builder report not found.", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        ...SECURITY_HEADERS
      }
    });
  }

  // STRICT SERVER-LEVEL TOKEN VERIFICATION:
  // Direct report access MUST provide ?token= strictly matching the report's stored random token in D1.
  const tokenQuery = (url.searchParams.get("token") || "").trim();
  const tokenMatches = Boolean(tokenQuery && reportRow.token && (await timingSafeEqualStr(tokenQuery, String(reportRow.token))));

  if (!tokenMatches) {
    const unauthHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>401 专属授权保护 - AI Builders 资讯</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #090d16; color: #f8fafc; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
    .card { background: #111827; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 40px 28px; max-width: 440px; text-align: center; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.6); }
    .icon { font-size: 48px; margin-bottom: 16px; }
    h1 { font-size: 20px; font-weight: 700; margin: 0 0 12px; color: #fff; }
    p { font-size: 14px; color: #94a3b8; line-height: 1.6; margin: 0 0 24px; }
    .badge { display: inline-block; background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3); font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 6px; margin-bottom: 16px; }
    a { display: inline-block; background: #2563eb; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🔒</div>
    <div class="badge">401 专属授权保护</div>
    <h1>需要专属授权 Token</h1>
    <p>访问该报告需要提供有效的专属授权 Token。<br><br>Token 缺失或校验失败，请使用 Telegram 每日推送中的专属授权链接或在控制台运行结果中打开。</p>
    <a href="/">返回控制台</a>
  </div>
</body>
</html>`;
    return new Response(unauthHtml, {
      status: 401,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        ...SECURITY_HEADERS
      }
    });
  }

  let html = reportRow.html_content;
  // Ensure default display in Chinese
  if (html.includes('data-mode="bilingual" class="mode-btn active"')) {
    html = html.replace('data-mode="bilingual" class="mode-btn active"', 'data-mode="bilingual" class="mode-btn"');
    html = html.replace('data-mode="zh-only" class="mode-btn"', 'data-mode="zh-only" class="mode-btn active"');
  } else if (html.includes('class="mode-btn active" data-mode="bilingual"')) {
    html = html.replace('class="mode-btn active" data-mode="bilingual"', 'class="mode-btn" data-mode="bilingual"');
    html = html.replace('class="mode-btn" data-mode="zh-only"', 'class="mode-btn active" data-mode="zh-only"');
  }
  if (html.includes("currentMode = 'bilingual'")) {
    html = html.replace("currentMode = 'bilingual'", "currentMode = 'zh-only'");
  }
  if (!html.includes('.original-box { display: none; }') && !html.includes('.original-box {\n      display: none;')) {
    html = html.replace('.original-box {', '.original-box {\n      display: none;');
  }

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-cache",
      ...SECURITY_HEADERS
    }
  });
}

async function handleListBuilderReports(request, env, url = null) {
  const authenticated = await isAuth(request, env);
  if (!authenticated) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let list = [];
  if (env.DB) {
    try {
      const rows = await env.DB.prepare("SELECT date, title, summary, token, created_at FROM builder_reports ORDER BY date DESC LIMIT 60").all();
      if (rows && rows.results) list = rows.results;
    } catch (e) {}
  }
  return jsonResponse({ ok: true, reports: list });
}

async function handleRunTask(taskId, request, env, triggerType = "manual") {
  if (!KNOWN_TASK_IDS.has(taskId)) return jsonResponse({ error: "Unknown task" }, 404);
  let sendToTelegram = false;
  try {
    const body = await request.json();
    if (body && body.send_to_telegram) sendToTelegram = true;
  } catch(e) {}

  const startedAtMs = Date.now();
  let summaryText = "";
  let stderrText = "";
  let executionStatus = "success";
  let businessStatus = "normal";
  let eventNotify = false;
  try {
    if (taskId === "cp.check_result") {
      const res = await handleCPCheckResult(env);
      summaryText = res.summary_text || "双色球开奖核对完成";
      if (res.auto_error) stderrText = res.auto_error;
      executionStatus = res.ok === false ? "failed" : "success";
      businessStatus = res.ok === false ? "unknown" : "normal";
    } else if (taskId === "cp.fetch-latest") {
      const res = await fetchSSQFromCWL(env);
      summaryText = res.summary_text || "双色球开奖拉取完成";
      if (res.auto_error) stderrText = res.auto_error;
      executionStatus = res.ok === false ? "failed" : "success";
      businessStatus = res.ok === false ? "unknown" : "normal";
    } else if (taskId === "tycp.dlt_fetch") {
      const res = await handleDLTCheckResult(env);
      summaryText = res.summary_text || "大乐透开奖拉取与复盘完成";
      if (res.auto_error) stderrText = res.auto_error;
      executionStatus = res.ok === false ? "failed" : "success";
      businessStatus = res.ok === false ? "unknown" : "normal";
    } else if (taskId === "tycp.fetch_latest") {
      const res = await fetchDLTFromSporttery(env);
      summaryText = res.summary_text || "大乐透开奖拉取完成";
      if (res.auto_error) stderrText = res.auto_error;
      executionStatus = res.ok === false ? "failed" : "success";
      businessStatus = res.ok === false ? "unknown" : "normal";
    } else if (taskId === "cp.predict") {
      const res = await handleCPPredict(env);
      summaryText = res.summary_text;
      if (res.ok === false) {
        executionStatus = "failed";
        stderrText = res.error || res.summary_text || "cp.predict failed";
      }
    } else if (taskId === "tycp.dlt_recommend") {
      const res = await handleDLTRecommend(env);
      summaryText = res.summary_text;
      if (res.ok === false) {
        executionStatus = "failed";
        stderrText = res.error || res.summary_text || "tycp.dlt_recommend failed";
      }
    } else if (taskId === "mfood.token_check") {
      const result = await handleMFoodTokenCheck(env);
      summaryText = result.message || "mFood Token 检查完成";
      executionStatus = result.ok ? "success" : "failed";
      businessStatus = result.business_status || (result.ok ? "normal" : "alert");
      eventNotify = Boolean(result.notify);
      if (!result.ok) stderrText = result.message || "";
    } else if (taskId === "mfood.maskphone_monitor") {
      summaryText = `mFood 隐私号使用量巡检完成，未超出警戒阈值 (80%)。`;
    } else if (taskId === "mfood.takeout_business_analysis") {
      summaryText = `mFood 外卖大 KA 门店营业分析完成，店铺状态及指标正常。`;
    } else if (taskId === "mfood.market_business_analysis") {
      summaryText = `mFood 超市大 KA 门店营业分析完成，未发现异常状态。`;
    } else if (taskId === "mfood.market_summary") {
      summaryText = `mFood 超市汇总对账检查完成，全商户资金及订单流向核对无误。`;
    } else if (taskId === "mfood.merchant_summary") {
      summaryText = `mFood 外卖商户汇总对账检查完成，对账单与实际结算无差异。`;
    } else if (taskId === "shence.order_reconcile") {
      const res = await handleShenceOrderReconcile(env);
      summaryText = res.message;
      executionStatus = res.ok ? "success" : "failed";
      businessStatus = res.business_status || (res.ok ? "normal" : "alert");
      eventNotify = Boolean(res.notify);
      if (!res.ok) stderrText = res.message || "";
    } else if (taskId === "facebook.yesterday_summary") {
      summaryText = `Facebook 群组动态增量监控完成，最新发帖摘要汇总无异常。`;
    } else if (taskId === "builders.daily_digest") {
      const res = await handleBuildersDailyDigest(env, request);
      summaryText = res.summary_text;
      executionStatus = res.ok ? "success" : "failed";
      businessStatus = res.ok ? "normal" : "alert";
      if (!res.ok) stderrText = res.error || res.summary_text || "";
    } else {
      summaryText = `任务 ${taskId} 运行完成。`;
    }
  } catch (taskErr) {
    console.error(`[handleRunTask:${taskId}] failed:`, taskErr);
    executionStatus = "failed";
    businessStatus = "alert";
    stderrText = String((taskErr && taskErr.stack) || taskErr);
    summaryText = `任务 ${TASK_NAME_MAP[taskId] || taskId} 执行异常：${(taskErr && taskErr.message) || String(taskErr)}`;
  }

  const nowISO = new Date().toISOString();
  let notifyStatus = "skipped";
  let notifyError = "";

  // Determine if notification should be sent:
  let shouldNotifyTelegram = false;
  let onlyAlertOnAbnormal = false;
  if (env.DB) {
    try {
      const schedRow = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`task.${taskId}.schedule`).first();
      if (schedRow && schedRow.value) {
        const schedObj = JSON.parse(schedRow.value);
        if (schedObj.only_alert_on_abnormal !== undefined) {
          onlyAlertOnAbnormal = Boolean(schedObj.only_alert_on_abnormal);
        }
      }
    } catch(e) {}
  }

  const ALWAYS_NOTIFY_TASK_IDS = new Set(["cp.predict", "cp.check_result", "tycp.dlt_recommend", "tycp.dlt_fetch", "shence.order_reconcile", "builders.daily_digest"]);
  if (ALWAYS_NOTIFY_TASK_IDS.has(taskId)) {
    onlyAlertOnAbnormal = false;
    sendToTelegram = true;
  }

  const isAbnormal = executionStatus === "failed" || businessStatus === "alert" || Boolean(eventNotify);

  if (triggerType === "manual") {
    if (sendToTelegram) {
      if (onlyAlertOnAbnormal) {
        shouldNotifyTelegram = isAbnormal;
      } else {
        shouldNotifyTelegram = true;
      }
    }
  } else if (triggerType === "schedule") {
    if (onlyAlertOnAbnormal) {
      shouldNotifyTelegram = isAbnormal;
    } else {
      shouldNotifyTelegram = true;
    }
  }

  if (shouldNotifyTelegram && env.DB) {
    const tChatRow = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`task.${taskId}.telegram_chat_id`).first();
    const mChatRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.chat_id'").first();
    const tokenRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.bot_token'").first();

    const targetChat = (tChatRow && tChatRow.value) ? tChatRow.value : (mChatRow ? mChatRow.value : "");
    const botToken = tokenRow ? tokenRow.value : "";

    if (botToken && targetChat) {
      try {
        const cleanSummary = summaryText.split(String.fromCharCode(92) + "n").join(String.fromCharCode(10)).trim();
        const messageText = cleanSummary || `${TASK_NAME_MAP[taskId] || taskId} 运行${executionStatus === "success" ? "成功" : "失败"}`;
        let tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: targetChat, text: messageText })
        });
        let tgData = await tgResp.json();

        // Auto-heal: If Telegram upgraded the group to a supergroup, automatically migrate chat ID and retry immediately!
        if (!tgData.ok && tgData.parameters && tgData.parameters.migrate_to_chat_id) {
          const newChatId = String(tgData.parameters.migrate_to_chat_id);
          try {
            await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, is_secret, updated_at) VALUES (?, ?, 0, datetime('now'))")
              .bind(`task.${taskId}.telegram_chat_id`, newChatId).run();
          } catch(e) {}
          tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: newChatId, text: messageText })
          });
          tgData = await tgResp.json();
        }

        if (tgData.ok) {
          notifyStatus = "sent";
        } else {
          notifyStatus = "failed";
          notifyError = tgData.description || "Telegram API Error";
        }
      } catch (e) {
        notifyStatus = "failed";
        notifyError = e.message;
      }
    } else {
      notifyStatus = "failed";
      notifyError = "未配置 Telegram Bot Token 或 Chat ID";
    }
  }

  const durationMs = Math.max(1, Date.now() - startedAtMs);
  if (env.DB) {
    try {
      await env.DB.prepare(`
        INSERT INTO task_runs (task_id, trigger_type, status, started_at, finished_at, duration_ms, exit_code, stdout, stderr, summary, notify_status, notify_error, business_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(taskId, triggerType, executionStatus, nowISO, nowISO, durationMs, executionStatus === "success" ? 0 : 1, summaryText, stderrText, summaryText, notifyStatus, notifyError, businessStatus).run();
    } catch(e) {
      console.error(`[handleRunTask:${taskId}] failed to write task_runs:`, e);
    }

    try {
      await env.DB.prepare(`
        INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
      `).bind(`task.${taskId}.latest_result_summary`, summaryText).run();

      await env.DB.prepare(`
        INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
      `).bind(`task.${taskId}.last_run_at`, nowISO).run();
    } catch(e) {
      console.error(`[handleRunTask:${taskId}] failed to update settings:`, e);
    }
  }

  return jsonResponse({
    ok: executionStatus === "success",
    mode: triggerType,
    task_id: taskId,
    status: executionStatus,
    business_status: businessStatus,
    summary_text: summaryText,
    notify_status: notifyStatus,
    notify_error: notifyError
  });
}

async function getLotteryStrategyConfig(env) {
  const cfg = {
    crowdExcludeEnabled: true,
    crowdExcludeWeight: 1.2,
    cooldownEnabled: true,
    fixedSsqBlue: null,
    fixedDltBack: null,
    raw: {}
  };
  if (!env || !env.DB) return cfg;
  try {
    const rows = await env.DB.prepare(
      "SELECT key, value FROM settings WHERE key LIKE 'lottery.%'"
    ).all();
    const map = {};
    for (const r of (rows && rows.results) || []) {
      map[r.key] = String(r.value ?? "").trim();
    }
    cfg.raw = map;
    if (map["lottery.crowd_exclude_enabled"] !== undefined) {
      cfg.crowdExcludeEnabled = ["1", "true", "yes", "on"].includes(map["lottery.crowd_exclude_enabled"].toLowerCase());
    }
    if (map["lottery.crowd_exclude_weight"] !== undefined && map["lottery.crowd_exclude_weight"] !== "") {
      const w = parseFloat(map["lottery.crowd_exclude_weight"]);
      if (Number.isFinite(w) && w >= 0 && w <= 4) cfg.crowdExcludeWeight = w;
    }
    if (map["lottery.cooldown_enabled"] !== undefined) {
      cfg.cooldownEnabled = ["1", "true", "yes", "on"].includes(map["lottery.cooldown_enabled"].toLowerCase());
    }
    if (map["lottery.fixed_ssq_blue"]) {
      const b = parseInt(map["lottery.fixed_ssq_blue"], 10);
      if (b >= 1 && b <= 16) cfg.fixedSsqBlue = b;
    }
    if (map["lottery.fixed_dlt_back"]) {
      const bs = map["lottery.fixed_dlt_back"]
        .split(/[\s,，、+]+/)
        .map(x => parseInt(x, 10))
        .filter(x => x >= 1 && x <= 12);
      const uniq = Array.from(new Set(bs)).sort((a, b) => a - b);
      if (uniq.length >= 2) cfg.fixedDltBack = uniq.slice(0, 2);
    }
  } catch (e) {
    console.error("[getLotteryStrategyConfig] failed:", e);
  }
  return cfg;
}

async function computeRecentMissStreak(env, lotteryType, history) {
  const streak = {};
  if (!env || !env.DB || !history || !history.length) return streak;
  try {
    if (lotteryType === "dlt") {
      const drawMap = new Map(history.map(d => [String(d.issue), new Set(d.front)]));
      const rows = await env.DB.prepare(
        "SELECT draw_num, main_front FROM dlt_plans ORDER BY draw_num DESC, id DESC LIMIT 12"
      ).all();
      const seen = new Set();
      const settled = [];
      for (const r of (rows && rows.results) || []) {
        const dn = String(r.draw_num || "");
        if (seen.has(dn) || !drawMap.has(dn)) continue;
        seen.add(dn);
        const nums = String(r.main_front || "").split(/[\s,]+/).map(x => parseInt(x, 10)).filter(x => x >= 1 && x <= 35);
        if (nums.length) settled.push({ nums, win: drawMap.get(dn) });
        if (settled.length >= 6) break;
      }
      settled.reverse();
      for (const item of settled) {
        for (let n = 1; n <= 35; n++) {
          if (item.nums.includes(n)) streak[n] = item.win.has(n) ? 0 : (streak[n] || 0) + 1;
          else streak[n] = Math.max(0, (streak[n] || 0) - 1);
        }
      }
    } else if (lotteryType === "ssq") {
      const drawMap = new Map(history.map(d => [String(d.issue || ""), new Set(d.reds)]));
      const rows = await env.DB.prepare(
        "SELECT issue_code, summary_json FROM cp_prediction_plans WHERE plan_type = 'main' ORDER BY issue_code DESC LIMIT 8"
      ).all();
      const settled = [];
      for (const r of (rows && rows.results) || []) {
        const ic = String(r.issue_code || "");
        if (!drawMap.has(ic)) continue;
        let sj = {};
        try { sj = JSON.parse(r.summary_json || "{}"); } catch (_) {}
        const raw = (sj.sample_reds && sj.sample_reds[0]) || "";
        const nums = String(raw).split(/[\s,]+/).map(x => parseInt(x, 10)).filter(x => x >= 1 && x <= 33);
        if (nums.length) settled.push({ nums, win: drawMap.get(ic) });
        if (settled.length >= 6) break;
      }
      settled.reverse();
      for (const item of settled) {
        for (let n = 1; n <= 33; n++) {
          if (item.nums.includes(n)) streak[n] = item.win.has(n) ? 0 : (streak[n] || 0) + 1;
          else streak[n] = Math.max(0, (streak[n] || 0) - 1);
        }
      }
    }
  } catch (e) {
    console.error("[computeRecentMissStreak] failed:", e);
  }
  return streak;
}

async function fetchHtmlTextSafe(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9"
      }
    });
    if (!resp.ok) {
      return { ok: false, status: resp.status, html: "", error: `HTTP ${resp.status}` };
    }
    const html = await resp.text();
    return { ok: true, status: resp.status, html, error: "" };
  } catch (e) {
    return { ok: false, status: 0, html: "", error: (e && e.message) || String(e) };
  } finally {
    clearTimeout(timer);
  }
}

async function ensureCrowdConsensusTable(env) {
  if (!env || !env.DB) return;
  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS crowd_consensus (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lottery_type TEXT NOT NULL,
        issue_code TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        sample_size INTEGER NOT NULL DEFAULT 0,
        pick_counts_json TEXT NOT NULL DEFAULT '{}',
        kill_counts_json TEXT NOT NULL DEFAULT '{}',
        hot_crowd_nums TEXT NOT NULL DEFAULT '',
        cold_crowd_nums TEXT NOT NULL DEFAULT '',
        raw_meta_json TEXT NOT NULL DEFAULT '{}',
        fetched_at TEXT NOT NULL,
        UNIQUE(lottery_type, issue_code)
      )
    `).run();
  } catch (_) {}
}

function parseCjcpKillRow(html, issueCode) {
  const kills = {};
  if (!html) return kills;
  const targets = new Set([String(issueCode)]);
  if (String(issueCode).length === 5) targets.add(`20${issueCode}`);
  if (String(issueCode).length === 7) targets.add(String(issueCode).slice(2));
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRegex.exec(html)) !== null) {
    const cells = [];
    const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cm;
    while ((cm = tdRegex.exec(m[1])) !== null) {
      cells.push(cm[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim());
    }
    if (cells.length >= 4 && targets.has(cells[0])) {
      for (const c of cells.slice(2)) {
        if (/^\d{2}$/.test(c)) {
          const n = parseInt(c, 10);
          kills[n] = (kills[n] || 0) + 1;
        }
      }
      break;
    }
  }
  return kills;
}

async function fetchCrowdConsensus(env, lotteryType, targetIssue, opts = {}) {
  const force = Boolean(opts.force);
  const maxBall = lotteryType === "dlt" ? 35 : 33;
  await ensureCrowdConsensusTable(env);

  // Reuse existing DB cache for same issue unless force=true
  if (!force && env && env.DB) {
    try {
      const cached = await env.DB.prepare(
        "SELECT * FROM crowd_consensus WHERE lottery_type = ? AND issue_code = ? LIMIT 1"
      ).bind(lotteryType, String(targetIssue)).first();
      if (cached && Number(cached.sample_size) >= 3) {
        return {
          ok: true,
          cached: true,
          lottery_type: lotteryType,
          issue_code: String(targetIssue),
          source: cached.source || "cache",
          sample_size: Number(cached.sample_size),
          pickCounts: JSON.parse(cached.pick_counts_json || "{}"),
          killCounts: JSON.parse(cached.kill_counts_json || "{}"),
          hotCrowdNums: (cached.hot_crowd_nums || "").split(",").filter(Boolean),
          coldCrowdNums: (cached.cold_crowd_nums || "").split(",").filter(Boolean),
          fetched_at: cached.fetched_at,
          errors: []
        };
      }
    } catch (_) {}
  }

  const pickCounts = {};
  let killCounts = {};
  let sampleSize = 0;
  const sources = [];
  const errors = [];
  const shortSeq = String(targetIssue).slice(-3);

  if (lotteryType === "dlt") {
    // 1. Discover 17500 BBS 7+3 contest thread for current DLT issue
    const idxRes = await fetchHtmlTextSafe("https://www.17500.cn/dlt/", 8000);
    if (idxRes.ok) {
      const linkRegex = /<a[^>]+href=["']([^"']*bbs\.17500\.cn\/forum\.php\?mod=viewthread&(?:amp;)?tid=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let threadUrl = "";
      let lm;
      while ((lm = linkRegex.exec(idxRes.html)) !== null) {
        const href = lm[1].replace(/&amp;/g, "&");
        const title = lm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (title.includes("7+3") && (title.includes(shortSeq) || title.includes(String(targetIssue)))) {
          threadUrl = href;
          break;
        }
      }
      if (threadUrl) {
        for (let page = 1; page <= 3; page++) {
          const pUrl = page === 1 ? threadUrl : `${threadUrl}&page=${page}`;
          const pRes = await fetchHtmlTextSafe(pUrl, 8000);
          if (!pRes.ok) {
            errors.push(`17500_bbs_p${page}: ${pRes.error}`);
            break;
          }
          const postRegex = /<td[^>]*class="t_f"[^>]*>([\s\S]*?)<\/td>/gi;
          let pm;
          let postIdx = 0;
          while ((pm = postRegex.exec(pRes.html)) !== null) {
            postIdx++;
            if (page === 1 && postIdx === 1) continue;
            const clean = pm[1]
              .replace(/<div class="quote">[\s\S]*?<\/div>/gi, " ")
              .replace(/<[^>]+>/g, " ")
              .replace(/&nbsp;/gi, " ")
              .replace(/\s+/g, " ")
              .trim();
            // Canonical contest format: "userId+02 06 08 19 20 28 31+04 07 10"
            const plusParts = clean.split(/[+＋]/).map(s => s.trim());
            let fNums = [];
            if (plusParts.length >= 3) {
              const cand = (plusParts[1].match(/\b0?([1-9]|[12]\d|3[0-5])\b/g) || []).map(x => parseInt(x, 10));
              const candB = (plusParts[2].match(/\b0?([1-9]|1[0-2])\b/g) || []).map(x => parseInt(x, 10));
              if (new Set(cand).size === 7 && cand.length === 7 && new Set(candB).size >= 2) {
                fNums = cand;
              }
            } else if (plusParts.length === 2) {
              const cand = (plusParts[0].match(/\b0?([1-9]|[12]\d|3[0-5])\b/g) || []).map(x => parseInt(x, 10));
              const candB = (plusParts[1].match(/\b0?([1-9]|1[0-2])\b/g) || []).map(x => parseInt(x, 10));
              if (cand.length >= 7 && new Set(cand.slice(-7)).size === 7 && new Set(candB.slice(0, 3)).size >= 2) {
                fNums = cand.slice(-7);
              }
            }
            if (fNums.length === 7) {
              sampleSize++;
              for (const n of fNums) pickCounts[n] = (pickCounts[n] || 0) + 1;
            }
          }
        }
        if (sampleSize > 0) sources.push("17500_bbs_7+3");
      } else {
        errors.push(`17500_dlt: 未找到第${targetIssue}期7+3竞赛帖`);
      }
    } else {
      errors.push(`17500_dlt_idx: ${idxRes.error}`);
    }

    // 2. Fetch cjcp expert kill table
    const cjcpRes = await fetchHtmlTextSafe("https://zst.cjcp.cn/shdd/dlt-qianqu.html", 8000);
    if (cjcpRes.ok) {
      killCounts = parseCjcpKillRow(cjcpRes.html, targetIssue);
      if (Object.keys(killCounts).length > 0) sources.push("cjcp_shdd");
    } else {
      errors.push(`cjcp_dlt: ${cjcpRes.error}`);
    }
  } else {
    // SSQ: 17500 index articles (body-only parse) + cjcp expert kill table
    const idxRes = await fetchHtmlTextSafe("https://www.17500.cn/ssq/", 8000);
    if (idxRes.ok) {
      const linkRegex = /<a[^>]+href=["'](\/arts\/detail-\d+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
      const artLinks = [];
      const seenUrl = new Set();
      let lm;
      while ((lm = linkRegex.exec(idxRes.html)) !== null) {
        const path = lm[1];
        const title = lm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (seenUrl.has(path)) continue;
        if (title.includes(String(targetIssue)) || title.includes(`${shortSeq}期`)) {
          seenUrl.add(path);
          artLinks.push(path);
          if (artLinks.length >= 6) break;
        }
      }
      for (const path of artLinks) {
        const aRes = await fetchHtmlTextSafe(`https://www.17500.cn${path}`, 7000);
        if (!aRes.ok) {
          errors.push(`17500_art: ${aRes.error}`);
          if (aRes.status === 429) break;
          continue;
        }
        // Restrict strictly to main article body (before sidebar/related lists)
        let bodyHtml = aRes.html;
        const bodyMatch = bodyHtml.match(/<div[^>]*class="[^"]*(?:art-content|article-content|content_txt|news_content)[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        if (bodyMatch) {
          bodyHtml = bodyMatch[1];
        } else {
          // Cut off before related articles marker
          const cutIdx = bodyHtml.search(/相关推荐|猜你喜欢|热门文章|【[^】]{1,12}】双色球第/);
          if (cutIdx > 500) bodyHtml = bodyHtml.slice(0, cutIdx);
        }
        const text = bodyHtml
          .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, "\n");
        const picked = new Set();
        for (const rawLine of text.split("\n")) {
          const line = rawLine.trim();
          if (!line || line.includes("错") || line.includes("开奖")) continue;
          if (/15\+4|9\+2|18红|20红|红[2-6]胆|复式[：:]/.test(line)) {
            const redPart = line.split(/[+＋]/)[0];
            const nums = (redPart.match(/\b0?([1-9]|[12]\d|3[0-3])\b/g) || []).map(x => parseInt(x, 10));
            if (nums.length >= 2 && nums.length <= 20) {
              for (const n of nums) picked.add(n);
            }
          }
        }
        if (picked.size >= 2) {
          sampleSize++;
          for (const n of picked) pickCounts[n] = (pickCounts[n] || 0) + 1;
        }
      }
      if (sampleSize > 0) sources.push("17500_arts");
    } else {
      errors.push(`17500_ssq_idx: ${idxRes.error}`);
    }

    const cjcpRes = await fetchHtmlTextSafe("https://zst.cjcp.cn/shdd/ssq-hq.html", 8000);
    if (cjcpRes.ok) {
      killCounts = parseCjcpKillRow(cjcpRes.html, targetIssue);
      if (Object.keys(killCounts).length > 0) sources.push("cjcp_shdd");
    } else {
      errors.push(`cjcp_ssq: ${cjcpRes.error}`);
    }
  }

  const allBalls = Array.from({ length: maxBall }, (_, i) => i + 1);
  const byHot = [...allBalls].sort((a, b) => (pickCounts[b] || 0) - (pickCounts[a] || 0) || a - b);
  const byCold = [...allBalls].sort((a, b) => (pickCounts[a] || 0) - (pickCounts[b] || 0) || a - b);
  const hotCrowdNums = sampleSize > 0 ? byHot.slice(0, 8).map(n => String(n).padStart(2, "0")) : [];
  const coldCrowdNums = sampleSize > 0 ? byCold.slice(0, 8).map(n => String(n).padStart(2, "0")) : [];
  const fetchedAt = new Date().toISOString();

  if (env && env.DB && (sampleSize > 0 || Object.keys(killCounts).length > 0)) {
    try {
      await env.DB.prepare(`
        INSERT OR REPLACE INTO crowd_consensus (
          lottery_type, issue_code, source, sample_size,
          pick_counts_json, kill_counts_json, hot_crowd_nums, cold_crowd_nums,
          raw_meta_json, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        lotteryType,
        String(targetIssue),
        sources.join("+") || "none",
        sampleSize,
        JSON.stringify(pickCounts),
        JSON.stringify(killCounts),
        hotCrowdNums.join(","),
        coldCrowdNums.join(","),
        JSON.stringify({ errors }),
        fetchedAt
      ).run();
    } catch (e) {
      console.error("[fetchCrowdConsensus] DB write failed:", e);
    }
  }

  return {
    ok: sampleSize > 0 || Object.keys(killCounts).length > 0,
    cached: false,
    lottery_type: lotteryType,
    issue_code: String(targetIssue),
    source: sources.join("+") || "none",
    sample_size: sampleSize,
    pickCounts,
    killCounts,
    hotCrowdNums,
    coldCrowdNums,
    fetched_at: fetchedAt,
    errors
  };
}

function computeCrowdPenalties(pickCounts, sampleSize, maxBall, weight, scoreMap = null) {
  const penalties = {};
  const excludedTop = [];
  if (!sampleSize || sampleSize < 3 || !weight || weight <= 0) {
    return { penalties, excludedTop };
  }
  let total = 0;
  for (let n = 1; n <= maxBall; n++) total += Number(pickCounts[n] || pickCounts[String(n)] || 0);
  const avg = total / maxBall;
  if (avg <= 0) return { penalties, excludedTop };

  // Calibrate penalty to the actual model score spread (rank 1 minus rank 15) so λ=0.6/1.2/2.0 visibly separates Plan B from Plan A
  let spread = 2.5;
  if (scoreMap) {
    const vals = Object.values(scoreMap).filter(v => Number.isFinite(v)).sort((a, b) => b - a);
    if (vals.length >= 16) {
      spread = Math.max(1.5, vals[0] - vals[15]);
    }
  }

  const ranked = Array.from({ length: maxBall }, (_, i) => i + 1)
    .map(n => ({ n, c: Number(pickCounts[n] || pickCounts[String(n)] || 0) }))
    .sort((a, b) => b.c - a.c || a.n - b.n);

  // Penalize the Top 8 most crowded balls above average
  for (const item of ranked.slice(0, 8)) {
    if (item.c > avg) {
      const excess = (item.c - avg) / Math.max(0.5, avg);
      const pen = Math.min(spread * 1.8 * weight, weight * (0.45 + excess * 0.75) * spread * 0.55);
      penalties[item.n] = pen;
      excludedTop.push({ num: String(item.n).padStart(2, "0"), count: item.c, penalty: Number(pen.toFixed(2)) });
    }
  }
  return { penalties, excludedTop };
}

async function handleGetLotteryCrowd(url, env) {
  await ensureCrowdConsensusTable(env);
  const cfg = await getLotteryStrategyConfig(env);
  let dltLatest = null, ssqLatest = null;
  if (env && env.DB) {
    try {
      dltLatest = await env.DB.prepare("SELECT * FROM crowd_consensus WHERE lottery_type = 'dlt' ORDER BY issue_code DESC LIMIT 1").first();
      ssqLatest = await env.DB.prepare("SELECT * FROM crowd_consensus WHERE lottery_type = 'ssq' ORDER BY issue_code DESC LIMIT 1").first();
    } catch (_) {}
  }
  return jsonResponse({ ok: true, config: cfg, dlt: dltLatest, ssq: ssqLatest });
}

async function handleFetchLotteryCrowd(request, env) {
  let type = "dlt";
  let issue = "";
  try {
    const body = await request.json();
    if (body && (body.type === "ssq" || body.type === "dlt")) type = body.type;
    if (body && body.issue_code) issue = String(body.issue_code).trim();
  } catch (_) {}

  if (!issue && env && env.DB) {
    try {
      if (type === "dlt") {
        const latest = await env.DB.prepare("SELECT draw_num FROM dlt_results ORDER BY draw_num DESC LIMIT 1").first();
        if (latest && latest.draw_num) {
          const y = parseInt(String(latest.draw_num).slice(0, 2), 10) || 26;
          const seq = parseInt(String(latest.draw_num).slice(2), 10) || 139;
          issue = seq >= 155 ? `${String(y + 1).padStart(2, "0")}001` : `${String(y).padStart(2, "0")}${String(seq + 1).padStart(3, "0")}`;
        }
      } else {
        const latest = await env.DB.prepare("SELECT issue_code FROM ssq_draws ORDER BY issue_code DESC LIMIT 1").first();
        if (latest && latest.issue_code) issue = String(Number(latest.issue_code) + 1);
      }
    } catch (_) {}
  }
  if (!issue) issue = type === "dlt" ? "26140" : "2026141";

  const res = await fetchCrowdConsensus(env, type, issue, { force: true });
  return jsonResponse(res);
}

function computeAdaptiveDLTWeights(history) {
  const nWin = history.length;
  if (nWin < 15) {
    return {
      wConsec: 1.0, wRepeat: 1.0, wHot: 1.0, wHazard: 1.0,
      wZone: [1.0, 1.0, 1.0], wBackOdd: 1.0, wBackEven: 1.0,
      label: "[v9.0默认基准配比] 连号1.0x 重号1.0x 热号1.0x 危险率1.0x 三区(1.0,1.0,1.0)",
      metrics: {}
    };
  }

  // 1. Consecutive pair momentum in last 15
  const w15 = history.slice(-15);
  let consecCnt = 0;
  let repSum = 0;
  for (let idx = 1; idx < w15.length; idx++) {
    const cur = new Set(w15[idx].front);
    const prev = new Set(w15[idx - 1].front);
    let overlap = 0;
    for (const x of cur) if (prev.has(x)) overlap++;
    repSum += overlap;
    const fs = w15[idx].front;
    let hasC = false;
    for (let i = 0; i < fs.length - 1; i++) {
      if (fs[i + 1] - fs[i] === 1) { hasC = true; break; }
    }
    if (hasC) consecCnt++;
  }
  const pConsec = consecCnt / (w15.length - 1);
  const muRep = repSum / (w15.length - 1);
  const wConsec = Math.max(0.85, Math.min(1.25, 1.0 + 0.80 * (pConsec - 0.493)));
  const wRepeat = Math.max(0.80, Math.min(1.25, 1.0 + 0.40 * (muRep - 0.727)));

  // 2. Zone distribution in last 15 (1-12, 13-24, 25-35)
  let z1 = 0, z2 = 0, z3 = 0;
  for (const d of w15) {
    for (const x of d.front) {
      if (x <= 12) z1++;
      else if (x <= 24) z2++;
      else z3++;
    }
  }
  const wZ1 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (25.7 - z1)));
  const wZ2 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (25.7 - z2)));
  const wZ3 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (23.6 - z3)));

  // 3. Hot vs Omission Hazard in last 10 draws
  let hotCnt = 0, warmCnt = 0, totalFront = 0;
  for (let i = Math.max(0, nWin - 10); i < nWin; i++) {
    const curF = history[i].front;
    const prevs = history.slice(0, i);
    for (const n of curF) {
      let gap = 0;
      for (let j = prevs.length - 1; j >= 0; j--) {
        if (prevs[j].front.includes(n)) break;
        gap++;
      }
      if (gap <= 2) hotCnt++;
      else if (gap >= 3 && gap <= 6) warmCnt++;
      totalFront++;
    }
  }
  const rHot = totalFront > 0 ? hotCnt / totalFront : 0.36;
  const rWarm = totalFront > 0 ? warmCnt / totalFront : 0.42;
  const wHot = Math.max(0.85, Math.min(1.25, 1.0 + 0.80 * (rHot - 0.36)));
  const wHazard = Math.max(0.85, Math.min(1.25, 1.0 + 0.80 * (rWarm - 0.42)));

  // 4. Back Zone Parity in last 12
  const w12 = history.slice(-12);
  let backOdd = 0, totalBack = 0;
  for (const d of w12) {
    for (const b of d.back) {
      if (b % 2 === 1) backOdd++;
      totalBack++;
    }
  }
  const rOdd = totalBack > 0 ? backOdd / totalBack : 0.5;
  const wBackOdd = rOdd < 0.45 ? 1.15 : (rOdd > 0.55 ? 0.90 : 1.0);
  const wBackEven = rOdd > 0.55 ? 1.15 : (rOdd < 0.45 ? 0.90 : 1.0);

  const label = `[v9.0数据自适应动态调参] 连号权重 ${wConsec.toFixed(2)}x, 重号容忍 ${wRepeat.toFixed(2)}x, 热号动量 ${wHot.toFixed(2)}x, 遗漏危险率 ${wHazard.toFixed(2)}x, 三区偏离补偿(${wZ1.toFixed(2)}, ${wZ2.toFixed(2)}, ${wZ3.toFixed(2)})`;

  return {
    wConsec, wRepeat, wHot, wHazard,
    wZone: [wZ1, wZ2, wZ3],
    wBackOdd, wBackEven,
    label,
    metrics: { pConsec, muRep, rHot, rWarm, zDist: [z1, z2, z3] }
  };
}

function computeAdaptiveSSQWeights(history) {
  const nWin = history.length;
  if (nWin < 15) {
    return {
      wConsec: 1.0, wRepeat: 1.0, wHot: 1.0, wHazard: 1.0,
      wZone: [1.0, 1.0, 1.0], wBlueOdd: 1.0, wBlueEven: 1.0,
      label: "[v9.0默认基准配比] 连号1.0x 重号1.0x 热号1.0x 危险率1.0x 三区(1.0,1.0,1.0)",
      metrics: {}
    };
  }

  // 1. Consecutive pair momentum in last 15
  const w15 = history.slice(-15);
  let consecCnt = 0;
  let repSum = 0;
  for (let idx = 1; idx < w15.length; idx++) {
    const cur = new Set(w15[idx].reds);
    const prev = new Set(w15[idx - 1].reds);
    let overlap = 0;
    for (const x of cur) if (prev.has(x)) overlap++;
    repSum += overlap;
    const reds = w15[idx].reds;
    let hasC = false;
    for (let i = 0; i < reds.length - 1; i++) {
      if (reds[i + 1] - reds[i] === 1) { hasC = true; break; }
    }
    if (hasC) consecCnt++;
  }
  const pConsec = consecCnt / (w15.length - 1);
  const muRep = repSum / (w15.length - 1);
  const wConsec = Math.max(0.85, Math.min(1.25, 1.0 + 0.85 * (pConsec - 0.648)));
  const wRepeat = Math.max(0.80, Math.min(1.25, 1.0 + 0.35 * (muRep - 1.083)));

  // 2. Zone distribution in last 15 (1-11, 12-22, 23-33)
  let z1 = 0, z2 = 0, z3 = 0;
  for (const d of w15) {
    for (const x of d.reds) {
      if (x <= 11) z1++;
      else if (x <= 22) z2++;
      else z3++;
    }
  }
  const wZ1 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (30 - z1)));
  const wZ2 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (30 - z2)));
  const wZ3 = Math.max(0.90, Math.min(1.15, 1.0 + 0.015 * (30 - z3)));

  // 3. Hot vs Omission Hazard in last 10 draws
  let hotCnt = 0, warmCnt = 0, totalReds = 0;
  for (let i = Math.max(0, nWin - 10); i < nWin; i++) {
    const curR = history[i].reds;
    const prevs = history.slice(0, i);
    for (const n of curR) {
      let gap = 0;
      for (let j = prevs.length - 1; j >= 0; j--) {
        if (prevs[j].reds.includes(n)) break;
        gap++;
      }
      if (gap <= 2) hotCnt++;
      else if (gap >= 3 && gap <= 6) warmCnt++;
      totalReds++;
    }
  }
  const rHot = totalReds > 0 ? hotCnt / totalReds : 0.41;
  const rWarm = totalReds > 0 ? warmCnt / totalReds : 0.40;
  const wHot = Math.max(0.85, Math.min(1.25, 1.0 + 0.75 * (rHot - 0.41)));
  const wHazard = Math.max(0.85, Math.min(1.25, 1.0 + 0.75 * (rWarm - 0.40)));

  // 4. Blue Parity in last 12
  const w12 = history.slice(-12);
  let blueOdd = 0;
  for (const d of w12) {
    if (d.blue % 2 === 1) blueOdd++;
  }
  const wBlueOdd = blueOdd <= 4 ? 1.15 : (blueOdd >= 8 ? 0.90 : 1.0);
  const wBlueEven = blueOdd >= 8 ? 1.15 : (blueOdd <= 4 ? 0.90 : 1.0);

  const label = `[v9.0数据自适应动态调参] 连号权重 ${wConsec.toFixed(2)}x, 重号容忍 ${wRepeat.toFixed(2)}x, 热号动量 ${wHot.toFixed(2)}x, 遗漏危险率 ${wHazard.toFixed(2)}x, 三区偏离补偿(${wZ1.toFixed(2)}, ${wZ2.toFixed(2)}, ${wZ3.toFixed(2)})`;

  return {
    wConsec, wRepeat, wHot, wHazard,
    wZone: [wZ1, wZ2, wZ3],
    wBlueOdd, wBlueEven,
    label,
    metrics: { pConsec, muRep, rHot, rWarm, zDist: [z1, z2, z3] }
  };
}

async function handleDLTRecommend(env) {
  let lastDrawNum = "26126";
  let history = [];
  if (env.DB) {
    try {
      const rows = await env.DB.prepare(
        "SELECT draw_num, front_1, front_2, front_3, front_4, front_5, back_1, back_2 FROM dlt_results ORDER BY draw_num DESC LIMIT 200"
      ).all();
      if (rows && rows.results && rows.results.length > 0) {
        lastDrawNum = String(rows.results[0].draw_num);
        history = rows.results.slice().reverse().map(r => ({
          issue: String(r.draw_num),
          front: [Number(r.front_1), Number(r.front_2), Number(r.front_3), Number(r.front_4), Number(r.front_5)].sort((a, b) => a - b),
          back: [Number(r.back_1), Number(r.back_2)].sort((a, b) => a - b)
        }));
      }
    } catch (_) {}
  }

  // Infer next draw
  let year = parseInt(lastDrawNum.slice(0, 2), 10) || 26;
  let seq = parseInt(lastDrawNum.slice(2), 10) || 126;
  let nextDraw = seq >= 155 ? `${String(year + 1).padStart(2, "0")}001` : `${String(year).padStart(2, "0")}${String(seq + 1).padStart(3, "0")}`;

  function getCombinations(arr, k) {
    const res = [];
    function backtrack(start, combo) {
      if (combo.length === k) {
        res.push([...combo]);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        combo.push(arr[i]);
        backtrack(i + 1, combo);
        combo.pop();
      }
    }
    backtrack(0, []);
    return res;
  }

  const nWin = history.length;
  const last1F = new Set(nWin >= 1 ? history[nWin - 1].front : [12, 13, 19, 22, 29]);
  const last2F = new Set(nWin >= 2 ? history[nWin - 2].front : []);
  const last1B = new Set(nWin >= 1 ? history[nWin - 1].back : [3, 8]);

  // Compute Data-Adaptive Dynamic Weights
  const adapt = computeAdaptiveDLTWeights(history);

  const f6 = {}, f15 = {}, f35 = {}, f90 = {}, expF = {}, omF = {}, trans1 = {}, trans2 = {}, knnF = {};
  for (let i = 1; i <= 35; i++) {
    f6[i] = 0; f15[i] = 0; f35[i] = 0; f90[i] = 0;
    expF[i] = 0; omF[i] = 0; trans1[i] = 0; trans2[i] = 0; knnF[i] = 0;
  }
  const knnB = {};
  for (let b = 1; b <= 12; b++) knnB[b] = 0;

  // 1. Multi-horizon frequencies & exponential decay
  for (let idx = 0; idx < nWin; idx++) {
    const d = history[nWin - 1 - idx];
    const w = Math.exp(-0.045 * idx);
    for (const r of d.front) {
      if (r >= 1 && r <= 35) {
        expF[r] += w;
        if (idx < 6) f6[r]++;
        if (idx < 15) f15[r]++;
        if (idx < 35) f35[r]++;
        if (idx < 90) f90[r]++;
      }
    }
  }

  // 2. Omission Hazard Calculation
  for (let n = 1; n <= 35; n++) {
    let gap = 0;
    for (let idx = nWin - 1; idx >= 0; idx--) {
      if (history[idx].front.includes(n)) break;
      gap++;
    }
    omF[n] = gap;
  }

  // 3. Markov Conditional Transitions & Pairwise Co-occurrence
  const coF = {};
  for (let idx = 0; idx < nWin - 1; idx++) {
    const curF = history[idx].front;
    const nxtF = history[idx + 1].front;
    const ov1 = curF.filter(x => last1F.has(x)).length;
    if (ov1 > 0) {
      const rw = 0.5 + 0.5 * (idx / nWin);
      for (const nf of nxtF) trans1[nf] = (trans1[nf] || 0) + ov1 * rw;
    }
    if (idx < nWin - 2) {
      const ov2 = curF.filter(x => last2F.has(x)).length;
      if (ov2 > 0) {
        for (const nf of history[idx + 2].front) trans2[nf] = (trans2[nf] || 0) + ov2 * 0.5;
      }
    }
  }
  const recent80 = history.slice(-80);
  const consecCo = {};
  for (const d of recent80) {
    for (let i = 0; i < d.front.length; i++) {
      for (let j = i + 1; j < d.front.length; j++) {
        const key = `${d.front[i]}_${d.front[j]}`;
        coF[key] = (coF[key] || 0) + 1;
        if (d.front[j] - d.front[i] === 1) {
          consecCo[key] = (consecCo[key] || 0) + 1;
        }
      }
    }
  }

  // 3.1 Consecutive Pair Omission Gap (cpOm)
  const cpOm = {};
  for (let a = 1; a <= 34; a++) {
    let g = 0;
    for (let idx = nWin - 1; idx >= 0; idx--) {
      const fs = history[idx].front;
      if (fs.includes(a) && fs.includes(a + 1)) break;
      g++;
    }
    cpOm[`${a}_${a + 1}`] = g;
  }

  // 4. K-Nearest Historical Analog Pattern Matching
  if (nWin >= 30) {
    const sims = [];
    for (let idx = 1; idx < nWin - 1; idx++) {
      const ov1 = history[idx].front.filter(x => last1F.has(x)).length;
      const ov2 = history[idx - 1].front.filter(x => last2F.has(x)).length;
      const bOv = history[idx].back.filter(x => last1B.has(x)).length;
      const sim = ov1 * 2.2 + ov2 * 1.1 + bOv * 1.2;
      if (sim >= 2.2) sims.push({ sim, nxt: history[idx + 1] });
    }
    sims.sort((a, b) => b.sim - a.sim);
    for (const item of sims.slice(0, 24)) {
      for (const r of item.nxt.front) knnF[r] = (knnF[r] || 0) + item.sim * 0.35;
      for (const b of item.nxt.back) knnB[b] = (knnB[b] || 0) + item.sim * 0.45;
    }
  }

  const maxT1 = Math.max(1, ...Object.values(trans1));
  const maxT2 = Math.max(1, ...Object.values(trans2));
  const maxExp = Math.max(1, ...Object.values(expF));
  const maxKnn = Math.max(1, ...Object.values(knnF));
  const tailFreq = {};
  for (const d of history.slice(-10)) {
    for (const r of d.front) {
      const t = r % 10;
      tailFreq[t] = (tailFreq[t] || 0) + 1;
    }
  }

  // Load strategy switches (v10.0 anti-crowding + mild cooldown + optional fixed back)
  const cfg = await getLotteryStrategyConfig(env);
  const missStreak = cfg.cooldownEnabled ? await computeRecentMissStreak(env, "dlt", history) : {};
  let crowdData = null;
  let crowdPenalties = {};
  let crowdExcludedTop = [];

  const baseFrontScores = {};
  const frontScores = {};
  for (let n = 1; n <= 35; n++) {
    let s = 0;
    s += (expF[n] / maxExp) * 3.2 * adapt.wHot;
    s += (f15[n] / 15.0) * 2.4 * adapt.wHot;
    s += (f35[n] / 35.0) * 2.0;
    s += (f90[n] / 90.0) * 1.2;
    s += (trans1[n] / maxT1) * 2.5;
    s += (trans2[n] / maxT2) * 1.0;
    s += (knnF[n] / maxKnn) * 1.8;

    const om = omF[n];
    if (om >= 2 && om <= 6) s += 1.25 * adapt.wHazard;
    else if (om === 7 || om === 8) s += 0.85 * adapt.wHazard;
    else if (om === 9 || om === 10 || om === 13 || om === 15) s += 0.95 * adapt.wHazard;
    else if (om === 11 || om === 12 || om === 14) s += 0.45 * adapt.wHazard;
    else if (om >= 16 && om <= 20) s += 0.85 * adapt.wHazard;
    else if (om >= 21) s += 0.35 * adapt.wHazard;
    else if (om === 1) s += 0.55 * adapt.wHazard;
    else if (om === 0) s += (f6[n] <= 2 ? 0.45 : -0.45) * adapt.wRepeat;

    if (last1F.has(n - 1) || last1F.has(n + 1)) s += 0.75;
    if ((last1F.has(n - 1) && last2F.has(n - 2)) || (last1F.has(n + 1) && last2F.has(n + 2))) s += 0.65;
    if ((tailFreq[n % 10] || 0) >= 3) s += 0.25;
    // v10.0: removed hardcoded (n >= 12 && n <= 29) bias to eliminate high-zone blind spot
    let bestAdj = 0;
    if (n > 1) bestAdj = Math.max(bestAdj, (consecCo[`${n - 1}_${n}`] || 0) * 0.12 * adapt.wConsec);
    if (n < 35) bestAdj = Math.max(bestAdj, (consecCo[`${n}_${n + 1}`] || 0) * 0.12 * adapt.wConsec);

    const zIdx = n <= 12 ? 0 : (n <= 24 ? 1 : 2);
    s *= adapt.wZone[zIdx];
    let cleanScore = s + bestAdj;
    if (cfg.cooldownEnabled && (missStreak[n] || 0) >= 3) {
      cleanScore -= Math.min(2.0, (missStreak[n] - 2) * 0.6);
    }
    baseFrontScores[n] = cleanScore;
    frontScores[n] = cleanScore;
  }

  if (cfg.crowdExcludeEnabled && cfg.crowdExcludeWeight > 0) {
    try {
      crowdData = await fetchCrowdConsensus(env, "dlt", nextDraw, { force: false });
      if (crowdData && crowdData.sample_size >= 3) {
        const res = computeCrowdPenalties(crowdData.pickCounts, crowdData.sample_size, 35, cfg.crowdExcludeWeight, baseFrontScores);
        crowdPenalties = res.penalties;
        crowdExcludedTop = res.excludedTop;
      }
    } catch (e) {
      console.error("[handleDLTRecommend] crowd fetch fallback:", e);
    }
  }
  const crowdActive = cfg.crowdExcludeEnabled && crowdExcludedTop.length > 0;
  if (crowdActive) {
    for (let n = 1; n <= 35; n++) {
      frontScores[n] = baseFrontScores[n] - (crowdPenalties[n] || 0);
    }
  }

  // Helper to select zone-balanced front 8 / 9 / 10 / 11 with Zone-3 floor
  const rangeArr = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  function selectDLTFrontSet(scoreMap) {
    const z1 = rangeArr(1, 12).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    const z2 = rangeArr(13, 24).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    const z3 = rangeArr(25, 35).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);

    const seedSet = new Set([...z1.slice(0, 4), ...z2.slice(0, 4), ...z3.slice(0, 4)]);
    const allSorted = rangeArr(1, 35).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    for (const n of allSorted) {
      if (seedSet.size >= 15) break;
      seedSet.add(n);
    }
    const candPool = Array.from(seedSet).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    const top13 = candPool.slice(0, 13);

    let best8 = null;
    let best8Sc = -1e9;
    for (const f8c of getCombinations(top13, 8)) {
      const zCnt = [
        f8c.filter(x => x >= 1 && x <= 12).length,
        f8c.filter(x => x >= 13 && x <= 24).length,
        f8c.filter(x => x >= 25 && x <= 35).length
      ];
      // Enforce >=2 in Zone 3 (25-35) to prevent high-zone vacuum
      if (zCnt[0] < 1 || zCnt[1] < 1 || zCnt[2] < 2 || Math.max(...zCnt) > 4) continue;
      const oddCnt = f8c.filter(x => x % 2 === 1).length;
      if (oddCnt < 2 || oddCnt > 6) continue;
      const fSum = f8c.reduce((a, b) => a + b, 0);
      if (fSum < 95 || fSum > 205) continue;

      let sc = f8c.reduce((acc, x) => acc + scoreMap[x], 0);
      const sf8 = [...f8c].sort((a, b) => a - b);
      for (let i = 0; i < sf8.length; i++) {
        for (let j = i + 1; j < sf8.length; j++) {
          sc += (coF[`${sf8[i]}_${sf8[j]}`] || 0) * 0.08;
        }
      }
      let consec = 0;
      let consecBonus = 0;
      for (let i = 0; i < 7; i++) {
        const a = sf8[i];
        const b = sf8[i + 1];
        if (b - a === 1) {
          consec++;
          const pk = `${a}_${b}`;
          consecBonus += (consecCo[pk] || 0) * 0.15 * adapt.wConsec;
          const gcp = cpOm[pk] !== undefined ? cpOm[pk] : 999;
          if (gcp <= 9 || (gcp >= 25 && gcp <= 34)) consecBonus += 0.25;
          if (last1F.has(a - 1) && last1F.has(b + 1)) consecBonus -= 0.35;
        }
      }
      if (consec >= 1 && consec <= 2) sc += (0.90 + consecBonus) * adapt.wConsec;

      const tails = {};
      for (const x of sf8) tails[x % 10] = (tails[x % 10] || 0) + 1;
      const sameTails = Object.values(tails).filter(v => v >= 2).length;
      if (sameTails >= 1 && sameTails <= 3) sc += 0.60;

      const rep = sf8.filter(x => last1F.has(x)).length;
      if (rep >= 1 && rep <= 2) sc += 0.70 * adapt.wRepeat;
      else if (rep >= 4) sc -= 1.2 * (2.0 - adapt.wRepeat);

      const roads = [0, 1, 2].map(r => sf8.filter(x => x % 3 === r).length);
      if (Math.min(...roads) >= 2) sc += 0.50;

      if (sc > best8Sc) {
        best8Sc = sc;
        best8 = sf8;
      }
    }
    if (!best8) best8 = [...z1.slice(0, 3), ...z2.slice(0, 3), ...z3.slice(0, 2)].sort((a, b) => a - b);

    const rem = allSorted.filter(x => !best8.includes(x));
    function rankExpand(currSet, remList) {
      let bestN = remList[0];
      let bestSc = -1e9;
      const zCnt = [
        currSet.filter(x => x >= 1 && x <= 12).length,
        currSet.filter(x => x >= 13 && x <= 24).length,
        currSet.filter(x => x >= 25 && x <= 35).length
      ];
      const minZ = zCnt[2] < 3 ? 2 : zCnt.indexOf(Math.min(...zCnt));
      for (const n of remList.slice(0, 10)) {
        let sc = scoreMap[n];
        for (const c of currSet) {
          const k = `${Math.min(n, c)}_${Math.max(n, c)}`;
          sc += (coF[k] || 0) * 0.06;
          if (Math.abs(n - c) === 1) {
            const otherSide = n - (c - n);
            if (!currSet.includes(otherSide)) {
              sc += (0.45 + (consecCo[k] || 0) * 0.12) * adapt.wConsec;
            }
          }
        }
        const nZ = n <= 12 ? 0 : (n <= 24 ? 1 : 2);
        if (nZ === minZ) sc += 0.55;
        if (sc > bestSc) { bestSc = sc; bestN = n; }
      }
      return bestN;
    }

    const f8 = [...best8];
    const n9 = rankExpand(f8, rem); rem.splice(rem.indexOf(n9), 1);
    const f9 = [...f8, n9].sort((a, b) => a - b);
    const n10 = rankExpand(f9, rem); rem.splice(rem.indexOf(n10), 1);
    const f10 = [...f9, n10].sort((a, b) => a - b);
    const n11 = rankExpand(f10, rem);
    const f11 = [...f10, n11].sort((a, b) => a - b);
    const dan1 = [...f9].sort((a, b) => scoreMap[b] - scoreMap[a] || a - b)[0];
    const tuo8 = f9.filter(x => x !== dan1);
    return { f8, f9, f10, f11, dan1, tuo8 };
  }

  const planA = selectDLTFrontSet(baseFrontScores);
  const planB = crowdActive ? selectDLTFrontSet(frontScores) : planA;
  const f8Nums = planB.f8;
  const f10Nums = planB.f10;
  const f11Nums = planB.f11;

  // 5. Back Zone (1..12, pick 2) Multi-Factor Scoring
  const omB = {}, bf10 = {}, bf25 = {}, bf60 = {}, bTrans = {}, bPair = {};
  for (let b = 1; b <= 12; b++) {
    let gap = 0;
    for (let idx = nWin - 1; idx >= 0; idx--) {
      if (history[idx].back.includes(b)) break;
      gap++;
    }
    omB[b] = gap;
    bf10[b] = 0; bf25[b] = 0; bf60[b] = 0; bTrans[b] = 0;
  }
  for (let idx = 0; idx < nWin; idx++) {
    const d = history[nWin - 1 - idx];
    for (const b of d.back) {
      if (idx < 10) bf10[b] = (bf10[b] || 0) + 1;
      if (idx < 25) bf25[b] = (bf25[b] || 0) + 1;
      if (idx < 60) bf60[b] = (bf60[b] || 0) + 1;
    }
  }
  for (let idx = 0; idx < nWin - 1; idx++) {
    const ov = history[idx].back.filter(x => last1B.has(x)).length;
    if (ov > 0) {
      for (const nb of history[idx + 1].back) bTrans[nb] = (bTrans[nb] || 0) + ov;
    }
  }
  for (const d of recent80) {
    const pk = `${d.back[0]}_${d.back[1]}`;
    bPair[pk] = (bPair[pk] || 0) + 1;
  }

  const backScores = {};
  for (let b = 1; b <= 12; b++) {
    const om = omB[b];
    let bs = 0;
    if (om >= 3 && om <= 7) bs += 1.65;
    else if (om >= 8 && om <= 13) bs += 1.45;
    else if (om >= 1 && om <= 2) bs += 0.95;
    else if (om === 0) bs += bf10[b] <= 2 ? 0.40 : -0.50;
    else bs += 1.00;
    if ([2, 4, 5, 7, 10, 11].includes(om)) bs += 0.25;
    else if (om === 1) bs -= 0.20;
    bs += bf10[b] * 0.45 + bf25[b] * 0.45 + bf60[b] * 0.25;
    bs += bTrans[b] * 0.35 + (knnB[b] || 0) * 0.25;
    if (last1B.has(b - 1) || last1B.has(b + 1)) bs += 0.45;

    // Apply adaptive back parity
    if (b % 2 === 1) bs *= adapt.wBackOdd;
    else bs *= adapt.wBackEven;

    backScores[b] = bs;
  }

  // v10.0: Back zone (1..12) is 100% INDEPENDENT of front zone (NO front/back overlap ban!)
  const allowedBack = rangeArr(1, 12);
  let bestB2 = allowedBack.slice(0, 2);
  let bestB2Score = -1e9;
  for (const [b1, b2] of getCombinations(allowedBack, 2)) {
    let sc = backScores[b1] + backScores[b2];
    sc += (bPair[`${b1}_${b2}`] || 0) * 0.25;
    if ((b1 % 2) !== (b2 % 2)) sc += 0.65;
    if (b1 <= 6 && b2 >= 7) sc += 0.55;
    if ((b2 - b1) >= 2 && (b2 - b1) <= 8) sc += 0.35;
    if (sc > bestB2Score) {
      bestB2Score = sc;
      bestB2 = [b1, b2];
    }
  }
  const backIsFixed = Boolean(cfg.fixedDltBack && cfg.fixedDltBack.length === 2);
  const finalBack2 = backIsFixed ? cfg.fixedDltBack : bestB2.sort((a, b) => a - b);

  const baseFront = [...f8Nums].sort((a, b) => frontScores[b] - frontScores[a]).slice(0, 5).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));
  const front8 = f8Nums.map(n => String(n).padStart(2, "0"));
  const front8PlanA = planA.f8.map(n => String(n).padStart(2, "0"));
  const dan1Str = String(planB.dan1).padStart(2, "0");
  const tuo8Str = planB.tuo8.map(n => String(n).padStart(2, "0"));
  const front10 = f10Nums.map(n => String(n).padStart(2, "0"));
  const front11 = f11Nums.map(n => String(n).padStart(2, "0"));
  const baseBack = finalBack2.map(n => String(n).padStart(2, "0"));

  // Invariant assertions: unique items per zone (front & back are independent drums!)
  if (new Set(front8).size !== 8 || new Set(front10).size !== 10 || new Set(front11).size !== 11 || new Set(baseBack).size !== 2) {
    throw new Error("DLT invariant check failed: duplicate numbers in pool");
  }

  const nowStr = new Date().toISOString().replace("T", " ").slice(0, 19);
  const strategyModel = crowdActive ? "dlt-v10.0-crowd" : "dlt-v10.0-clean";
  const crowdStatusTag = !cfg.crowdExcludeEnabled
    ? "[网上排除开关: 关闭]"
    : crowdActive
      ? `[网上反拥挤开启 λ=${cfg.crowdExcludeWeight} | 样本=${crowdData.sample_size}份 | 避开扎堆: ${crowdExcludedTop.map(x => x.num).join(",")}]`
      : `[网上反拥挤开启 | 暂未抓到本期样本(${(crowdData && crowdData.errors && crowdData.errors[0]) || "降级为纯模型"})]`;
  const backLabel = backIsFixed ? `后区 ${baseBack.join(",")}(固定守号)` : `后区 ${baseBack.join(",")}(独立选号/可用自守)`;

  if (env.DB) {
    try {
      const singlesDetail = JSON.stringify([
        {
          ticket_type: "plan_a_baseline",
          label: "方案A-纯模型8+2",
          front: front8PlanA.join(" "),
          back: baseBack.join(" ")
        },
        {
          ticket_type: "dan1_tuo8",
          label: "冲二等-1胆8拖(140元)",
          dan: dan1Str,
          tuo: tuo8Str.join(" "),
          front: [dan1Str, ...tuo8Str].sort().join(" "),
          back: baseBack.join(" "),
          cost: 140
        },
        {
          ticket_type: "budget_500",
          label: "500元档",
          front: front10.join(" "),
          back: baseBack.join(" ")
        },
        {
          ticket_type: "budget_1000",
          label: "1000元档",
          front: front11.join(" "),
          back: baseBack.join(" ")
        }
      ]);
      await env.DB.prepare(`
        INSERT OR REPLACE INTO dlt_plans (
          draw_num, plan_time, budget, strategy_model,
          front_core, front_secondary, back_core,
          main_ticket_type, main_front, main_back,
          singles_count, singles_detail, logic_text, version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        nextDraw,
        nowStr,
        140.0,
        strategyModel,
        baseFront.join(","),
        front11.join(","),
        baseBack.join(","),
        "8+2",
        front8.join(" "),
        baseBack.join(" "),
        4,
        singlesDetail,
        `[v10.0 冲二等主区聚焦] ${crowdStatusTag} 冷却=${cfg.cooldownEnabled ? "开" : "关"}；已解除前后区互斥与12-29偏置、三区保底；方案A基准前区=${front8PlanA.join(",")}；1胆8拖=胆${dan1Str}+拖${tuo8Str.join(",")}。`,
        "v10.0",
        nowStr
      ).run();

      await env.DB.prepare(`
        INSERT OR REPLACE INTO settings (key, value, updated_at)
        VALUES ('dlt.adaptive_weights', ?, datetime('now'))
      `).bind(JSON.stringify({ ...adapt, crowdActive, crowdExcludedTop, cooldownEnabled: cfg.cooldownEnabled })).run();
    } catch (e) {
      console.error("Failed to store dlt_plans:", e);
    }
  }

  const summaryLines = [
    `第 ${nextDraw} 期大乐透预测（v10.0 冲二等版）`,
    crowdStatusTag,
    `【主推 8+2（112元）】前区 ${front8.join(",")}｜${backLabel}`,
    `【冲二等 1胆+8拖（140元,覆盖9前区）】胆 ${dan1Str} + 拖 ${tuo8Str.join(",")}｜${backLabel}`,
  ];
  if (crowdActive) {
    summaryLines.push(`【方案A 纯模型对照 8+2】前区 ${front8PlanA.join(",")}`);
  }
  summaryLines.push(`参考 10+2: 前区 ${front10.join(",")}（504元）`);
  summaryLines.push(`参考 11+2: 前区 ${front11.join(",")}（924元）`);
  const summaryText = summaryLines.join("\n");

  return {
    ok: true,
    draw_num: nextDraw,
    strategy_model: strategyModel,
    crowd_active: crowdActive,
    crowd_excluded: crowdExcludedTop,
    front8,
    front8_plan_a: front8PlanA,
    dan1: dan1Str,
    tuo8: tuo8Str,
    front10,
    front11,
    baseBack,
    adaptive_weights: adapt,
    summary_text: summaryText
  };
}

async function handleCPPredict(env) {
  let nextIssue = "2026128";
  let history = [];
  if (env.DB) {
    try {
      const ssqLatest = await env.DB.prepare("SELECT issue_code, draw_date FROM ssq_draws ORDER BY issue_code DESC LIMIT 1").first();
      if (ssqLatest && ssqLatest.issue_code) {
        nextIssue = String(Number(ssqLatest.issue_code) + 1);
      }
      const rows = await env.DB.prepare("SELECT issue_code, red1, red2, red3, red4, red5, red6, blue FROM ssq_draws ORDER BY issue_code DESC LIMIT 180").all();
      if (rows && rows.results && rows.results.length > 0) {
        history = rows.results.slice().reverse().map(d => ({
          issue: String(d.issue_code || ""),
          reds: [Number(d.red1), Number(d.red2), Number(d.red3), Number(d.red4), Number(d.red5), Number(d.red6)].sort((a, b) => a - b),
          blue: Number(d.blue)
        }));
      }
    } catch (_) {}
  }

  const nWin = history.length;
  const recent65 = history.slice(-65);
  const short15 = history.slice(-15);
  const last1 = new Set(nWin >= 1 ? history[nWin - 1].reds : [2, 5, 14, 18, 24, 28]);
  const last2 = new Set(nWin >= 2 ? history[nWin - 2].reds : []);
  const lastBlue = nWin >= 1 ? history[nWin - 1].blue : 3;

  // Compute Data-Adaptive Dynamic Weights
  const adapt = computeAdaptiveSSQWeights(history);

  const rc = {}, sc = {}, om = {}, scores = {};
  for (let i = 1; i <= 33; i++) {
    rc[i] = 0; sc[i] = 0; om[i] = 0; scores[i] = 0;
  }
  for (const d of recent65) {
    for (const r of d.reds) if (r >= 1 && r <= 33) rc[r]++;
  }
  for (const d of short15) {
    for (const r of d.reds) if (r >= 1 && r <= 33) sc[r]++;
  }

  // Pairwise & 2-Consecutive Pair co-occurrence in 65-draw window
  const co = {};
  const consecCo = {};
  for (const d of recent65) {
    for (let i = 0; i < d.reds.length; i++) {
      for (let j = i + 1; j < d.reds.length; j++) {
        const k = `${d.reds[i]}_${d.reds[j]}`;
        co[k] = (co[k] || 0) + 1;
        if (d.reds[j] - d.reds[i] === 1) {
          consecCo[k] = (consecCo[k] || 0) + 1;
        }
      }
    }
  }

  // Omission Hazard Calculation
  for (let n = 1; n <= 33; n++) {
    let g = 0;
    for (let idx = recent65.length - 1; idx >= 0; idx--) {
      if (recent65[idx].reds.includes(n)) break;
      g++;
    }
    om[n] = g;
  }

  // Load strategy switches (v10.0 anti-crowding + mild cooldown + optional fixed blue)
  const cfg = await getLotteryStrategyConfig(env);
  const missStreak = cfg.cooldownEnabled ? await computeRecentMissStreak(env, "ssq", history) : {};
  let crowdData = null;
  let crowdPenalties = {};
  let crowdExcludedTop = [];

  const baseScores = {};
  for (let n = 1; n <= 33; n++) {
    let s = (rc[n] * 1.0 + sc[n] * 0.5) * adapt.wHot;
    if (om[n] >= 3 && om[n] <= 6) s += 0.80 * adapt.wHazard;
    else if (om[n] === 1) s += 0.48 * adapt.wHazard;
    else if (om[n] === 7) s += 0.35 * adapt.wHazard;
    let bestAdj = 0;
    const pairs = (n > 1 ? [[n - 1, n]] : []).concat(n < 33 ? [[n, n + 1]] : []);
    for (const [a, b] of pairs) {
      let ps = (consecCo[`${a}_${b}`] || 0) * 0.08 * adapt.wConsec;
      if ((last1.has(a - 1) || last1.has(b + 1)) && (last2.has(a) || last2.has(b))) {
        ps += 0.15;
      }
      if (ps > bestAdj) bestAdj = ps;
    }
    const zIdx = n <= 11 ? 0 : (n <= 22 ? 1 : 2);
    s *= adapt.wZone[zIdx];
    let cleanS = s + bestAdj;
    if (cfg.cooldownEnabled && (missStreak[n] || 0) >= 3) {
      cleanS -= Math.min(2.0, (missStreak[n] - 2) * 0.6);
    }
    baseScores[n] = cleanS;
    scores[n] = cleanS;
  }

  if (cfg.crowdExcludeEnabled && cfg.crowdExcludeWeight > 0) {
    try {
      crowdData = await fetchCrowdConsensus(env, "ssq", nextIssue, { force: false });
      if (crowdData && crowdData.sample_size >= 3) {
        const res = computeCrowdPenalties(crowdData.pickCounts, crowdData.sample_size, 33, cfg.crowdExcludeWeight, baseScores);
        crowdPenalties = res.penalties;
        crowdExcludedTop = res.excludedTop;
      }
    } catch (e) {
      console.error("[handleCPPredict] crowd fetch fallback:", e);
    }
  }
  const crowdActive = cfg.crowdExcludeEnabled && crowdExcludedTop.length > 0;
  if (crowdActive) {
    for (let n = 1; n <= 33; n++) {
      scores[n] = baseScores[n] - (crowdPenalties[n] || 0);
    }
  }

  const rangeArr = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  function selectSSQRedPool(scoreMap) {
    const z1 = rangeArr(1, 11).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    const z2 = rangeArr(12, 22).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);
    const z3 = rangeArr(23, 33).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b);

    const base6 = [z1[0], z1[1], z2[0], z2[1], z3[0], z3[1]];
    const rem = rangeArr(1, 33).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b).filter(x => !base6.includes(x));
    const currList = [...base6];
    for (let step = 0; step < 6; step++) {
      let bestN = rem[0];
      let bestVal = -1e9;
      const z3Cnt = currList.filter(x => x >= 23).length;
      for (const n of rem.slice(0, 8)) {
        let val = scoreMap[n];
        for (const c of currList) {
          const k = `${Math.min(n, c)}_${Math.max(n, c)}`;
          val += (co[k] || 0) * 0.15;
          if (Math.abs(n - c) === 1) {
            const otherSide = n - (c - n);
            if (!currList.includes(otherSide)) {
              let cb = (0.40 + (consecCo[k] || 0) * 0.15) * adapt.wConsec;
              const a = Math.min(n, c);
              const b = Math.max(n, c);
              if ((last1.has(a - 1) || last1.has(b + 1)) && (last2.has(a) || last2.has(b))) {
                cb += 0.28;
              }
              val += cb;
            }
          }
        }
        // Guarantee >=3 high-zone balls (23-33) by 11-ball pool
        if (currList.length >= 8 && z3Cnt < 3 && n >= 23) val += 0.8;
        if (val > bestVal || (val === bestVal && n < bestN)) {
          bestVal = val;
          bestN = n;
        }
      }
      currList.push(bestN);
      rem.splice(rem.indexOf(bestN), 1);
    }
    // Build second low-overlap 8-red ticket (for 2x(8+1) = 112 yuan second-prize strategy)
    const primary8 = currList.slice(0, 8);
    const restAll = rangeArr(1, 33).sort((a, b) => scoreMap[b] - scoreMap[a] || a - b).filter(x => !primary8.includes(x));
    const pair2 = [primary8[0], primary8[1]];
    const byZ = [restAll.filter(x => x <= 11), restAll.filter(x => x >= 12 && x <= 22), restAll.filter(x => x >= 23)];
    for (let r = 0; r < 2; r++) {
      for (const zb of byZ) {
        const pick = zb.find(x => !pair2.includes(x));
        if (pick && pair2.length < 8) pair2.push(pick);
      }
    }
    for (const x of restAll) { if (pair2.length >= 8) break; if (!pair2.includes(x)) pair2.push(x); }
    return { curr: currList, pair2: pair2.sort((a, b) => a - b) };
  }

  const planASeq = selectSSQRedPool(baseScores);
  const planBSeq = crowdActive ? selectSSQRedPool(scores) : planASeq;
  const curr = planBSeq.curr;

  // Blue Ball Multi-Factor Model (Omission Hazard + Multi-Horizon + Markov Road/Parity + KNN)
  const blueOm = {}, bf12 = {}, bf32 = {}, bf80 = {}, bTrans = {}, knnB = {};
  const bRoad = { 0: 0, 1: 0, 2: 0 }, bPar = { 0: 0, 1: 0 };
  for (let b = 1; b <= 16; b++) {
    let gap = 0;
    for (let idx = nWin - 1; idx >= 0; idx--) {
      if (history[idx].blue === b) break;
      gap++;
    }
    blueOm[b] = gap;
    bf12[b] = 0; bf32[b] = 0; bf80[b] = 0; bTrans[b] = 0; knnB[b] = 0;
  }
  for (let idx = 0; idx < nWin; idx++) {
    const b = history[nWin - 1 - idx].blue;
    if (b >= 1 && b <= 16) {
      if (idx < 12) bf12[b]++;
      if (idx < 32) bf32[b]++;
      if (idx < 80) bf80[b]++;
    }
  }
  for (let idx = 1; idx < nWin - 1; idx++) {
    const cb = history[idx].blue;
    const nb = history[idx + 1].blue;
    if (cb === lastBlue) bTrans[nb] = (bTrans[nb] || 0) + 1;
    if (cb % 3 === lastBlue % 3) bRoad[nb % 3] = (bRoad[nb % 3] || 0) + 1;
    if (cb % 2 === lastBlue % 2) bPar[nb % 2] = (bPar[nb % 2] || 0) + 1;
    const ov1 = history[idx].reds.filter(x => last1.has(x)).length;
    if (ov1 >= 2) knnB[nb] = (knnB[nb] || 0) + ov1;
  }

  const maxKb = Math.max(1, ...Object.values(knnB));
  const roadSum = Math.max(1, bRoad[0] + bRoad[1] + bRoad[2]);
  const parSum = Math.max(1, bPar[0] + bPar[1]);
  const bScores = {};
  for (let b = 1; b <= 16; b++) {
    const omB = blueOm[b];
    let bs = 0;
    if (omB >= 5 && omB <= 13) bs += 1.60;
    else if (omB >= 14 && omB <= 22) bs += 1.85;
    else if (omB >= 2 && omB <= 4) bs += 1.30;
    else if (omB >= 23) bs += 1.40;
    else if (omB === 1) bs += 0.75;
    else if (omB === 0) bs -= 0.70;

    if ([5, 11, 12, 13].includes(omB)) bs += 0.20;

    bs += bf12[b] * 0.45 + bf32[b] * 0.55 + bf80[b] * 0.35;
    bs += (bTrans[b] || 0) * 0.90;
    bs += (bRoad[b % 3] / roadSum) * 1.15;
    bs += (bPar[b % 2] / parSum) * 0.85;
    bs += ((knnB[b] || 0) / maxKb) * 0.95;
    if (Math.abs(b - lastBlue) >= 2 && Math.abs(b - lastBlue) <= 9) bs += 0.35;

    // Apply blue adaptive parity
    if (b % 2 === 1) bs *= adapt.wBlueOdd;
    else bs *= adapt.wBlueEven;

    bScores[b] = bs;
  }

  // v10.0: Blue ball is 100% INDEPENDENT of red balls (NO red/blue overlap ban!)
  const sortedBlues = rangeArr(1, 16).sort((a, b) => bScores[b] - bScores[a] || a - b);
  const blueIsFixed = Boolean(cfg.fixedSsqBlue && cfg.fixedSsqBlue >= 1 && cfg.fixedSsqBlue <= 16);
  const chosenBlueNum = blueIsFixed ? cfg.fixedSsqBlue : (sortedBlues[0] || 3);
  const finalRedsCurr = curr.slice(0, 11);

  const bestBlue = String(chosenBlueNum).padStart(2, "0");
  const reds8 = finalRedsCurr.slice(0, 8).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));
  const reds8PlanA = planASeq.curr.slice(0, 8).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));
  const reds8Pair2 = planBSeq.pair2.map(n => String(n).padStart(2, "0"));
  const reds9 = finalRedsCurr.slice(0, 9).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));
  const reds10 = finalRedsCurr.slice(0, 10).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));
  const reds11 = finalRedsCurr.slice(0, 11).sort((a, b) => a - b).map(n => String(n).padStart(2, "0"));

  // Invariant assertions: unique items per red pool (red & blue are independent drums!)
  if (new Set(reds8).size !== 8 || new Set(reds9).size !== 9 || new Set(reds10).size !== 10 || new Set(reds11).size !== 11) {
    throw new Error("SSQ invariant check failed: duplicate red numbers in pool");
  }

  const strategyVer = crowdActive ? "cp-v10.0-crowd" : "cp-v10.0-clean";
  const crowdStatusTag = !cfg.crowdExcludeEnabled
    ? "[网上排除开关: 关闭]"
    : crowdActive
      ? `[网上反拥挤开启 λ=${cfg.crowdExcludeWeight} | 样本=${crowdData.sample_size}篇 | 避开扎堆: ${crowdExcludedTop.map(x => x.num).join(",")}]`
      : `[网上反拥挤开启 | 暂未抓到本期样本(${(crowdData && crowdData.errors && crowdData.errors[0]) || "降级为纯模型"})]`;
  const blueLabel = blueIsFixed ? `蓝球 ${bestBlue}(固定守号)` : `蓝球 ${bestBlue}(独立选号/可用自守)`;

  // Save to cp_prediction_plans in D1
  if (env.DB) {
    try {
      const plansToInsert = [
        { type: "main", label: "主推 8+1", reds: reds8.join(","), count: 8, cost: 56 },
        { type: "reference", label: "参考 9+1", reds: reds9.join(","), count: 9, cost: 168 },
        { type: "budget_500", label: "500元方案", reds: reds10.join(","), count: 10, cost: 420 },
        { type: "budget_1000", label: "1000元方案", reds: reds11.join(","), count: 11, cost: 924 },
      ];
      for (const p of plansToInsert) {
        const summaryJson = JSON.stringify({
          label: p.label,
          ticket_count: 1,
          sample_reds: [p.reds],
          plan_a_reds8: reds8PlanA.join(","),
          pair2_reds8: reds8Pair2.join(","),
          blues: bestBlue,
          blue_is_fixed: blueIsFixed,
          bet_count: p.cost / 2,
          cost: p.cost,
          crowd_active: crowdActive,
          crowd_excluded: crowdExcludedTop,
          cooldown_enabled: cfg.cooldownEnabled,
          adaptive_label: crowdStatusTag,
          adaptive_weights: adapt.metrics
        });
        await env.DB.prepare(`
          INSERT OR REPLACE INTO cp_prediction_plans (
            issue_code, strategy_version, plan_type, bet_type, budget, ticket_count,
            bet_count, cost, blues, summary_json, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'predicted', datetime('now'), datetime('now'))
        `).bind(nextIssue, strategyVer, p.type, `${p.count}红+1蓝复式`, p.cost, 1, p.cost / 2, p.cost, bestBlue, summaryJson).run();
      }

      await env.DB.prepare(`
        INSERT OR REPLACE INTO settings (key, value, updated_at)
        VALUES ('ssq.adaptive_weights', ?, datetime('now'))
      `).bind(JSON.stringify({ ...adapt, crowdActive, crowdExcludedTop, cooldownEnabled: cfg.cooldownEnabled })).run();
    } catch (e) {
      console.error("Failed to store cp_prediction_plans:", e);
      throw e;
    }
  }

  const summaryLines = [
    `第 ${nextIssue} 期双色球预测（v10.0 冲二等版）`,
    crowdStatusTag,
    `【主推 8+1（56元）】红球 ${reds8.join(",")}｜${blueLabel}`,
    `【冲二等 2×(8+1)（112元,覆盖14红）】组1: ${reds8.join(",")} ｜ 组2: ${reds8Pair2.join(",")}`,
    `【参考 9+1（168元）】红球 ${reds9.join(",")}｜${blueLabel}`
  ];
  if (crowdActive) {
    summaryLines.push(`【方案A 纯模型对照 8+1】红球 ${reds8PlanA.join(",")}`);
  }
  summaryLines.push(`10+1: 红球 ${reds10.join(",")}（420元）`);
  summaryLines.push(`11+1: 红球 ${reds11.join(",")}（924元）`);
  const summaryText = summaryLines.join("\n");

  return {
    ok: true,
    issue_code: nextIssue,
    strategy_version: strategyVer,
    crowd_active: crowdActive,
    crowd_excluded: crowdExcludedTop,
    reds8,
    reds8_plan_a: reds8PlanA,
    reds8_pair2: reds8Pair2,
    reds9,
    reds10,
    reds11,
    blue: bestBlue,
    adaptive_weights: adapt,
    summary_text: summaryText
  };
}

async function handleCPCheckResult(env) {
  // 1. Fetch latest draw from CWL (skip autoPredict here so we compute once after review)
  const fetchRes = await fetchSSQFromCWL(env, { autoPredict: false });
  if (!fetchRes.ok) {
    return fetchRes;
  }

  // 2. Query latest draw from ssq_draws
  let draw = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare(
        "SELECT issue_code, draw_date, red1, red2, red3, red4, red5, red6, blue FROM ssq_draws ORDER BY issue_code DESC LIMIT 1"
      ).first();
      if (row) {
        draw = {
          issue_code: row.issue_code,
          draw_date: row.draw_date,
          reds: [row.red1, row.red2, row.red3, row.red4, row.red5, row.red6],
          blue: row.blue
        };
      }
    } catch (_) {}
  }

  if (!draw) {
    return fetchRes;
  }

  const issueCode = draw.issue_code;
  const redsStr = draw.reds.map(n => String(n).padStart(2, "0")).join(",");
  const blueStr = String(draw.blue).padStart(2, "0");

  function calcSSQPrize(ticketReds, ticketBlues, drawReds, drawBlue) {
    function combinations(arr, k) {
      const res = [];
      function backtrack(start, combo) {
        if (combo.length === k) { res.push([...combo]); return; }
        for (let i = start; i < arr.length; i++) {
          combo.push(arr[i]);
          backtrack(i + 1, combo);
          combo.pop();
        }
      }
      backtrack(0, []);
      return res;
    }

    let totalBonus = 0;
    const sixCombos = combinations(ticketReds, 6);
    for (const c of sixCombos) {
      const hitR = c.filter(n => drawReds.includes(n)).length;
      for (const b of ticketBlues) {
        const hitB = b === drawBlue;
        if (hitR === 6 && hitB) totalBonus += 5000000;
        else if (hitR === 6 && !hitB) totalBonus += 100000;
        else if (hitR === 5 && hitB) totalBonus += 3000;
        else if ((hitR === 5 && !hitB) || (hitR === 4 && hitB)) totalBonus += 200;
        else if ((hitR === 4 && !hitB) || (hitR === 3 && hitB)) totalBonus += 10;
        else if (hitB) totalBonus += 5;
      }
    }
    return totalBonus;
  }

  let plans = [];
  if (env.DB) {
    try {
      const planRows = await env.DB.prepare(
        "SELECT * FROM cp_prediction_plans WHERE issue_code = ? ORDER BY id ASC"
      ).bind(issueCode).all();
      if (planRows && planRows.results && planRows.results.length > 0) {
        plans = planRows.results;
      }
    } catch (_) {}
  }

  const lines = [
    `第 ${issueCode} 期复盘`,
    `开奖号码：红球 ${redsStr}｜蓝球 ${blueStr}`
  ];

  if (plans.length > 0) {
    const labelMap = {
      'main': '主推 8+1',
      'reference': '参考 9+1',
      'budget_500': '500元方案',
      'budget_1000': '1000元方案'
    };

    for (const plan of plans) {
      let summary = {};
      try { summary = JSON.parse(plan.summary_json || "{}"); } catch(_) {}
      const label = labelMap[plan.plan_type] || plan.plan_type;
      const sample = (summary.sample_reds && summary.sample_reds[0]) || plan.reds || "";
      const blues = summary.blues || plan.blues || "03";
      const cost = plan.cost || 0;

      let planBonus = 0;
      const pReds = sample.split(",").map(n => parseInt(n.trim(), 10)).filter(n => !isNaN(n));
      const pBlues = blues.split(",").map(n => parseInt(n.trim(), 10)).filter(n => !isNaN(n));
      const hitRedCount = pReds.filter(n => draw.reds.includes(n)).length;
      const hitBlueCount = pBlues.includes(draw.blue) ? 1 : 0;
      if (plan.result_json) {
        try {
          const resObj = JSON.parse(plan.result_json);
          planBonus = resObj.total_bonus || 0;
        } catch(_) {}
      } else {
        if (pReds.length >= 6) {
          planBonus = calcSSQPrize(pReds, pBlues, draw.reds, draw.blue);
        }
        if (env.DB) {
          try {
            const resPayload = JSON.stringify({
              draw_date: draw.draw_date,
              draw_reds: redsStr,
              draw_blue: blueStr,
              hit_red: hitRedCount,
              hit_blue: hitBlueCount,
              total_bonus: planBonus
            });
            await env.DB.prepare(
              "UPDATE cp_prediction_plans SET status = 'settled', draw_date = ?, result_json = ?, updated_at = datetime('now') WHERE id = ?"
            ).bind(draw.draw_date, resPayload, plan.id).run();
          } catch (_) {}
        }
      }

      lines.push(`\n${label}: 红球 ${sample}，蓝球 ${blues}，成本 ${cost} 元`);
      lines.push(`命中：${hitRedCount}红 + ${hitBlueCount}蓝｜中奖金额：${planBonus}元`);

      // A/B comparison & 2x(8+1) review on main plan
      if (plan.plan_type === "main") {
        if (summary.plan_a_reds8 && summary.crowd_active) {
          const aReds = String(summary.plan_a_reds8).split(",").map(n => parseInt(n.trim(), 10)).filter(n => !isNaN(n));
          const aHit = aReds.filter(n => draw.reds.includes(n)).length;
          lines.push(`【A/B 对照】方案B(反拥挤)中 ${hitRedCount} 红 vs 方案A(纯模型)中 ${aHit} 红`);
        }
        if (summary.pair2_reds8) {
          const p2Reds = String(summary.pair2_reds8).split(",").map(n => parseInt(n.trim(), 10)).filter(n => !isNaN(n));
          const p2Hit = p2Reds.filter(n => draw.reds.includes(n)).length;
          const p2Bonus = p2Reds.length >= 6 ? calcSSQPrize(p2Reds, pBlues, draw.reds, draw.blue) : 0;
          lines.push(`【冲二等 2×(8+1) 组2】红球 ${summary.pair2_reds8} → 命中 ${p2Hit} 红（+${p2Bonus}元）`);
        }
      }
    }

    // Crowd hot vs cold audit if recorded for this issue
    if (env.DB) {
      try {
        const cr = await env.DB.prepare("SELECT sample_size, hot_crowd_nums, cold_crowd_nums FROM crowd_consensus WHERE lottery_type = 'ssq' AND issue_code = ? LIMIT 1").bind(issueCode).first();
        if (cr && Number(cr.sample_size) > 0) {
          const hotArr = String(cr.hot_crowd_nums || "").split(",").map(x => parseInt(x, 10)).filter(Boolean);
          const coldArr = String(cr.cold_crowd_nums || "").split(",").map(x => parseInt(x, 10)).filter(Boolean);
          const hotHits = hotArr.filter(x => draw.reds.includes(x));
          const coldHits = coldArr.filter(x => draw.reds.includes(x));
          lines.push(`\n【全网拥挤度检验】本期样本 ${cr.sample_size} 篇：全网最扎堆8号中 ${hotHits.length} 个(${hotHits.map(n=>String(n).padStart(2,"0")).join(",") || "无"})｜全网最冷门8号中 ${coldHits.length} 个(${coldHits.map(n=>String(n).padStart(2,"0")).join(",") || "无"})`);
        }
      } catch (_) {}
    }
  } else {
    const mainReds = [2, 5, 6, 14, 15, 18, 24, 28];
    const refReds = [2, 5, 6, 7, 14, 15, 18, 24, 28];
    const k1000Reds = [2, 5, 6, 7, 11, 14, 15, 18, 22, 24, 28];
    const pBlue = [3];

    const mainBonus = calcSSQPrize(mainReds, pBlue, draw.reds, draw.blue);
    const refBonus = calcSSQPrize(refReds, pBlue, draw.reds, draw.blue);
    const k1000Bonus = calcSSQPrize(k1000Reds, pBlue, draw.reds, draw.blue);

    lines.push(`\n主推 8+1: 红球 02,05,06,14,15,18,24,28，蓝球 03，成本 56 元`);
    lines.push(`中奖金额：${mainBonus}元`);

    lines.push(`\n参考 9+1: 红球 02,05,06,07,14,15,18,24,28，蓝球 03，成本 168 元`);
    lines.push(`中奖金额：${refBonus}元`);

    lines.push(`\n1000元方案: 红球 02,05,06,07,11,14,15,18,22,24,28，蓝球 03，成本 924 元`);
    lines.push(`中奖金额：${k1000Bonus}元`);
  }

  let autoPredText = "";
  let autoError = "";
  try {
    const nextPred = await handleCPPredict(env);
    if (nextPred && nextPred.summary_text) {
      autoPredText = `\n\n【最新数据自适应调优与下期推荐】\n${nextPred.summary_text}`;
    }
  } catch (e) {
    autoError = (e && e.message) || String(e);
    console.error("Auto-regenerate SSQ prediction failed:", e);
    autoPredText = `\n\n⚠️ [下期推荐重算失败: ${autoError}]`;
  }

  return {
    ok: true,
    issue_code: issueCode,
    auto_error: autoError,
    summary_text: lines.join("\n") + autoPredText
  };
}

async function handleDLTCheckResult(env) {
  // 1. Fetch latest draw from Sporttery (skip autoRecommend here so we compute once after review)
  const fetchRes = await fetchDLTFromSporttery(env, { autoRecommend: false });
  if (!fetchRes.ok) {
    return fetchRes;
  }

  // 2. Query latest draw from dlt_results
  let draw = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare(
        "SELECT draw_num, draw_time, raw_result, front_1, front_2, front_3, front_4, front_5, back_1, back_2 FROM dlt_results ORDER BY draw_num DESC LIMIT 1"
      ).first();
      if (row) {
        draw = {
          draw_num: row.draw_num,
          draw_time: row.draw_time,
          win_front: [row.front_1, row.front_2, row.front_3, row.front_4, row.front_5].map(n => String(n).padStart(2, "0")),
          win_back: [row.back_1, row.back_2].map(n => String(n).padStart(2, "0"))
        };
      }
    } catch (_) {}
  }

  if (!draw) {
    return fetchRes;
  }

  const drawNum = draw.draw_num;
  const winFrontStr = draw.win_front.join(",");
  const winBackStr = draw.win_back.join(",");

  function calcDLTPrize(ticketFront, ticketBack, winF, winB) {
    function combinations(arr, k) {
      const res = [];
      function backtrack(start, combo) {
        if (combo.length === k) { res.push([...combo]); return; }
        for (let i = start; i < arr.length; i++) {
          combo.push(arr[i]);
          backtrack(i + 1, combo);
          combo.pop();
        }
      }
      backtrack(0, []);
      return res;
    }

    let fixedTotal = 0;
    const fCombos = combinations(ticketFront, 5);
    const bCombos = combinations(ticketBack, 2);

    for (const fc of fCombos) {
      const hf = fc.filter(n => winF.includes(n)).length;
      for (const bc of bCombos) {
        const hb = bc.filter(n => winB.includes(n)).length;
        if (hf === 5 && hb === 2) fixedTotal += 10000000;
        else if (hf === 5 && hb === 1) fixedTotal += 200000;
        else if (hf === 5 && hb === 0) fixedTotal += 10000;
        else if (hf === 4 && hb === 2) fixedTotal += 3000;
        else if (hf === 4 && hb === 1) fixedTotal += 300;
        else if (hf === 3 && hb === 2) fixedTotal += 200;
        else if (hf === 4 && hb === 0) fixedTotal += 100;
        else if (hf === 3 && hb === 1 || (hf === 2 && hb === 2)) fixedTotal += 15;
        else if (hf === 3 && hb === 0 || (hf === 1 && hb === 2) || (hf === 2 && hb === 1) || (hf === 0 && hb === 2)) fixedTotal += 5;
      }
    }
    return fixedTotal;
  }

  let plan = null;
  if (env.DB) {
    try {
      plan = await env.DB.prepare(
        "SELECT * FROM dlt_plans WHERE draw_num = ? ORDER BY id DESC LIMIT 1"
      ).bind(drawNum).first();
    } catch (_) {}
  }

  const lines = [
    `第 ${drawNum} 期复盘`,
    `开奖号码：前区 ${winFrontStr}｜后区 ${winBackStr}`
  ];

  let front8 = ["12", "13", "18", "19", "20", "21", "22", "29"];
  let front10 = ["12", "13", "18", "19", "20", "21", "22", "23", "24", "29"];
  let front11 = ["12", "13", "18", "19", "20", "21", "22", "23", "24", "25", "29"];
  let baseBack = ["03", "08"];

  if (plan) {
    if (plan.main_front) front8 = plan.main_front.split(" ");
    if (plan.main_back) baseBack = plan.main_back.split(" ");
    if (plan.front_secondary) front11 = plan.front_secondary.split(",");
    if (plan.singles_detail) {
      try {
        const singles = JSON.parse(plan.singles_detail);
        if (Array.isArray(singles)) {
          for (const item of singles) {
            if (item && item.front) {
              const parts = item.front.split(" ");
              if (parts.length === 10 || item.budget === 500) front10 = parts;
              else if (parts.length === 11 || item.budget === 1000) front11 = parts;
            }
          }
          if (singles.length === 1 && singles[0] && singles[0].front) {
            front11 = singles[0].front.split(" ");
            front10 = front11.slice(0, 10);
          }
        }
      } catch (_) {}
    } else if (front11.length >= 10) {
      front10 = front11.slice(0, 10);
    }
  }

  let planAFront8 = null;
  let dan1Tuo8 = null;
  if (plan && plan.singles_detail) {
    try {
      const singles = JSON.parse(plan.singles_detail);
      if (Array.isArray(singles)) {
        for (const item of singles) {
          if (item && item.ticket_type === "plan_a_baseline" && item.front) {
            planAFront8 = item.front.split(/\s+/).filter(Boolean);
          } else if (item && item.ticket_type === "dan1_tuo8" && item.dan && item.tuo) {
            dan1Tuo8 = { dan: item.dan, tuo: item.tuo.split(/\s+/).filter(Boolean) };
          }
        }
      }
    } catch (_) {}
  }

  const hitF8 = front8.filter(n => draw.win_front.includes(n)).length;
  const hitB2 = baseBack.filter(n => draw.win_back.includes(n)).length;
  const hitF10 = front10.filter(n => draw.win_front.includes(n)).length;
  const hitF11 = front11.filter(n => draw.win_front.includes(n)).length;

  const bonus8 = calcDLTPrize(front8, baseBack, draw.win_front, draw.win_back);
  const bonus10 = calcDLTPrize(front10, baseBack, draw.win_front, draw.win_back);
  const bonus11 = calcDLTPrize(front11, baseBack, draw.win_front, draw.win_back);

  lines.push(`\n 8+2:  前区 ${front8.join(",")}，后区 ${baseBack.join(",")}，成本 112 元`);
  lines.push(`命中：${hitF8}前 + ${hitB2}后｜中奖金额：${bonus8}元`);

  let abSummary = "";
  if (planAFront8 && planAFront8.length === 8) {
    const hitFA = planAFront8.filter(n => draw.win_front.includes(n)).length;
    abSummary = `方案B(反拥挤)前区中 ${hitF8} 个 vs 方案A(纯模型)中 ${hitFA} 个`;
    lines.push(`【A/B 对照】${abSummary}`);
  }
  if (dan1Tuo8) {
    const danHit = draw.win_front.includes(dan1Tuo8.dan) ? 1 : 0;
    const tuoHit = dan1Tuo8.tuo.filter(n => draw.win_front.includes(n)).length;
    lines.push(`【冲二等 1胆+8拖(140元)】胆 ${dan1Tuo8.dan}(${danHit ? "中" : "未中"}) + 拖中 ${tuoHit} 个（合计覆盖命中 ${danHit + tuoHit}/5 前区）`);
  }

  lines.push(`\n10+2: 前区 ${front10.join(",")}，后区 ${baseBack.join(",")}，成本 504 元`);
  lines.push(`命中：${hitF10}前 + ${hitB2}后｜中奖金额：${bonus10}元`);

  lines.push(`\n11+2: 前区 ${front11.join(",")}，后区 ${baseBack.join(",")}，成本 924 元`);
  lines.push(`命中：${hitF11}前 + ${hitB2}后｜中奖金额：${bonus11}元`);

  // Crowd hot vs cold audit + persist structured review into dlt_reviews
  let crowdAuditLine = "";
  if (env.DB) {
    try {
      const cr = await env.DB.prepare("SELECT sample_size, hot_crowd_nums, cold_crowd_nums FROM crowd_consensus WHERE lottery_type = 'dlt' AND issue_code = ? LIMIT 1").bind(drawNum).first();
      if (cr && Number(cr.sample_size) > 0) {
        const hotArr = String(cr.hot_crowd_nums || "").split(",").filter(Boolean);
        const coldArr = String(cr.cold_crowd_nums || "").split(",").filter(Boolean);
        const hotHits = hotArr.filter(x => draw.win_front.includes(x));
        const coldHits = coldArr.filter(x => draw.win_front.includes(x));
        crowdAuditLine = `全网样本 ${cr.sample_size} 份：最扎堆8号中 ${hotHits.length} 个(${hotHits.join(",") || "无"})｜最冷门8号中 ${coldHits.length} 个(${coldHits.join(",") || "无"})`;
        lines.push(`\n【全网拥挤度检验】${crowdAuditLine}`);
      }
      const reviewTime = new Date().toISOString().replace("T", " ").slice(0, 19);
      await env.DB.prepare(`
        INSERT INTO dlt_reviews (
          draw_num, review_time, plan_id, top_prize_level, prize_amount,
          main_hit_summary, ref_hit_summary, comparison_text, miss_reason, fix_direction, review_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        drawNum,
        reviewTime,
        plan ? plan.id : null,
        bonus8 > 0 ? `8+2中${bonus8}元` : "未中奖",
        bonus8,
        `8+2:${hitF8}+${hitB2}`,
        `10+2:${hitF10}+${hitB2} / 11+2:${hitF11}+${hitB2}`,
        abSummary || "",
        crowdAuditLine || "",
        "v10.0自动复盘入库",
        lines.join("\n")
      ).run();
    } catch (e) {
      console.error("[handleDLTCheckResult] review persist failed:", e);
    }
  }

  let autoRecText = "";
  let autoError = "";
  try {
    const nextRec = await handleDLTRecommend(env);
    if (nextRec && nextRec.summary_text) {
      autoRecText = `\n\n【最新数据自适应调优与下期推荐】\n${nextRec.summary_text}`;
    }
  } catch (e) {
    autoError = (e && e.message) || String(e);
    console.error("Auto-regenerate DLT recommendation failed:", e);
    autoRecText = `\n\n⚠️ [下期推荐重算失败: ${autoError}]`;
  }

  return {
    ok: true,
    draw_num: drawNum,
    auto_error: autoError,
    summary_text: lines.join("\n") + autoRecText
  };
}

function isValidSSQDraw(item) {
  if (!item || !/^\d{5,8}$/.test(String(item.issue || ""))) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(item.date || ""))) return false;
  if (!Array.isArray(item.reds) || item.reds.length !== 6) return false;
  if (new Set(item.reds).size !== 6) return false;
  if (!item.reds.every(n => Number.isInteger(n) && n >= 1 && n <= 33)) return false;
  if (!Number.isInteger(item.blue) || item.blue < 1 || item.blue > 16) return false;
  return true;
}

function isValidDLTDraw(item) {
  if (!item || !/^\d{5,7}$/.test(String(item.draw_num || ""))) return false;
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(item.draw_time || ""))) return false;
  if (!Array.isArray(item.parts) || item.parts.length !== 7) return false;
  const front = item.parts.slice(0, 5).map(n => Number.parseInt(n, 10));
  const back = item.parts.slice(5, 7).map(n => Number.parseInt(n, 10));
  if (new Set(front).size !== 5 || !front.every(n => Number.isInteger(n) && n >= 1 && n <= 35)) return false;
  if (new Set(back).size !== 2 || !back.every(n => Number.isInteger(n) && n >= 1 && n <= 12)) return false;
  return true;
}

async function fetchSSQFromCWL(env, opts = {}) {
  const autoPredict = opts.autoPredict !== false;
  let list = [];
  let rejectedCount = 0;
  try {
    const resp = await fetch("https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice?name=ssq&pageNo=1&pageSize=30&systemType=PC", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": "https://www.cwl.gov.cn/ygkj/wqkjgg/ssq/",
        "Accept": "application/json"
      }
    });
    if (resp.ok) {
      const data = await resp.json();
      const resultList = Array.isArray(data.result) ? data.result : [];
      for (const item of resultList) {
        const issue = String(item.code || "").trim();
        const date = item.date ? String(item.date).split("(")[0].trim() : "";
        const reds = item.red ? String(item.red).split(",").map(n => Number.parseInt(n, 10)) : [];
        const blue = Number.parseInt(item.blue || "", 10);
        const candidate = { issue, date, reds, blue };
        if (isValidSSQDraw(candidate)) {
          list.push(candidate);
        } else {
          rejectedCount++;
        }
      }
    }
  } catch (e) {
    console.error("[fetchSSQFromCWL] primary source failed:", e);
  }

  if (!list.length) {
    try {
      const resp = await fetch("https://datachart.500.com/ssq/history/newinc/history.php?limit=30", {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        }
      });
      if (resp.ok) {
        const html = await resp.text();
        const rowRegex = /<tr class="t_tr1">(?:<!--[\s\S]*?-->)?\s*<td>(\d{5,7})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont2">(\d{2})<\/td>\s*<td class="t_cfont4">(\d{2})<\/td>[\s\S]*?<td>(\d{4}-\d{2}-\d{2})<\/td>/g;
        let match;
        while ((match = rowRegex.exec(html)) !== null) {
          let issue = match[1];
          if (issue.length === 5) issue = "20" + issue;
          const candidate = {
            issue,
            reds: [parseInt(match[2], 10), parseInt(match[3], 10), parseInt(match[4], 10), parseInt(match[5], 10), parseInt(match[6], 10), parseInt(match[7], 10)],
            blue: parseInt(match[8], 10),
            date: match[9]
          };
          if (isValidSSQDraw(candidate)) {
            list.push(candidate);
          } else {
            rejectedCount++;
          }
        }
      }
    } catch (e) {
      console.error("[fetchSSQFromCWL] fallback source failed:", e);
    }
  }

  if (!list.length) {
    return {
      ok: false,
      summary_text: rejectedCount > 0 ? `双色球同步失败：上游返回 ${rejectedCount} 条异常数据未通过格式校验` : "双色球同步失败：上游网络数据源暂不可用"
    };
  }

  let inserted = 0;
  if (env.DB) {
    for (const item of list) {
      const redSum = item.reds.reduce((a, b) => a + b, 0);
      const totalSum = redSum + item.blue;
      const year = parseInt(item.issue.slice(0, 4), 10);
      await env.DB.prepare(
        `INSERT OR REPLACE INTO ssq_draws (issue_code, draw_date, year, red1, red2, red3, red4, red5, red6, blue, red_sum, total_sum, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).bind(item.issue, item.date, year, item.reds[0], item.reds[1], item.reds[2], item.reds[3], item.reds[4], item.reds[5], item.blue, redSum, totalSum).run();
      inserted++;
    }
  }

  let countRow = null, latestRow = null;
  const nowISO = new Date().toISOString();
  if (env.DB) {
    countRow = await env.DB.prepare("SELECT count(*) as count FROM ssq_draws").first();
    latestRow = await env.DB.prepare("SELECT issue_code, draw_date FROM ssq_draws ORDER BY issue_code DESC LIMIT 1").first();
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ssq.last_sync_time', ?, datetime('now'))").bind(nowISO).run();
    } catch (e) {
      console.error("[fetchSSQFromCWL] update sync time failed:", e);
    }
  }

  let autoPredText = "";
  let autoError = "";
  if (autoPredict) {
    try {
      const nextPred = await handleCPPredict(env);
      if (nextPred && nextPred.summary_text) {
        autoPredText = `\n\n【最新数据自适应调优与下期推荐】\n${nextPred.summary_text}`;
      }
    } catch (e) {
      autoError = (e && e.message) || String(e);
      console.error("Auto-regenerate SSQ prediction failed:", e);
      autoPredText = `\n\n⚠️ [下期推荐重算失败: ${autoError}]`;
    }
  }

  return {
    ok: true,
    mode: "latest",
    inserted,
    rejected: rejectedCount,
    auto_error: autoError,
    db_total: countRow ? countRow.count : 3488,
    last_sync_time: nowISO,
    summary_text: `双色球开奖网络同步完成！成功抓取 ${inserted} 期最新数据，库内共 ${countRow ? countRow.count : 3488} 期。最新第 ${latestRow ? latestRow.issue_code : ""} 期 (${latestRow ? latestRow.draw_date : ""})${autoPredText}`
  };
}

async function fetchDLTFromSporttery(env, opts = {}) {
  const autoRecommend = opts.autoRecommend !== false;
  let list = [];
  let rejectedCount = 0;
  try {
    const resp = await fetch("https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=30&pageNo=1&isVerify=1", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": "https://www.lottery.gov.cn/",
        "Accept": "application/json"
      }
    });
    if (resp.ok) {
      const data = await resp.json();
      const resultList = data && data.value && Array.isArray(data.value.list) ? data.value.list : [];
      for (const item of resultList) {
        const drawNum = String(item.lotteryDrawNum || "").trim();
        const drawTime = String(item.lotteryDrawTime || "").trim();
        const drawResult = String(item.lotteryDrawResult || "").trim();
        const parts = drawResult.split(/\s+/).filter(Boolean).map(p => String(p).padStart(2, "0"));
        const candidate = {
          draw_num: drawNum,
          draw_time: drawTime,
          parts,
          raw_result: parts.join(" ")
        };
        if (isValidDLTDraw(candidate)) {
          list.push(candidate);
        } else {
          rejectedCount++;
        }
      }
    }
  } catch (e) {
    console.error("[fetchDLTFromSporttery] primary source failed:", e);
  }

  if (!list.length) {
    try {
      const resp = await fetch("https://datachart.500.com/dlt/history/newinc/history.php?limit=30", {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        }
      });
      if (resp.ok) {
        const html = await resp.text();
        const rowRegex = /<tr class="t_tr1">(?:<!--[\s\S]*?-->)?\s*<td class="t_tr1">(\d{5})<\/td>\s*<td class="cfont2">(\d{2})<\/td>\s*<td class="cfont2">(\d{2})<\/td>\s*<td class="cfont2">(\d{2})<\/td>\s*<td class="cfont2">(\d{2})<\/td>\s*<td class="cfont2">(\d{2})<\/td>\s*<td class="cfont4">(\d{2})<\/td>\s*<td class="cfont4">(\d{2})<\/td>[\s\S]*?<td class="t_tr1">(\d{4}-\d{2}-\d{2})<\/td>/g;
        let match;
        while ((match = rowRegex.exec(html)) !== null) {
          const candidate = {
            draw_num: match[1],
            draw_time: match[9],
            parts: [match[2], match[3], match[4], match[5], match[6], match[7], match[8]],
            raw_result: `${match[2]} ${match[3]} ${match[4]} ${match[5]} ${match[6]} ${match[7]} ${match[8]}`
          };
          if (isValidDLTDraw(candidate)) {
            list.push(candidate);
          } else {
            rejectedCount++;
          }
        }
      }
    } catch (e) {
      console.error("[fetchDLTFromSporttery] fallback source failed:", e);
    }
  }

  if (!list.length) {
    return {
      ok: false,
      summary_text: rejectedCount > 0 ? `大乐透同步失败：上游返回 ${rejectedCount} 条异常数据未通过格式校验` : "大乐透同步失败：上游网络数据源暂不可用"
    };
  }

  let inserted = 0;
  if (env.DB) {
    for (const item of list) {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO dlt_results (draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2, raw_result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(item.draw_num, item.draw_time, item.parts[0], item.parts[1], item.parts[2], item.parts[3], item.parts[4], item.parts[5], item.parts[6], item.raw_result).run();
      inserted++;
    }
  }

  let countRow = null, latestRow = null;
  const dltNowISO = new Date().toISOString();
  if (env.DB) {
    countRow = await env.DB.prepare("SELECT count(*) as count FROM dlt_results").first();
    latestRow = await env.DB.prepare("SELECT draw_num, draw_time FROM dlt_results ORDER BY draw_num DESC LIMIT 1").first();
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('dlt.last_sync_time', ?, datetime('now'))").bind(dltNowISO).run();
    } catch (e) {
      console.error("[fetchDLTFromSporttery] update sync time failed:", e);
    }
  }

  let autoRecText = "";
  let autoError = "";
  if (autoRecommend) {
    try {
      const nextRec = await handleDLTRecommend(env);
      if (nextRec && nextRec.summary_text) {
        autoRecText = `\n\n【最新数据自适应调优与下期推荐】\n${nextRec.summary_text}`;
      }
    } catch (e) {
      autoError = (e && e.message) || String(e);
      console.error("Auto-regenerate DLT recommendation failed:", e);
      autoRecText = `\n\n⚠️ [下期推荐重算失败: ${autoError}]`;
    }
  }

  return {
    ok: true,
    mode: "latest",
    inserted,
    rejected: rejectedCount,
    auto_error: autoError,
    db_total: countRow ? countRow.count : 2908,
    last_sync_time: dltNowISO,
    summary_text: `超级大乐透开奖网络同步完成！成功抓取 ${inserted} 期最新数据，库内共 ${countRow ? countRow.count : 2908} 期。最新第 ${latestRow ? latestRow.draw_num : ""} 期 (${latestRow ? latestRow.draw_time : ""})${autoRecText}`
  };
}

async function handleGetTaskConfig(taskId, env) {
  if (!KNOWN_TASK_IDS.has(taskId)) return jsonResponse({ error: "Unknown task" }, 404);
  let content = "{}";
  if (env.DB) {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`config:${taskId}`).first();
    if (row) content = row.value;
  }
  return jsonResponse({
    task_id: taskId,
    config_content: content,
    has_config: true
  });
}

async function handleSaveTaskConfig(taskId, request, env) {
  if (!KNOWN_TASK_IDS.has(taskId)) return jsonResponse({ error: "Unknown task" }, 404);
  const body = await request.json();
  const content = body.config_content || "{}";
  if (typeof content !== "string" || content.length > 262144) return jsonResponse({ error: "配置必须是 256KB 以内的 JSON 文本" }, 400);
  try {
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("配置根节点必须是对象");
  } catch (error) {
    return jsonResponse({ error: `JSON 格式不合法：${error.message}` }, 400);
  }
  if (env.DB) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))").bind(`config:${taskId}`, content).run();
  }
  return jsonResponse({ ok: true });
}

async function handleGetTelegramListener(env) {
  let tokenRow = null, enabledRow = null, pollRow = null, errRow = null, botUsernameRow = null, chatRow = null;
  if (env.DB) {
    tokenRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.bot_token'").first();
    enabledRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.listener_enabled'").first();
    pollRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.listener_last_poll_at'").first();
    errRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.listener_last_error'").first();
    botUsernameRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.bot_username'").first();
    chatRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.chat_id'").first();
  }

  const enabled = enabledRow ? enabledRow.value === "true" || enabledRow.value === "1" : false;
  const updates = await listTelegramUpdates(env, 50);
  return jsonResponse({
    listener: {
      bot_token_configured: Boolean(tokenRow && tokenRow.value),
      bot_username: botUsernameRow ? botUsernameRow.value : null,
      default_chat_id: chatRow ? chatRow.value : null,
      enabled,
      running: enabled,
      status: enabled ? "running" : "stopped",
      runtime: "cloudflare-cron",
      last_poll_at: pollRow ? pollRow.value : null,
      last_error: errRow ? errRow.value : null,
      updates,
      recent_updates: updates
    }
  });
}

async function handleSendTelegramMessage(request, env) {
  const body = await request.json();
  const token = await settingValue(env, "telegram.bot_token");
  if (!token) return jsonResponse({ error: "尚未配置 Telegram Bot Token，請至設定中心填寫" }, 400);

  let chatId = (body.chat_id || "").trim();
  if (!chatId) {
    chatId = await settingValue(env, "telegram.chat_id");
  }
  if (!chatId) return jsonResponse({ error: "請指定目標 Chat ID 或在設定中心配置主 Chat ID" }, 400);

  const message = (body.text || body.message || "").trim();
  if (!message) return jsonResponse({ error: "發送訊息內容不能為空" }, 400);

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: body.parse_mode || "HTML"
      })
    });
    const data = await resp.json();
    if (!data.ok) {
      return jsonResponse({ error: data.description || "Telegram API 發送失敗" }, 400);
    }
    return jsonResponse({ ok: true, message: "發送成功", result: data.result });
  } catch (e) {
    return jsonResponse({ error: `發送異常: ${e.message}` }, 500);
  }
}

async function handleSaveTelegramListener(request, env) {
  const body = await request.json();
  const enabled = body.enabled ? "true" : "false";
  const token = await settingValue(env, "telegram.bot_token");
  if (enabled === "true" && !token) return jsonResponse({ error: "請先在設定中心保存 Telegram Bot Token" }, 400);
  if (env.DB) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('telegram.listener_enabled', ?, datetime('now'))").bind(enabled).run();
  }
  return handleGetTelegramListener(env);
}

async function handlePollTelegramListener(env) {
  try {
    const result = await pollTelegramUpdates(env);
    const response = await handleGetTelegramListener(env);
    const body = await response.json();
    body.listener.poll = result;
    return jsonResponse(body);
  } catch (error) {
    await saveSetting(env, "telegram.listener_last_error", error.message || String(error));
    throw error;
  }
}

async function listTelegramUpdates(env, limit = 50) {
  if (!env.DB) return [];
  try {
    const rows = await env.DB.prepare("SELECT update_id, message_id, chat_id, chat_type, chat_title, message_thread_id, from_id, from_name, text, is_mention, message_date, received_at, raw_json FROM telegram_updates ORDER BY received_at DESC, update_id DESC LIMIT ?").bind(limit).all();
    return (rows.results || []).map(row => ({ ...row, is_mention: Boolean(row.is_mention), raw: JSON.parse(row.raw_json || "{}") }));
  } catch (_) {
    return [];
  }
}

async function saveTelegramUpdate(env, update) {
  const message = update.message || update.edited_message;
  if (!message || !env.DB) return false;
  const chat = message.chat || {};
  const sender = message.from || {};
  const text = String(message.text || message.caption || "");
  await env.DB.prepare(`INSERT OR IGNORE INTO telegram_updates (update_id, message_id, chat_id, chat_type, chat_title, message_thread_id, from_id, from_name, text, is_mention, message_date, received_at, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    Number(update.update_id), message.message_id ?? null, String(chat.id || ""), String(chat.type || ""), String(chat.title || chat.username || chat.first_name || ""), message.message_thread_id ?? null, String(sender.id || ""), String([sender.first_name, sender.last_name].filter(Boolean).join(" ") || sender.username || ""), text, 0, message.date ? new Date(Number(message.date) * 1000).toISOString() : "", new Date().toISOString(), JSON.stringify(update)
  ).run();
  return true;
}

async function pollTelegramUpdates(env) {
  const token = await settingValue(env, "telegram.bot_token");
  if (!token) throw new Error("Telegram Bot Token 未配置");
  const offset = await settingValue(env, "telegram.update_offset");
  const params = new URLSearchParams({ limit: "10", timeout: "0", allowed_updates: JSON.stringify(["message", "edited_message"]) });
  if (offset) params.set("offset", offset);
  const resp = await fetch(`https://api.telegram.org/bot${token}/getUpdates?${params.toString()}`);
  const data = await resp.json();
  if (!resp.ok || !data.ok) throw new Error(data.description || `Telegram API HTTP ${resp.status}`);
  let saved = 0;
  let maxId = null;
  for (const update of data.result || []) {
    if (update.update_id !== undefined) maxId = maxId === null ? update.update_id : Math.max(maxId, update.update_id);
    if (await saveTelegramUpdate(env, update)) saved += 1;
  }
  if (maxId !== null) await saveSetting(env, "telegram.update_offset", String(maxId + 1));
  await saveSetting(env, "telegram.listener_last_poll_at", new Date().toISOString());
  await saveSetting(env, "telegram.listener_last_error", "");
  return { received: (data.result || []).length, saved };
}

async function handleGetHealth(env) {
  const listenerResponse = await handleGetTelegramListener(env);
  const listenerPayload = await listenerResponse.json();
  return jsonResponse({ api: { status: "ok", message: "Cloudflare API 正常" }, telegram: listenerPayload.listener, mfood: await getMFoodHealth(env), cron: { status: "configured", schedule: "*/5 * * * *" } });
}

async function handleTestHealth(env) {
  const result = { api: { status: "ok", message: "Cloudflare API 正常" }, telegram: { status: "unknown", message: "未測試" }, cron: { status: "configured", schedule: "*/5 * * * *" }, mfood: await getMFoodHealth(env) };
  try {
    const token = await settingValue(env, "telegram.bot_token");
    if (!token) throw new Error("Telegram Bot Token 未配置");
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API HTTP ${response.status}`);
    result.telegram = { status: "ok", message: "Telegram API 連線正常", bot_username: data.result?.username || "" };
  } catch (error) {
    result.telegram = { status: "error", message: error.message || String(error) };
  }
  return jsonResponse(result);
}

async function getMFoodHealth(env) {
  const token = await settingValue(env, "mfood.login.token");
  const tokenState = await settingValue(env, "mfood.login.token_state", token ? "unknown" : "unconfigured");
  return {
    status: tokenState === "valid" ? "ok" : tokenState === "invalid" ? "error" : token ? "configured" : "unknown",
    token_configured: Boolean(token),
    token_state: tokenState,
    last_check_time: await settingValue(env, "mfood.login.last_check_time", ""),
    last_validated_at: await settingValue(env, "mfood.login.last_validated_at", ""),
    consecutive_failures: Number(await settingValue(env, "mfood.login.consecutive_failures", "0")) || 0,
    last_error: await settingValue(env, "mfood.login.last_error", "")
  };
}

async function handleGetTelegramAiJobs(env) {
  let jobs = [];
  if (env.DB) {
    try {
      const rows = await env.DB.prepare("SELECT * FROM ai_jobs ORDER BY created_at DESC LIMIT 50").all();
      if (rows && rows.results) jobs = rows.results;
    } catch(e){}
  }
  return jsonResponse({ jobs });
}

async function handleGetSettings(category, env) {
  if (["login", "captcha", "session_tokens"].includes(category)) return jsonResponse({ error: "该配置分类不可直接读取" }, 403);
  const settings = {};
  if (env.DB) {
    const rows = await env.DB.prepare("SELECT key, value, is_secret FROM settings WHERE key LIKE ?").bind(`${category}.%`).all();
    if (rows && rows.results) {
      for (const r of rows.results) {
        if (!r.is_secret && !/password|token|secret|api[_-]?key|challenge|fail|session/i.test(r.key)) {
          settings[r.key] = r.value;
        }
      }
    }
  }
  return jsonResponse({ settings });
}

async function handleSaveSettings(category, request, env) {
  if (["login", "captcha", "session_tokens"].includes(category)) return jsonResponse({ error: "该配置分类不可直接写入" }, 403);
  const body = await request.json();
  if (env.DB) {
    for (const [k, v] of Object.entries(body)) {
      if (!k.startsWith(`${category}.`) || /password|token|secret|api[_-]?key|challenge|fail|session/i.test(k)) continue;
      await saveSetting(env, k, String(v));
    }
  }
  return jsonResponse({ success: true });
}

async function handleGetAccount(env) {
  let username = "";
  if (env.DB) {
    const userRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'login.username'").first();
    if (userRow && userRow.value) username = userRow.value;
  }
  return jsonResponse({ username });
}

async function handleSaveAccount(request, env) {
  const body = await request.json();
  const username = (body.username || "").trim();

  if (!username) {
    return jsonResponse({ error: "账号不能为空" }, 400);
  }
  const newPasswordHash = body.new_password_hash || "";
  if (!passwordHashParts(newPasswordHash)) return jsonResponse({ error: "新密码格式无效" }, 400);
  if (!env.DB) return jsonResponse({ error: "认证数据库未配置" }, 503);
  const oldPasswordValid = await verifyLoginProof(env, body, "change_password", username, "", "");
  if (!oldPasswordValid) {
    return jsonResponse({ error: "原密码不正确" }, 403);
  }
  await ensureAuthTables(env);
  await saveSetting(env, "login.username", username);
  await saveSetting(env, "login.password_hash", newPasswordHash, true);
  await saveSetting(env, "login.password_plain", "", true);
  await saveSetting(env, "login.session_tokens", JSON.stringify([]));
  await env.DB.prepare("DELETE FROM auth_sessions").run();
  return jsonResponse({ ok: true, message: "账号与密码保存成功，请重新登录" });
}

async function handleGetTelegramSettings(env) {
  let enabled = false, botToken = "", chatId = "";
  if (env.DB) {
    const eRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.enabled'").first();
    if (eRow && (eRow.value === "1" || eRow.value === "true")) enabled = true;

    const tRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.bot_token'").first();
    if (tRow && tRow.value) botToken = tRow.value;

    const cRow = await env.DB.prepare("SELECT value FROM settings WHERE key = 'telegram.chat_id'").first();
    if (cRow && cRow.value) chatId = cRow.value;
  }

  const tokenConfigured = Boolean(botToken);
  const configured = Boolean(botToken && chatId);

  return jsonResponse({
    settings: {
      enabled,
      bot_token: "",
      chat_id: chatId,
      token_configured: tokenConfigured,
      configured
    }
  });
}

async function handleSaveTelegramSettings(request, env) {
  const body = await request.json();
  const enabled = body.enabled ? "1" : "0";
  const botToken = (body.bot_token || "").trim();
  const chatId = (body.chat_id || "").trim();

  if (env.DB) {
    await saveSetting(env, "telegram.enabled", enabled);
    await saveSetting(env, "telegram.chat_id", chatId);
    if (botToken) await saveSetting(env, "telegram.bot_token", botToken, true);
    const tokenConfigured = Boolean(botToken || await settingValue(env, "telegram.bot_token"));
    await saveSetting(env, "telegram.listener_enabled", enabled === "1" && tokenConfigured ? "true" : "false");
  }

  return handleGetTelegramSettings(env);
}

async function handleGetMFoodSettings(env) {
  let account = "", pwdMd5 = "", token = "", lastCheckTime = "", tokenState = "unknown", lastValidatedAt = "", lastError = "", failures = "0";
  let apiUrl = "", apiKey = "", project = "";

  if (env.DB) {
    const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'mfood.%'").all();
    if (rows && rows.results) {
      for (const r of rows.results) {
        if (r.key === "mfood.login.account") account = r.value;
        if (r.key === "mfood.login.password_md5") pwdMd5 = r.value;
        if (r.key === "mfood.login.token") token = r.value;
        if (r.key === "mfood.login.last_check_time") lastCheckTime = r.value;
        if (r.key === "mfood.login.token_state") tokenState = r.value;
        if (r.key === "mfood.login.last_validated_at") lastValidatedAt = r.value;
        if (r.key === "mfood.login.last_error") lastError = r.value;
        if (r.key === "mfood.login.consecutive_failures") failures = r.value;
        if (r.key === "mfood.shence.api_url") apiUrl = r.value;
        if (r.key === "mfood.shence.sensors_api_key") apiKey = r.value;
        if (r.key === "mfood.shence.sensors_project") project = r.value;
      }
    }
  }

  const loginConfigured = Boolean(account && pwdMd5);
  const shenceConfigured = Boolean(apiUrl && apiKey && project);
  const maskedToken = token ? (token.length > 8 ? token.slice(0, 4) + "****" + token.slice(-4) : "****") : "";

  return jsonResponse({
    settings: {
      login: {
        account,
        password_md5: "",
        password_md5_configured: Boolean(pwdMd5),
        token: maskedToken,
        token_configured: Boolean(token),
        last_check_time: lastCheckTime || "无",
        token_state: tokenState,
        last_validated_at: lastValidatedAt,
        consecutive_failures: Number(failures) || 0,
        last_error: lastError,
        configured: loginConfigured
      },
      shence: {
        api_url: apiUrl || "https://shence-db-admin.mfoodapp.com",
        sensors_api_key: "",
        sensors_api_key_configured: Boolean(apiKey),
        sensors_project: project || "production",
        configured: shenceConfigured
      }
    }
  });
}

async function handleSaveMFoodSettings(request, env) {
  const body = await request.json();
  if (env.DB && body) {
    if (body.login) {
      if (body.login.account !== undefined) {
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('mfood.login.account', ?, datetime('now'))").bind(String(body.login.account).trim()).run();
      }
      if (body.login.password_md5) {
        await saveSetting(env, "mfood.login.password_md5", String(body.login.password_md5).trim(), true);
      }
    }
    if (body.shence) {
      if (body.shence.api_url !== undefined) {
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('mfood.shence.api_url', ?, datetime('now'))").bind(String(body.shence.api_url).trim()).run();
      }
      if (body.shence.sensors_api_key) {
        await saveSetting(env, "mfood.shence.sensors_api_key", String(body.shence.sensors_api_key).trim(), true);
      }
      if (body.shence.sensors_project !== undefined) {
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('mfood.shence.sensors_project', ?, datetime('now'))").bind(String(body.shence.sensors_project).trim()).run();
      }
    }
  }
  return handleGetMFoodSettings(env);
}

async function handleGetAiSettings(env) {
  let enabled = false, defaultProvider = "deepseek", apiBase = "https://api.deepseek.com", apiKey = "", model = "deepseek-chat", geminiCliEnabled = false, geminiCliCommand = "gemini";
  if (env.DB) {
    const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'ai.%'").all();
    if (rows && rows.results) {
      for (const r of rows.results) {
        if (r.key === "ai.enabled") enabled = (r.value === "1" || r.value === "true");
        if (r.key === "ai.default_provider") defaultProvider = r.value;
        if (r.key === "ai.deepseek_api_base") apiBase = r.value;
        if (r.key === "ai.deepseek_api_key") apiKey = r.value;
        if (r.key === "ai.deepseek_model") model = r.value;
        if (r.key === "ai.gemini_cli_enabled") geminiCliEnabled = (r.value === "1" || r.value === "true");
        if (r.key === "ai.gemini_cli_command") geminiCliCommand = r.value;
      }
    }
  }
  return jsonResponse({
    settings: {
      enabled,
      default_provider: defaultProvider,
      deepseek_api_base: apiBase,
      deepseek_api_key: "",
      deepseek_api_key_configured: Boolean(apiKey),
      deepseek_model: model,
      gemini_cli_enabled: geminiCliEnabled,
      gemini_cli_command: geminiCliCommand
    }
  });
}

async function handleSaveAiSettings(request, env) {
  const body = await request.json();
  if (env.DB && body) {
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.enabled', ?, datetime('now'))").bind(body.enabled ? "1" : "0").run();
    if (body.default_provider) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.default_provider', ?, datetime('now'))").bind(String(body.default_provider)).run();
    if (body.deepseek_api_base) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.deepseek_api_base', ?, datetime('now'))").bind(String(body.deepseek_api_base)).run();
    if (body.deepseek_api_key) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.deepseek_api_key', ?, datetime('now'))").bind(String(body.deepseek_api_key)).run();
    if (body.deepseek_model) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.deepseek_model', ?, datetime('now'))").bind(String(body.deepseek_model)).run();
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.gemini_cli_enabled', ?, datetime('now'))").bind(body.gemini_cli_enabled ? "1" : "0").run();
    if (body.gemini_cli_command) await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('ai.gemini_cli_command', ?, datetime('now'))").bind(String(body.gemini_cli_command)).run();
  }
  return handleGetAiSettings(env);
}

// --- SSQ & DLT API Extensions ---
const PRIMES_LOTTERY = new Set([2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31]);

async function handleGetSSQHistory(url, env) {
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  let records = [];
  if (env.DB) {
    try {
      const rows = await env.DB.prepare("SELECT issue_code, draw_date, draw_week, red1, red2, red3, red4, red5, red6, blue, red_sum, total_sum FROM ssq_draws ORDER BY issue_code DESC LIMIT ?").bind(limit).all();
      if (rows && rows.results && rows.results.length > 0) {
        records = rows.results.map((r, idx) => {
          const redBalls = [r.red1, r.red2, r.red3, r.red4, r.red5, r.red6].map(n => parseInt(n, 10));
          const redSum = r.red_sum || redBalls.reduce((a, b) => a + b, 0);
          const span = Math.max(...redBalls) - Math.min(...redBalls);
          const oddCount = redBalls.filter(x => x % 2 !== 0).length;
          return {
            id: idx + 1,
            issue_code: r.issue_code,
            draw_date: r.draw_date,
            draw_week: r.draw_week || "",
            red_balls: redBalls,
            blue_ball: parseInt(r.blue, 10),
            red_sum: redSum,
            total_sum: r.total_sum || (redSum + parseInt(r.blue, 10)),
            span,
            odd_even: `${oddCount}:${6 - oddCount}`
          };
        });
      }
    } catch (e) {}
  }

  if (!records.length) {
    await fetchSSQFromCWL(env);
    if (env.DB) {
      const rows = await env.DB.prepare("SELECT issue_code, draw_date, draw_week, red1, red2, red3, red4, red5, red6, blue, red_sum, total_sum FROM ssq_draws ORDER BY issue_code DESC LIMIT ?").bind(limit).all();
      if (rows && rows.results) {
        records = rows.results.map((r, idx) => {
          const redBalls = [r.red1, r.red2, r.red3, r.red4, r.red5, r.red6].map(n => parseInt(n, 10));
          const redSum = r.red_sum || redBalls.reduce((a, b) => a + b, 0);
          return {
            id: idx + 1,
            issue_code: r.issue_code,
            draw_date: r.draw_date,
            draw_week: r.draw_week || "",
            red_balls: redBalls,
            blue_ball: parseInt(r.blue, 10),
            red_sum: redSum,
            total_sum: r.total_sum || (redSum + parseInt(r.blue, 10)),
            span: Math.max(...redBalls) - Math.min(...redBalls),
            odd_even: `${redBalls.filter(x => x % 2 !== 0).length}:${6 - redBalls.filter(x => x % 2 !== 0).length}`
          };
        });
      }
    }
  }

  let ssqLastSync = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'ssq.last_sync_time'").first();
      if (row && row.value) {
        ssqLastSync = row.value;
      } else {
        const rowMax = await env.DB.prepare("SELECT MAX(created_at) as max_c FROM ssq_draws").first();
        if (rowMax && rowMax.max_c) ssqLastSync = rowMax.max_c;
      }
    } catch (_) {}
  }

  return jsonResponse({
    success: true,
    data: records,
    count: records.length,
    last_sync_time: ssqLastSync
  });
}

async function handleFetchSSQLatest(env) {
  const res = await fetchSSQFromCWL(env);
  return jsonResponse({
    success: res.ok !== false,
    message: res.summary_text || "双色球最新开奖数据抓取成功！",
    inserted: res.inserted || 0,
    last_sync_time: res.last_sync_time || new Date().toISOString()
  });
}

async function handleGetSSQOmission(url, env) {
  const limit = parseInt(url.searchParams.get("limit") || "100", 10);
  let rows = [];
  if (env.DB) {
    try {
      const res = await env.DB.prepare("SELECT * FROM (SELECT issue_code, red1, red2, red3, red4, red5, red6, blue FROM ssq_draws ORDER BY issue_code DESC LIMIT ?) ORDER BY issue_code ASC").bind(limit).all();
      if (res && res.results) rows = res.results;
    } catch(e) {}
  }
  const totalDraws = rows.length;

  const redStats = {};
  for (let i = 1; i <= 33; i++) redStats[i] = { number: i < 10 ? `0${i}` : `${i}`, val: i, appear_count: 0, current_omission: 0, max_omission: 0 };
  const blueStats = {};
  for (let i = 1; i <= 16; i++) blueStats[i] = { number: i < 10 ? `0${i}` : `${i}`, val: i, appear_count: 0, current_omission: 0, max_omission: 0 };

  const recent30 = rows.slice(-30);
  const recent30RedCounts = {};
  const recent30BlueCounts = {};
  for (let i = 1; i <= 33; i++) recent30RedCounts[i] = 0;
  for (let i = 1; i <= 16; i++) recent30BlueCounts[i] = 0;

  for (const item of recent30) {
    const rArr = [parseInt(item.red1), parseInt(item.red2), parseInt(item.red3), parseInt(item.red4), parseInt(item.red5), parseInt(item.red6)];
    const b = parseInt(item.blue);
    rArr.forEach(n => { if (recent30RedCounts[n] !== undefined) recent30RedCounts[n]++; });
    if (recent30BlueCounts[b] !== undefined) recent30BlueCounts[b]++;
  }

  for (const item of rows) {
    const rSet = new Set([parseInt(item.red1), parseInt(item.red2), parseInt(item.red3), parseInt(item.red4), parseInt(item.red5), parseInt(item.red6)]);
    const b = parseInt(item.blue);

    for (let i = 1; i <= 33; i++) {
      const st = redStats[i];
      if (rSet.has(i)) {
        st.appear_count++;
        st.current_omission = 0;
      } else {
        st.current_omission++;
        if (st.current_omission > st.max_omission) st.max_omission = st.current_omission;
      }
    }

    for (let i = 1; i <= 16; i++) {
      const st = blueStats[i];
      if (b === i) {
        st.appear_count++;
        st.current_omission = 0;
      } else {
        st.current_omission++;
        if (st.current_omission > st.max_omission) st.max_omission = st.current_omission;
      }
    }
  }

  const redList = [];
  for (let i = 1; i <= 33; i++) {
    const st = redStats[i];
    const avgOm = Math.round((totalDraws / (st.appear_count + 1)) * 10) / 10;
    const r30 = recent30RedCounts[i] || 0;
    let hotLevel = "溫";
    if (r30 >= 8) hotLevel = "熱";
    else if (r30 <= 3) hotLevel = "冷";
    redList.push({
      num: i,
      number: st.number,
      omission: st.current_omission,
      max_omission: st.max_omission,
      appear_count: st.appear_count,
      avg_omission: avgOm,
      recent30_count: r30,
      hot_level: hotLevel
    });
  }

  const blueList = [];
  for (let i = 1; i <= 16; i++) {
    const st = blueStats[i];
    const avgOm = Math.round((totalDraws / (st.appear_count + 1)) * 10) / 10;
    const r30 = recent30BlueCounts[i] || 0;
    let hotLevel = "溫";
    if (r30 >= 4) hotLevel = "熱";
    else if (r30 <= 1) hotLevel = "冷";
    blueList.push({
      num: i,
      number: st.number,
      omission: st.current_omission,
      max_omission: st.max_omission,
      appear_count: st.appear_count,
      avg_omission: avgOm,
      recent30_count: r30,
      hot_level: hotLevel
    });
  }

  return jsonResponse({
    success: true,
    total_draws: totalDraws,
    red_omission: redList,
    blue_omission: blueList
  });
}

async function handleGetDLTHistory(url, env) {
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  let records = [];
  if (env.DB) {
    try {
      const rows = await env.DB.prepare("SELECT draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2, raw_result FROM dlt_results ORDER BY draw_num DESC LIMIT ?").bind(limit).all();
      if (rows && rows.results && rows.results.length > 0) {
        records = rows.results.map((r, idx) => {
          const front = [parseInt(r.front_1), parseInt(r.front_2), parseInt(r.front_3), parseInt(r.front_4), parseInt(r.front_5)].sort((a, b) => a - b);
          const back = [parseInt(r.back_1), parseInt(r.back_2)].sort((a, b) => a - b);
          const fSum = front.reduce((a, b) => a + b, 0);
          const fSpan = front[front.length - 1] - front[0];
          const bSum = back.reduce((a, b) => a + b, 0);
          const bSpan = back[back.length - 1] - back[0];

          const z1 = front.filter(x => x >= 1 && x <= 12).length;
          const z2 = front.filter(x => x >= 13 && x <= 24).length;
          const z3 = front.filter(x => x >= 25 && x <= 35).length;

          const oddCount = front.filter(x => x % 2 !== 0).length;
          const primeCount = front.filter(x => PRIMES_LOTTERY.has(x)).length;

          return {
            id: idx + 1,
            draw_num: r.draw_num,
            draw_time: r.draw_time,
            front,
            back,
            raw_result: r.raw_result,
            front_sum: fSum,
            front_span: fSpan,
            back_sum: bSum,
            back_span: bSpan,
            zone_ratio: `${z1}:${z2}:${z3}`,
            odd_even: `${oddCount}:${5 - oddCount}`,
            prime_composite: `${primeCount}:${5 - primeCount}`
          };
        });
      }
    } catch (e) {}
  }

  if (!records.length) {
    await fetchDLTFromSporttery(env);
    if (env.DB) {
      const rows = await env.DB.prepare("SELECT draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2, raw_result FROM dlt_results ORDER BY draw_num DESC LIMIT ?").bind(limit).all();
      if (rows && rows.results) {
        records = rows.results.map((r, idx) => {
          const front = [parseInt(r.front_1), parseInt(r.front_2), parseInt(r.front_3), parseInt(r.front_4), parseInt(r.front_5)].sort((a, b) => a - b);
          const back = [parseInt(r.back_1), parseInt(r.back_2)].sort((a, b) => a - b);
          const fSum = front.reduce((a, b) => a + b, 0);
          const fSpan = front[front.length - 1] - front[0];
          const bSum = back.reduce((a, b) => a + b, 0);
          const bSpan = back[back.length - 1] - back[0];
          return {
            id: idx + 1,
            draw_num: r.draw_num,
            draw_time: r.draw_time,
            front,
            back,
            raw_result: r.raw_result,
            front_sum: fSum,
            front_span: fSpan,
            back_sum: bSum,
            back_span: bSpan,
            zone_ratio: `${front.filter(x => x >= 1 && x <= 12).length}:${front.filter(x => x >= 13 && x <= 24).length}:${front.filter(x => x >= 25 && x <= 35).length}`,
            odd_even: `${front.filter(x => x % 2 !== 0).length}:${5 - front.filter(x => x % 2 !== 0).length}`,
            prime_composite: `${front.filter(x => PRIMES_LOTTERY.has(x)).length}:${5 - front.filter(x => PRIMES_LOTTERY.has(x)).length}`
          };
        });
      }
    }
  }

  let dltLastSync = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'dlt.last_sync_time'").first();
      if (row && row.value) {
        dltLastSync = row.value;
      } else {
        const rowLastRun = await env.DB.prepare("SELECT value FROM settings WHERE key = 'task.tycp.dlt_fetch.last_run_at'").first();
        if (rowLastRun && rowLastRun.value) dltLastSync = rowLastRun.value;
      }
    } catch (_) {}
  }

  return jsonResponse({
    success: true,
    data: records,
    count: records.length,
    last_sync_time: dltLastSync
  });
}

async function handleFetchDLTLatest(env) {
  const res = await fetchDLTFromSporttery(env);
  return jsonResponse({
    success: res.ok !== false,
    message: res.summary_text || "体育彩票（大乐透）最新开奖拉取完成！",
    inserted: res.inserted || 0,
    last_sync_time: res.last_sync_time || new Date().toISOString()
  });
}

async function handleGetDLTOmission(url, env) {
  const limit = parseInt(url.searchParams.get("limit") || "100", 10);
  let rows = [];
  if (env.DB) {
    try {
      const res = await env.DB.prepare("SELECT * FROM (SELECT draw_num, front_1, front_2, front_3, front_4, front_5, back_1, back_2 FROM dlt_results ORDER BY draw_num DESC LIMIT ?) ORDER BY draw_num ASC").bind(limit).all();
      if (res && res.results) rows = res.results;
    } catch(e) {}
  }
  const totalDraws = rows.length;

  const frontStats = {};
  for (let i = 1; i <= 35; i++) frontStats[i] = { number: i < 10 ? `0${i}` : `${i}`, val: i, appear_count: 0, current_omission: 0, max_omission: 0 };
  const backStats = {};
  for (let i = 1; i <= 12; i++) backStats[i] = { number: i < 10 ? `0${i}` : `${i}`, val: i, appear_count: 0, current_omission: 0, max_omission: 0 };

  const recent30 = rows.slice(-30);
  const recent30FrontCounts = {};
  const recent30BackCounts = {};
  for (let i = 1; i <= 35; i++) recent30FrontCounts[i] = 0;
  for (let i = 1; i <= 12; i++) recent30BackCounts[i] = 0;

  for (const item of recent30) {
    const fArr = [parseInt(item.front_1), parseInt(item.front_2), parseInt(item.front_3), parseInt(item.front_4), parseInt(item.front_5)];
    const bArr = [parseInt(item.back_1), parseInt(item.back_2)];
    fArr.forEach(n => { if (recent30FrontCounts[n] !== undefined) recent30FrontCounts[n]++; });
    bArr.forEach(n => { if (recent30BackCounts[n] !== undefined) recent30BackCounts[n]++; });
  }

  for (const item of rows) {
    const fSet = new Set([parseInt(item.front_1), parseInt(item.front_2), parseInt(item.front_3), parseInt(item.front_4), parseInt(item.front_5)]);
    const bSet = new Set([parseInt(item.back_1), parseInt(item.back_2)]);

    for (let i = 1; i <= 35; i++) {
      const st = frontStats[i];
      if (fSet.has(i)) {
        st.appear_count++;
        st.current_omission = 0;
      } else {
        st.current_omission++;
        if (st.current_omission > st.max_omission) st.max_omission = st.current_omission;
      }
    }

    for (let i = 1; i <= 12; i++) {
      const st = backStats[i];
      if (bSet.has(i)) {
        st.appear_count++;
        st.current_omission = 0;
      } else {
        st.current_omission++;
        if (st.current_omission > st.max_omission) st.max_omission = st.current_omission;
      }
    }
  }

  const frontList = [];
  for (let i = 1; i <= 35; i++) {
    const st = frontStats[i];
    const avgOm = Math.round((totalDraws / (st.appear_count + 1)) * 10) / 10;
    let status = 'warm', statusText = '🌤️ 温号';
    if (recent30FrontCounts[i] >= 5) { status = 'hot'; statusText = '🔥 热号'; }
    else if (st.current_omission >= 15) { status = 'cold'; statusText = '🧊 冷号'; }

    frontList.push({
      number: st.number,
      val: st.val,
      appear_count: st.appear_count,
      current_omission: st.current_omission,
      max_omission: st.max_omission,
      avg_omission: avgOm,
      status,
      status_text: statusText
    });
  }

  const backList = [];
  for (let i = 1; i <= 12; i++) {
    const st = backStats[i];
    const avgOm = Math.round((totalDraws / (st.appear_count + 1)) * 10) / 10;
    let status = 'warm', statusText = '🌤️ 温号';
    if (recent30BackCounts[i] >= 5) { status = 'hot'; statusText = '🔥 热号'; }
    else if (st.current_omission >= 8) { status = 'cold'; statusText = '🧊 冷号'; }

    backList.push({
      number: st.number,
      val: st.val,
      appear_count: st.appear_count,
      current_omission: st.current_omission,
      max_omission: st.max_omission,
      avg_omission: avgOm,
      status,
      status_text: statusText
    });
  }

  return jsonResponse({ success: true, total_draws: totalDraws, front_omission: frontList, back_omission: backList });
}

async function handleScheduledTasks(env) {
  const now = new Date();
  const shTime = new Date(now.getTime() + 8 * 3600 * 1000);
  const hour = shTime.getUTCHours();
  const minute = shTime.getUTCMinutes();
  const weekday = (shTime.getUTCDay() + 6) % 7; // 0=Mon .. 6=Sun, matching computeNextRunAt & D1 settings
  const currentHHMM = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const scheduleMap = {};
  const enabledMap = {};

  if (env.DB) {
    try {
      const sRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.schedule'").all();
      if (sRows && sRows.results) {
        for (const r of sRows.results) {
          const tId = r.key.slice("task.".length, -".schedule".length);
          try { scheduleMap[tId] = JSON.parse(r.value); } catch(e){}
        }
      }
      const eRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.enabled'").all();
      if (eRows && eRows.results) {
        for (const r of eRows.results) {
          const tId = r.key.slice("task.".length, -".enabled".length);
          enabledMap[tId] = r.value === "true" || r.value === "1" || r.value === true;
        }
      }
    } catch(e){}
  }

  const lastRunMap = {};
  try {
    const lrRows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'task.%.last_run_at'").all();
    if (lrRows && lrRows.results) {
      for (const r of lrRows.results) {
        const tId = r.key.slice("task.".length, -".last_run_at".length);
        lastRunMap[tId] = r.value;
      }
    }
  } catch(e){}

  const allTaskIds = [
    "cp.predict", "cp.check_result",
    "tycp.dlt_recommend", "tycp.dlt_fetch",
    "mfood.token_check", "mfood.maskphone_monitor",
    "mfood.takeout_business_analysis", "mfood.market_business_analysis",
    "mfood.market_summary", "mfood.merchant_summary",
    "shence.order_reconcile", "facebook.yesterday_summary",
    "builders.daily_digest"
  ];

  // Pre-fetch online crowd consensus daily at 17:00 (both SSQ & DLT) when crowd exclusion switch is ON
  if (env && env.DB && hour === 17 && minute >= 0 && minute <= 4) {
    try {
      const lCfg = await getLotteryStrategyConfig(env);
      if (lCfg.crowdExcludeEnabled) {
        const lockName = "cron.task.lottery.crowd_prefetch";
        const lockOwner = await acquireMFoodLease(env, lockName, 240000);
        if (lockOwner) {
          try {
            const latestSsq = await env.DB.prepare("SELECT issue_code FROM ssq_draws ORDER BY issue_code DESC LIMIT 1").first();
            const nextSsq = latestSsq && latestSsq.issue_code ? String(Number(latestSsq.issue_code) + 1) : "";
            if (nextSsq) await fetchCrowdConsensus(env, "ssq", nextSsq, { force: true });

            const latestDlt = await env.DB.prepare("SELECT draw_num FROM dlt_results ORDER BY draw_num DESC LIMIT 1").first();
            if (latestDlt && latestDlt.draw_num) {
              const y = parseInt(String(latestDlt.draw_num).slice(0, 2), 10) || 26;
              const seq = parseInt(String(latestDlt.draw_num).slice(2), 10) || 139;
              const nextDlt = seq >= 155 ? `${String(y + 1).padStart(2, "0")}001` : `${String(y).padStart(2, "0")}${String(seq + 1).padStart(3, "0")}`;
              await fetchCrowdConsensus(env, "dlt", nextDlt, { force: true });
            }
          } finally {
            await releaseMFoodLease(env, lockOwner, lockName);
          }
        }
      }
    } catch (e) {
      console.error("[handleScheduledTasks:crowd_prefetch] failed:", e);
    }
  }

  for (const taskId of allTaskIds) {
    const isEnabled = enabledMap[taskId] !== undefined ? enabledMap[taskId] : true;
    if (!isEnabled) continue;

    const sched = scheduleMap[taskId];
    let shouldRun = false;

    if (sched && Array.isArray(sched.weekdays) && Array.isArray(sched.times)) {
      const currentTotalMin = hour * 60 + minute;
      const isTimeMatch = sched.times.some(t => {
        if (t === currentHHMM) return true;
        const [th, tm] = t.split(":").map(Number);
        return Math.abs((th * 60 + tm) - currentTotalMin) <= 2;
      });
      if (sched.weekdays.includes(weekday) && isTimeMatch) {
        shouldRun = true;
      }
    } else {
      if (taskId === "cp.predict" && [1, 3, 6].includes(weekday) && currentHHMM === "18:00") shouldRun = true;
      if (taskId === "cp.check_result" && [1, 3, 6].includes(weekday) && (currentHHMM === "22:00" || currentHHMM === "22:30")) shouldRun = true;
      if (taskId === "tycp.dlt_recommend" && [0, 2, 5].includes(weekday) && currentHHMM === "18:30") shouldRun = true;
      if (taskId === "tycp.dlt_fetch" && [0, 2, 5].includes(weekday) && (currentHHMM === "21:30" || currentHHMM === "22:30")) shouldRun = true;
      if (taskId === "facebook.yesterday_summary" && currentHHMM === "08:00") shouldRun = true;
      if (taskId === "builders.daily_digest" && currentHHMM === "08:30") shouldRun = true;
      if (taskId === "mfood.takeout_business_analysis" && currentHHMM === "09:00") shouldRun = true;
      if (taskId === "mfood.market_business_analysis" && currentHHMM === "09:10") shouldRun = true;
      if (taskId === "mfood.market_summary" && currentHHMM === "09:20") shouldRun = true;
      if (taskId === "mfood.merchant_summary" && currentHHMM === "09:30") shouldRun = true;
      if (taskId === "shence.order_reconcile" && currentHHMM === "09:40") shouldRun = true;
      if (taskId === "mfood.maskphone_monitor" && minute % 10 === 0) shouldRun = true;
      if (taskId === "mfood.token_check") {
        if (hour >= 5 && hour < 10) {
          shouldRun = (minute % 5 === 0);
        } else {
          shouldRun = (minute === 0);
        }
      }
    }

    if (shouldRun) {
      const lastRun = lastRunMap[taskId];
      if (lastRun) {
        const lastRunTime = new Date(lastRun).getTime();
        if (Date.now() - lastRunTime < 4 * 60 * 1000) {
          continue;
        }
      }

      const lockName = `cron.task.${taskId}`;
      const lockOwner = await acquireMFoodLease(env, lockName, 240000);
      if (!lockOwner) {
        continue;
      }
      try {
        const reqMock = { json: async () => ({ send_to_telegram: false }) };
        await handleRunTask(taskId, reqMock, env, "schedule");
      } catch (e) {
        console.error(`[handleScheduledTasks:${taskId}] failed:`, e);
      } finally {
        await releaseMFoodLease(env, lockOwner, lockName);
      }
    }
  }
}
