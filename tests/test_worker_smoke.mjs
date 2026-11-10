import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_DIR = path.resolve(__dirname, "..");

function createSqliteD1Bridge(dbPath) {
  const pyCode = `
import json, sqlite3, sys
conn = sqlite3.connect(${JSON.stringify(dbPath)})
conn.row_factory = sqlite3.Row
for line in sys.stdin:
    req = json.loads(line)
    try:
        cur = conn.execute(req["sql"], req.get("params", []))
        if req["mode"] == "all":
            rows = [dict(r) for r in cur.fetchall()]
            out = {"ok": True, "results": rows}
        elif req["mode"] == "first":
            r = cur.fetchone()
            out = {"ok": True, "result": dict(r) if r else None}
        else:
            conn.commit()
            out = {"ok": True, "meta": {"changes": cur.rowcount}}
    except Exception as e:
        out = {"ok": False, "error": str(e)}
    sys.stdout.write(json.dumps(out) + "\\n")
    sys.stdout.flush()
`;
  const proc = spawn("python3", ["-u", "-c", pyCode], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const queue = [];
  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      const pending = queue.shift();
      if (pending) {
        const msg = JSON.parse(line);
        if (msg.ok) pending.resolve(msg);
        else pending.reject(new Error(msg.error));
      }
    }
  });

  function exec(mode, sql, params) {
    return new Promise((resolve, reject) => {
      queue.push({ resolve, reject });
      proc.stdin.write(JSON.stringify({ mode, sql, params }) + "\n");
    });
  }

  const db = {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async all() {
          const r = await exec("all", sql, bound);
          return { results: r.results };
        },
        async first() {
          const r = await exec("first", sql, bound);
          return r.result;
        },
        async run() {
          return exec("run", sql, bound);
        }
      };
      return stmt;
    },
    close() {
      proc.kill();
    }
  };
  return db;
}

function setupTempDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "traeclaw-smoke-"));
  const dbPath = path.join(tmpDir, "test.sqlite3");
  const realDb = path.join(CODE_DIR, "data", "traeclaw.sqlite3");
  const initPy = `
import sqlite3
conn = sqlite3.connect(${JSON.stringify(dbPath)})
schema = open(${JSON.stringify(path.join(CODE_DIR, "d1_schema.sql"))}, encoding="utf-8").read()
conn.executescript(schema)
src = sqlite3.connect(${JSON.stringify(realDb)})
for r in src.execute("SELECT * FROM ssq_draws ORDER BY issue_code DESC LIMIT 200").fetchall():
    conn.execute("INSERT INTO ssq_draws VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", r)
for r in src.execute("SELECT draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2, raw_result FROM dlt_results ORDER BY draw_num DESC LIMIT 200").fetchall():
    conn.execute("INSERT INTO dlt_results (draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2, raw_result) VALUES (?,?,?,?,?,?,?,?,?,?)", r)
conn.execute("INSERT OR REPLACE INTO settings (key, value, is_secret, updated_at) VALUES ('login.username', 'llzh', 0, datetime('now'))")
conn.execute("INSERT OR REPLACE INTO settings (key, value, is_secret, updated_at) VALUES ('login.password_plain', 'TestPass!123', 1, datetime('now'))")
conn.execute("INSERT OR REPLACE INTO settings (key, value, is_secret, updated_at) VALUES ('builders.trigger_token', 'trig_secret_999', 1, datetime('now'))")
conn.execute("INSERT OR REPLACE INTO builder_reports (date, title, summary, html_content, token, created_at) VALUES ('2026-11-05', 't', 's', '<html></html>', 'view_only_token_123', datetime('now'))")
conn.commit()
`;
  return new Promise((resolve, reject) => {
    const p = spawn("python3", ["-c", initPy]);
    let err = "";
    p.stderr.on("data", (d) => (err += d.toString()));
    p.on("exit", (code) => {
      if (code !== 0) reject(new Error(err));
      else resolve({ tmpDir, dbPath, db: createSqliteD1Bridge(dbPath) });
    });
  });
}

test("Worker smoke test: P0/P1/P2 fixes & lottery predictions", async () => {
  const { tmpDir, db } = await setupTempDb();
  const env = {
    DB: db,
    INTERNAL_AI_TOKEN: "smoke_internal_token_abc",
    MFOOD_CA_SECRET: "smoke_mfood_secret",
    AI: {
      async run() {
        return { response: "中文测试翻译", translated_text: "中文测试翻译" };
      }
    }
  };

  const origFetch = globalThis.fetch;
  try {
    // 1. Auth & internal/debug/builder endpoint checks
    const unauthDebug = await worker.fetch(new Request("https://claw.mftbrp.top/api/debug/translate?q=hi"), env);
    assert.equal(unauthDebug.status, 401);

    const badInternal = await worker.fetch(
      new Request("https://traeclaw.liulongeric.workers.dev/api/internal/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Internal-Token": "tc_internal_ai_bridge_v1" },
        body: JSON.stringify({ texts: ["hello world"] })
      }),
      env
    );
    assert.equal(badInternal.status, 401);

    const okInternal = await worker.fetch(
      new Request("https://traeclaw.liulongeric.workers.dev/api/internal/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Internal-Token": "smoke_internal_token_abc" },
        body: JSON.stringify({ texts: ["hello world"] })
      }),
      env
    );
    assert.equal(okInternal.status, 200);
    const internalJson = await okInternal.json();
    assert.equal(internalJson.translations[0], "中文测试翻译");

    const getDigestRun = await worker.fetch(new Request("https://claw.mftbrp.top/api/builders/digest/run?token=view_only_token_123"), env);
    assert.equal(getDigestRun.status, 405);

    const viewTokenDigest = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/builders/digest/run?token=view_only_token_123", { method: "POST" }),
      env
    );
    assert.equal(viewTokenDigest.status, 401);

    const badReport = await worker.fetch(new Request("https://claw.mftbrp.top/reports/builders/2026-11-05.html?token=wrong"), env);
    assert.equal(badReport.status, 401);
    assert.equal(badReport.headers.get("X-Content-Type-Options"), "nosniff");

    const okReport = await worker.fetch(new Request("https://claw.mftbrp.top/reports/builders/2026-11-05.html?token=view_only_token_123"), env);
    assert.equal(okReport.status, 200);
    assert.equal(okReport.headers.get("X-Frame-Options"), "DENY");

    // 2. Login session creation + CSRF origin check
    const capResp = await worker.fetch(new Request("https://claw.mftbrp.top/api/captcha", { headers: { "CF-Connecting-IP": "1.2.3.4" } }), env);
    const capJson = await capResp.json();
    const codeMatch = capJson.captcha_svg.match(/>(\d{4})</);
    assert.ok(codeMatch);

    const loginResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", "CF-Connecting-IP": "1.2.3.4" },
        body: JSON.stringify({ username: "llzh", password: "TestPass!123", captcha_id: capJson.captcha_id, captcha_code: codeMatch[1] })
      }),
      env
    );
    assert.equal(loginResp.status, 200);
    const setCookie = loginResp.headers.get("Set-Cookie") || "";
    assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/);
    const sessionToken = decodeURIComponent(setCookie.match(/token=([^;]+)/)[1]);

    // Check auth_sessions has row & concurrent login doesn't clobber session 1 (M1)
    const cap2 = await (await worker.fetch(new Request("https://claw.mftbrp.top/api/captcha", { headers: { "CF-Connecting-IP": "1.2.3.5" } }), env)).json();
    const code2 = cap2.captcha_svg.match(/>(\d{4})</)[1];
    const login2 = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", "CF-Connecting-IP": "1.2.3.5" },
        body: JSON.stringify({ username: "llzh", password: "TestPass!123", captcha_id: cap2.captcha_id, captcha_code: code2 })
      }),
      env
    );
    assert.equal(login2.status, 200);
    const sessRows = await db.prepare("SELECT count(*) as c FROM auth_sessions").first();
    assert.equal(sessRows.c, 2);

    // Trigger builders digest with dedicated X-Trigger-Token & verify XSS escaping (H3 + M3)
    globalThis.fetch = async (url) => {
      if (String(url).includes("feed-x.json")) {
        return new Response(JSON.stringify({ x: [{ name: "<img src=x onerror=alert(1)>", handle: "xss", tweets: [{ text: "hello", url: "javascript:alert(1)" }] }], stats: { xBuilders: 1 } }), { status: 200 });
      }
      if (String(url).includes("feed-podcasts.json")) return new Response(JSON.stringify({ podcasts: [] }), { status: 200 });
      if (String(url).includes("feed-blogs.json")) return new Response(JSON.stringify({ blogs: [] }), { status: 200 });
      return new Response("", { status: 404 });
    };
    const trigResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/builders/digest/run", {
        method: "POST",
        headers: { "X-Trigger-Token": "trig_secret_999" }
      }),
      env
    );
    assert.equal(trigResp.status, 200);
    const trigJson = await trigResp.json();
    assert.equal(trigJson.ok, true);
    const repCheck = await worker.fetch(new Request(`https://claw.mftbrp.top/reports/builders/${trigJson.date}.html?token=${trigJson.token}`), env);
    assert.equal(repCheck.status, 200);
    const repHtml = await repCheck.text();
    assert.equal(repHtml.includes("<img src=x onerror=alert(1)>"), false);
    assert.equal(repHtml.includes('href="javascript:alert(1)"'), false);
    globalThis.fetch = origFetch;

    // Cross-origin POST with session cookie must be rejected with 403
    const csrfResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/tasks/tycp.dlt_recommend/run", {
        method: "POST",
        headers: { Origin: "https://evil.example", Cookie: `token=${encodeURIComponent(sessionToken)}` }
      }),
      env
    );
    assert.equal(csrfResp.status, 403);

    // 3. Authenticated DLT Recommend (verifies cpOm g++ fix + invariants)
    const dltResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/tasks/tycp.dlt_recommend/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", Cookie: `token=${encodeURIComponent(sessionToken)}` },
        body: JSON.stringify({ send_to_telegram: false })
      }),
      env
    );
    assert.equal(dltResp.status, 200);
    const dltJson = await dltResp.json();
    assert.equal(dltJson.ok, true);
    assert.match(dltJson.summary_text, /v9\.0数据自适应动态调参/);
    const latestDltPlan = await db.prepare("SELECT version, strategy_model, main_front, main_back, front_secondary FROM dlt_plans ORDER BY id DESC LIMIT 1").first();
    assert.equal(latestDltPlan.version, "v9.0");
    assert.equal(latestDltPlan.strategy_model, "dlt-v9.0-adaptive");
    const f11 = latestDltPlan.front_secondary.split(",");
    const back2 = latestDltPlan.main_back.split(" ");
    assert.equal(new Set(f11).size, 11);
    assert.equal(back2.some((b) => f11.includes(b)), false);

    // 4. Authenticated SSQ Predict
    const ssqResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/tasks/cp.predict/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", Cookie: `token=${encodeURIComponent(sessionToken)}` },
        body: JSON.stringify({ send_to_telegram: false })
      }),
      env
    );
    assert.equal(ssqResp.status, 200);
    const ssqJson = await ssqResp.json();
    assert.equal(ssqJson.ok, true);
    assert.match(ssqJson.summary_text, /v9\.0数据自适应动态调参/);

    // 5. Secret filtering in /api/settings/builders
    const settingsResp = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/settings/builders", {
        headers: { Cookie: `token=${encodeURIComponent(sessionToken)}` }
      }),
      env
    );
    const settingsJson = await settingsResp.json();
    assert.equal(settingsJson.settings["builders.trigger_token"], undefined);

    // 6. Upstream corrupt lottery data rejected cleanly (M5)
    globalThis.fetch = async (url) => {
      if (String(url).includes("cwl.gov.cn")) {
        return new Response(JSON.stringify({ result: [{ code: "999999", date: "2026-11-10", red: "01,01,03,04,05,99", blue: "20" }] }), { status: 200 });
      }
      if (String(url).includes("sporttery.cn")) {
        return new Response(JSON.stringify({ value: { list: [{ lotteryDrawNum: "99999", lotteryDrawTime: "2026-11-10", lotteryDrawResult: "01 01 03 04 05 01 13" }] } }), { status: 200 });
      }
      return new Response("", { status: 500 });
    };
    const badSsq = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/ssq/fetch-latest", {
        method: "POST",
        headers: { Origin: "https://claw.mftbrp.top", Cookie: `token=${encodeURIComponent(sessionToken)}` }
      }),
      env
    );
    const badSsqJson = await badSsq.json();
    assert.equal(badSsqJson.success, false);
    assert.match(badSsqJson.message, /异常数据未通过格式校验/);

    const badDlt = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/dlt/fetch-latest", {
        method: "POST",
        headers: { Origin: "https://claw.mftbrp.top", Cookie: `token=${encodeURIComponent(sessionToken)}` }
      }),
      env
    );
    const badDltJson = await badDlt.json();
    assert.equal(badDltJson.success, false);
    assert.match(badDltJson.message, /异常数据未通过格式校验/);

    // 7. Captcha rate limit (21 requests -> 429) & Login brute force backoff (5 failures -> 429)
    for (let i = 0; i < 20; i++) {
      const r = await worker.fetch(new Request("https://claw.mftbrp.top/api/captcha", { headers: { "CF-Connecting-IP": "9.9.9.9" } }), env);
      assert.equal(r.status, 200);
    }
    const capBlocked = await worker.fetch(new Request("https://claw.mftbrp.top/api/captcha", { headers: { "CF-Connecting-IP": "9.9.9.9" } }), env);
    assert.equal(capBlocked.status, 429);

    for (let i = 0; i < 5; i++) {
      await worker.fetch(
        new Request("https://claw.mftbrp.top/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", "CF-Connecting-IP": "8.8.8.8" },
          body: JSON.stringify({ username: "llzh", password: "wrong", captcha_id: "bad", captcha_code: "0000" })
        }),
        env
      );
    }
    const loginLocked = await worker.fetch(
      new Request("https://claw.mftbrp.top/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://claw.mftbrp.top", "CF-Connecting-IP": "8.8.8.8" },
        body: JSON.stringify({ username: "llzh", password: "wrong", captcha_id: "bad", captcha_code: "0000" })
      }),
      env
    );
    assert.equal(loginLocked.status, 429);
  } finally {
    globalThis.fetch = origFetch;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
