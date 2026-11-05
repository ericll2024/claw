#!/usr/bin/env node
/**
 * AI Builders 每日资讯抓取、双语生成与 Telegram 推送脚本
 * 数据源：https://github.com/zarazhangrui/follow-builders
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DB_PATH = path.resolve(__dirname, '../../data/traeclaw.sqlite3');
const REPORT_DIR = path.resolve(__dirname, '../../data/reports/builders');

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function translateText(text, db) {
  if (!text || !text.trim()) return '';
  const clean = text.replace(/https?:\/\/\S+/g, '').trim();
  if (!clean) return text;

  // If text already has substantial Chinese characters, keep it
  const zhChars = (clean.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latinWords = (clean.match(/[a-zA-Z]{3,}/g) || []).length;
  if (zhChars >= 4 && latinWords <= 1) {
    return clean;
  }

  // 1. Google Translate GTX
  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(clean.slice(0, 1200))}`;
    const res = await fetch(gUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(4000)
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const parts = [];
        for (const item of data[0]) {
          if (Array.isArray(item) && typeof item[0] === 'string') {
            parts.push(item[0]);
          }
        }
        const zh = parts.join('').trim();
        if (zh && zh.length > 0) return zh;
      }
    }
  } catch (e) {}

  // 2. Free translation fallback (MyMemory)
  try {
    const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean.slice(0, 320))}&langpair=en|zh-CN`, {
      signal: AbortSignal.timeout(3000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.responseData && data.responseData.translatedText) {
        const zh = data.responseData.translatedText.trim();
        if (zh && !zh.startsWith('MYMEMORY WARNING')) return zh;
      }
    }
  } catch (e) {}

  return clean;
}

function buildStandaloneReportHtml(opts) {
  const { dateStr, shareToken, baseUrl, stats, cards, pastDates } = opts;
  const total = stats.total || cards.length;
  const xCount = cards.filter(c => c.type === 'x').length;
  const pCount = cards.filter(c => c.type === 'podcast').length;
  const bCount = cards.filter(c => c.type === 'blog').length;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>AI Builders 每日精选资讯 - ${escapeHtml(dateStr)}</title>
  <style>
    :root {
      --bg: #0b0f19;
      --card-bg: #151c2c;
      --card-border: #232f48;
      --card-hover: #1b2438;
      --text: #f1f5f9;
      --text-muted: #94a3b8;
      --accent: #38bdf8;
      --accent-glow: rgba(56, 189, 248, 0.15);
      --accent-green: #34d399;
      --badge-bg: #1e293b;
      --trans-bg: rgba(56, 189, 248, 0.06);
      --trans-border: rgba(56, 189, 248, 0.2);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
      padding-bottom: 60px;
    }
    .header {
      position: sticky;
      top: 0;
      z-index: 100;
      background: rgba(11, 15, 25, 0.85);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border-bottom: 1px solid var(--card-border);
      padding: 14px 20px;
    }
    .header-inner {
      max-width: 900px;
      margin: 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-icon {
      width: 32px;
      height: 32px;
      background: linear-gradient(135deg, #38bdf8 0%, #3b82f6 100%);
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: bold;
      color: #fff;
      box-shadow: 0 0 16px var(--accent-glow);
    }
    .brand-title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #fff;
    }
    .brand-date {
      font-size: 12px;
      color: var(--text-muted);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .archive-select {
      background: var(--badge-bg);
      color: var(--text);
      border: 1px solid var(--card-border);
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
      outline: none;
    }
    .container {
      max-width: 900px;
      margin: 24px auto 0;
      padding: 0 16px;
    }
    .hero-summary {
      background: linear-gradient(135deg, rgba(30, 41, 59, 0.6) 0%, rgba(15, 23, 42, 0.8) 100%);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 18px 20px;
      margin-bottom: 24px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
    }
    .hero-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--accent);
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .hero-text {
      font-size: 14px;
      color: #cbd5e1;
      line-height: 1.6;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 20px;
    }
    .filters {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 4px;
    }
    .filter-btn {
      background: var(--badge-bg);
      color: var(--text-muted);
      border: 1px solid var(--card-border);
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.2s ease;
      white-space: nowrap;
    }
    .filter-btn:hover {
      color: #fff;
      border-color: #475569;
    }
    .filter-btn.active {
      background: #2563eb;
      color: #fff;
      border-color: #3b82f6;
    }
    .search-box {
      flex: 1;
      max-width: 260px;
      position: relative;
    }
    .search-input {
      width: 100%;
      background: var(--badge-bg);
      color: var(--text);
      border: 1px solid var(--card-border);
      padding: 7px 14px 7px 32px;
      border-radius: 20px;
      font-size: 13px;
      outline: none;
      transition: border-color 0.2s;
    }
    .search-input:focus {
      border-color: var(--accent);
    }
    .search-icon {
      position: absolute;
      left: 11px;
      top: 50%;
      transform: translateY(-50%);
      font-size: 12px;
      color: var(--text-muted);
      pointer-events: none;
    }
    .card-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .item-card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      padding: 20px;
      transition: transform 0.15s ease, border-color 0.15s ease;
    }
    .item-card:hover {
      border-color: #334155;
    }
    .card-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 12px;
    }
    .author-info {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .author-avatar {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: linear-gradient(135deg, #1e293b 0%, #334155 100%);
      border: 1px solid #475569;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 700;
      color: var(--accent);
      flex-shrink: 0;
    }
    .author-meta {
      display: flex;
      flex-direction: column;
    }
    .author-name-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .author-name {
      font-size: 15px;
      font-weight: 600;
      color: #fff;
    }
    .author-handle {
      font-size: 13px;
      color: var(--text-muted);
    }
    .author-bio {
      font-size: 11px;
      color: #64748b;
      margin-top: 2px;
      max-width: 500px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .source-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 6px;
      background: var(--badge-bg);
      color: var(--accent);
      border: 1px solid var(--card-border);
      flex-shrink: 0;
    }
    .content-box {
      margin-top: 10px;
    }
    .original-text {
      font-size: 14.5px;
      color: #e2e8f0;
      white-space: pre-wrap;
      word-break: break-word;
      line-height: 1.6;
    }
    .translated-box {
      margin-top: 12px;
      background: var(--trans-bg);
      border: 1px solid var(--trans-border);
      border-radius: 8px;
      padding: 12px 14px;
    }
    .trans-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--accent);
      display: flex;
      align-items: center;
      gap: 4px;
      margin-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .trans-text {
      font-size: 14px;
      color: #f1f5f9;
      line-height: 1.6;
    }
    .card-footer {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.05);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--text-muted);
    }
    .metrics {
      display: flex;
      gap: 12px;
    }
    .metric-item {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .source-link {
      color: var(--accent);
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-weight: 500;
    }
    .source-link:hover {
      text-decoration: underline;
    }
  </style>
</head>
<body>
  <header class="header">
    <div class="header-inner">
      <div class="brand">
        <div class="brand-icon">⚡️</div>
        <div>
          <div class="brand-title">AI Builders 每日资讯</div>
          <div class="brand-date">${escapeHtml(dateStr)} · 双语前沿跟踪</div>
        </div>
      </div>
      <div class="header-actions">
        <select class="archive-select" onchange="if(this.value) location.href=this.value">
          <option value="">📅 历史归档</option>
          ${pastDates.map(p => `
            <option value="${baseUrl}/reports/builders/${p.date}.html?token=${encodeURIComponent(p.token || shareToken)}" ${p.date === dateStr ? "selected" : ""}>
              ${p.date} ${p.date === dateStr ? "(今日)" : ""}
            </option>
          `).join("")}
        </select>
      </div>
    </div>
  </header>

  <main class="container">
    <section class="hero-summary">
      <div class="hero-title">
        <span>📌</span>
        <span>今日核心看点与动态综述</span>
      </div>
      <div class="hero-text">
        今日追踪了全球 <strong>${stats.builders || 17}</strong> 位核心 AI 开发者与研究团队，共收录 <strong>${stats.tweets || 0}</strong> 条推文${stats.podcasts ? `及 <strong>${stats.podcasts}</strong> 期深度播客` : ""}。聚焦前沿模型发布、开源 Agent 体系架构与行业独角兽成长路径。
      </div>
    </section>

    <div class="controls">
      <div class="filters">
        <button class="filter-btn active" data-filter="all">全部动态 (${total})</button>
        <button class="filter-btn" data-filter="x">𝕏 推文 (${xCount})</button>
        ${pCount ? `<button class="filter-btn" data-filter="podcast">🎙 深度播客 (${pCount})</button>` : ''}
        ${bCount ? `<button class="filter-btn" data-filter="blog">📝 博客 (${bCount})</button>` : ''}
      </div>
      <div class="search-box">
        <span class="search-icon">🔍</span>
        <input type="text" class="search-input" placeholder="搜索作者、内容或关键词..." id="searchInput">
      </div>
    </div>

    <div class="card-list" id="cardList">
      ${cards.map(c => `
        <article class="item-card" data-type="${c.type}">
          <div class="card-header">
            <div class="author-info">
              <div class="author-avatar">${(c.author || "A")[0].toUpperCase()}</div>
              <div class="author-meta">
                <div class="author-name-row">
                  <span class="author-name">${escapeHtml(c.author)}</span>
                  ${c.handle ? `<span class="author-handle">@${escapeHtml(c.handle)}</span>` : ""}
                </div>
                ${c.bio ? `<div class="author-bio" title="${escapeHtml(c.bio)}">${escapeHtml(c.bio)}</div>` : ""}
              </div>
            </div>
            <div class="source-badge">
              ${c.type === "podcast" ? "🎙 播客" : (c.type === "blog" ? "📝 博客" : "𝕏 推文")}
            </div>
          </div>

          <div class="content-box">
            ${c.title ? `<div style="font-weight:600; font-size:15px; margin-bottom:6px; color:#fff;">${escapeHtml(c.title)}</div>` : ""}
            <div class="original-text">${escapeHtml(c.originalText)}</div>
            
            ${c.translatedText ? `
              <div class="translated-box">
                <div class="trans-label">
                  <span>🇨🇳</span>
                  <span>中文翻译与核心观点</span>
                </div>
                <div class="trans-text">${escapeHtml(c.translatedText)}</div>
              </div>
            ` : ""}
          </div>

          <div class="card-footer">
            <div class="metrics">
              ${c.type === "x" ? `
                <span class="metric-item">❤️ ${c.likes || 0}</span>
                <span class="metric-item">💬 ${c.replies || 0}</span>
                <span class="metric-item">🔁 ${c.retweets || 0}</span>
              ` : `
                <span>发布于：${escapeHtml((c.publishedAt || "").slice(0, 10))}</span>
              `}
            </div>
            ${c.url ? `
              <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" class="source-link">
                查看原内容 ↗
              </a>
            ` : ""}
          </div>
        </article>
      `).join("")}
    </div>
  </main>

  <script>
    const filterBtns = document.querySelectorAll(".filter-btn");
    const cards = document.querySelectorAll(".item-card");
    const searchInput = document.getElementById("searchInput");

    let currentFilter = "all";
    let searchQuery = "";

    function applyFilter() {
      cards.forEach(card => {
        const type = card.getAttribute("data-type");
        const text = card.textContent.toLowerCase();
        const matchesFilter = currentFilter === "all" || type === currentFilter;
        const matchesSearch = !searchQuery || text.includes(searchQuery);
        card.style.display = (matchesFilter && matchesSearch) ? "" : "none";
      });
    }

    filterBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        filterBtns.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentFilter = btn.getAttribute("data-filter");
        applyFilter();
      });
    });

    searchInput.addEventListener("input", (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      applyFilter();
    });
  </script>
</body>
</html>`;
}

async function run() {
  console.log('--- Starting AI Builders Daily Digest ---');
  const now = new Date();
  const shTime = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
  const dateStr = shTime.toISOString().slice(0, 10);

  const fetchSafeJson = async (url) => {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'TraeClaw/1.0' }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      return null;
    }
  };

  const [xDataRaw, pDataRaw, bDataRaw] = await Promise.all([
    fetchSafeJson('https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-x.json'),
    fetchSafeJson('https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-podcasts.json'),
    fetchSafeJson('https://raw.githubusercontent.com/zarazhangrui/follow-builders/main/feed-blogs.json')
  ]);

  const xData = xDataRaw || { x: [], stats: {} };
  const pData = pDataRaw || { podcasts: [], stats: {} };
  const bData = bDataRaw || { blogs: [], stats: {} };

  const tweets = [];
  for (const b of (xData.x || [])) {
    for (const t of (b.tweets || [])) {
      tweets.push({
        builder: b.name || 'AI Builder',
        handle: b.handle || '',
        bio: b.bio || '',
        ...t
      });
    }
  }

  tweets.sort((a, b) => ((b.likes||0) + (b.replies||0)*2 + (b.retweets||0)*3) - ((a.likes||0) + (a.replies||0)*2 + (a.retweets||0)*3));

  const translatedTweets = [];
  const topLimit = Math.min(16, tweets.length);
  for (let i = 0; i < topLimit; i += 4) {
    const slice = tweets.slice(i, i + 4);
    const zhArr = await Promise.all(slice.map(t => translateText(t.text)));
    slice.forEach((t, idx) => {
      translatedTweets.push({
        type: 'x',
        author: t.builder,
        handle: t.handle,
        bio: t.bio,
        createdAt: t.createdAt,
        originalText: t.text,
        translatedText: zhArr[idx] || t.text,
        url: t.url,
        likes: t.likes || 0,
        replies: t.replies || 0,
        retweets: t.retweets || 0
      });
    });
  }

  for (let i = topLimit; i < tweets.length; i++) {
    const t = tweets[i];
    translatedTweets.push({
      type: 'x',
      author: t.builder,
      handle: t.handle,
      bio: t.bio,
      createdAt: t.createdAt,
      originalText: t.text,
      translatedText: t.text,
      url: t.url,
      likes: t.likes || 0,
      replies: t.replies || 0,
      retweets: t.retweets || 0
    });
  }

  const podcastItems = [];
  for (const p of (pData.podcasts || [])) {
    const zhTitle = await translateText(p.title);
    const excerpt = (p.transcript || '').slice(0, 350).replace(/\n+/g, ' ');
    const zhExcerpt = await translateText(excerpt);
    podcastItems.push({
      type: 'podcast',
      author: p.name || 'AI Podcast',
      title: p.title,
      zhTitle: zhTitle || p.title,
      publishedAt: p.publishedAt,
      url: p.url,
      originalText: excerpt,
      translatedText: zhExcerpt || excerpt
    });
  }

  const allCards = [...podcastItems, ...translatedTweets];
  const crypto = require('crypto');
  const shareToken = crypto.randomBytes(16).toString('hex');
  const baseUrl = 'https://claw.mftbrp.top';
  const reportTitle = `AI Builders 每日精选资讯 (${dateStr})`;

  const htmlContent = buildStandaloneReportHtml({
    dateStr,
    shareToken,
    baseUrl,
    stats: {
      builders: xData.stats?.xBuilders || 17,
      tweets: tweets.length,
      podcasts: podcastItems.length,
      blogs: 0,
      total: allCards.length
    },
    cards: allCards,
    pastDates: [{ date: dateStr, title: reportTitle }]
  });

  // Save to file system
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const filePath = path.join(REPORT_DIR, `${dateStr}.html`);
  fs.writeFileSync(filePath, htmlContent, 'utf-8');
  console.log(`Saved report to ${filePath}`);

  // Save to SQLite via python
  if (fs.existsSync(DB_PATH)) {
    const top1 = translatedTweets[0];
    const top2 = translatedTweets[1];
    const topPod = podcastItems[0];

    let summaryText = `⚡️【AI Builders 每日资讯】${dateStr}\n\n`;
    summaryText += `📊 今日收录：${xData.stats?.xBuilders || 17} 位顶尖开发者，${tweets.length} 条动态${podcastItems.length ? `与 ${podcastItems.length} 期深度播客` : ''}。\n\n`;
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
    summaryText += `\n📖 查看完整双语报告（附原文+精译）：\n${baseUrl}/reports/builders/${dateStr}.html?token=${shareToken}`;

    const pyCode = `
import sqlite3, sys
conn = sqlite3.connect('${DB_PATH}')
c = conn.cursor()
c.execute('''CREATE TABLE IF NOT EXISTS builder_reports (
  date TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  html_content TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL
)''')
html = open('${filePath}', 'r', encoding='utf-8').read()
summary = sys.stdin.read()
c.execute('INSERT OR REPLACE INTO builder_reports (date, title, summary, html_content, token, created_at) VALUES (?, ?, ?, ?, ?, datetime("now"))',
  ('${dateStr}', '${reportTitle.replace(/'/g, "''")}', summary, html, '${shareToken}'))
conn.commit()
conn.close()
print("Stored report in SQLite builder_reports table.")
`;
    const res = spawnSync('python3', ['-c', pyCode], { input: summaryText, encoding: 'utf-8' });
    if (res.error) console.error('Python error:', res.error);
    else console.log(res.stdout);
  }
}

if (require.main === module) {
  run().catch(console.error);
}

module.exports = { run };
