// --------------------------------------------------------------------------
// TraeClaw Web App Core Engine (Vben / Apple Standard UI)
// --------------------------------------------------------------------------

const agentsList = document.querySelector("#agentsList");
const agentDetail = document.querySelector("#agentDetail");
const agentCount = document.querySelector("#agentCount");
const refreshBtn = document.querySelector("#refreshBtn");
const sidebarToggleBtn = document.querySelector("#sidebarToggleBtn");
const layoutContainer = document.querySelector(".layout");
const telegramListenerStatus = document.querySelector("#telegramListenerStatus");

const scheduleModal = document.querySelector("#scheduleModal");
const scheduleModalBody = document.querySelector("#scheduleModalBody");
const scheduleModalTitle = document.querySelector("#scheduleModalTitle");
const closeScheduleModalBtn = document.querySelector("#closeScheduleModalBtn");

const workflowModal = document.querySelector("#workflowModal");
const workflowModalBody = document.querySelector("#workflowModalBody");
const workflowModalTitle = document.querySelector("#workflowModalTitle");
const closeWorkflowModalBtn = document.querySelector("#closeWorkflowModalBtn");

const alertModal = document.querySelector("#alertModal");
const alertModalBody = document.querySelector("#alertModalBody");
const closeAlertModalBtn = document.querySelector("#closeAlertModalBtn");

const runLogModal = document.querySelector("#runLogModal");
const runLogModalBody = document.querySelector("#runLogModalBody");
const runLogModalTitle = document.querySelector("#runLogModalTitle");
const closeRunLogModalBtn = document.querySelector("#closeRunLogModalBtn");

const configModal = document.querySelector("#configModal");
const configTextarea = document.querySelector("#configTextarea");
const configForm = document.querySelector("#configForm");
const closeConfigModalBtn = document.querySelector("#closeConfigModalBtn");
const cancelConfigBtn = document.querySelector("#cancelConfigBtn");
const saveConfigBtn = document.querySelector("#saveConfigBtn");
const toolSelectContainer = document.querySelector("#toolSelectContainer");
const taskToolSelect = document.querySelector("#taskToolSelect");
let activeConfigTaskId = null;

const runConfirmModal = document.querySelector("#runConfirmModal");
const closeRunConfirmModalBtn = document.querySelector("#closeRunConfirmModalBtn");
const cancelRunBtn = document.querySelector("#cancelRunBtn");
const confirmRunBtn = document.querySelector("#confirmRunBtn");
const runSendToTelegram = document.querySelector("#runSendToTelegram");

let pendingRunTaskId = null;
let pendingRunButton = null;

const searchToggleBtn = document.querySelector("#searchToggleBtn");
const searchBarWrap = document.querySelector("#searchBarWrap");
const searchInput = document.querySelector("#searchInput");
let searchQuery = "";
let selectedRunFilterTaskId = "all";
let selectedRunFilterStatus = "all";

const taskWorkflows = {
  "cp.predict": [
    { title: "加載歷史數據", detail: "連接 D1 數據庫讀取雙色球最新期號，並將歷史開獎紅球、藍球號碼載入內存。" },
    { title: "運行預測算法", detail: "基於歷史開獎數據，運用概率算法及過濾規則計算下一期推薦號碼方案。" },
    { title: "生成推薦方案", detail: "整理評分最高的雙色球推薦號碼方案。" },
    { title: "保存預測結果", detail: "將預測推薦結果持久化，供開獎後結算核實。" }
  ],
  "cp.check_result": [
    { title: "拉取最新開獎", detail: "請求官方/權威彩票數據源，拉取最新一期開獎號碼。" },
    { title: "寫入開獎歷史", detail: "將最新開獎記錄同步至 D1 數據庫。" },
    { title: "讀取預測方案", detail: "查詢之前為該期生成的預測方案。" },
    { title: "結算與復盤", detail: "比對預測與開獎號碼，計算中獎情況並生成播報。" }
  ],
  "tycp.dlt_recommend": [
    { title: "生成預算組合", detail: "通過過濾規則及頻率推薦出多組複式票組合號碼方案。" },
    { title: "保存推薦方案", detail: "將方案明細持久化到數據庫。" }
  ],
  "tycp.dlt_fetch": [
    { title: "拉取最新開獎", detail: "增量更新體彩大樂透最新開獎結果。" },
    { title: "比對結算復盤", detail: "查詢之前預測方案，計算中獎注數及金額並輸出報告。" }
  ],
  "mfood.maskphone_monitor": [
    { title: "讀取登入 Token", detail: "讀取全局配置 Token，檢測隱私號使用配額與警戒閾值。" },
    { title: "訪問隱私號 API", detail: "請求 mFood 隱私號監控接口抓取當日使用詳情。" },
    { title: "監測使用限額", detail: "計算已用隱私號佔配額比例，超過 80% 即觸發警報。" },
    { title: "推送報警消息", detail: "格式化異常報警消息並發送 Telegram 通知。" }
  ],
  "shence.order_reconcile": [
    { title: "配置時間區間", detail: "獲取昨日全天時間戳區間。" },
    { title: "運行神策 SQL", detail: "查詢昨日神策埋點訂單支付與退款總額。" },
    { title: "獲取 mFood 賬單", detail: "登入 mFood 商家後台拉取真實訂單流水。" },
    { title: "雙端比對及報警", detail: "雙端覈算差值，如異常超出限額即發送 TG 播報。" }
  ],
  "facebook.yesterday_summary": [
    { title: "讀取監測群組", detail: "加載待監控 Facebook 群組列表與最後檢查時間戳。" },
    { title: "連接瀏覽器內核", detail: "通過自動化內核訪問群組頁面加載最新貼文。" },
    { title: "內容摘要與通知", detail: "過濾去重並提取新貼主題與摘要，生成日報推送。" }
  ]
};

let agents = [];
let selectedAgentId = "";
let selectedDetailTab = "runs";
let runLimitMode = "10";
let customRunLimit = "25";
let runsCache = {};
let editingAlias = false;
let loadingRunsKey = "";
let runsOffset = 0;
const weekdayLabels = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];

function findTask(taskId) {
  for (const agent of agents) {
    const t = (agent.tasks || []).find(x => x.id === taskId);
    if (t) return t;
  }
  return null;
}

async function api(path, options = {}) {
  const token = localStorage.getItem("traeclaw_token");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { "Authorization": `Bearer ${token}` } : {}),
    ...options.headers,
  };
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  if (response.status === 401) {
    localStorage.removeItem("traeclaw_token");
    window.location.href = "/login.html";
    return new Promise(() => {});
  }
  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch (_) {
    if (responseText.trim().startsWith("<")) {
      if (response.status === 401 || response.status === 403 || responseText.includes("login")) {
        window.location.href = "/login.html";
        return new Promise(() => {});
      }
      throw new Error(`伺服器回應異常 (HTTP ${response.status})`);
    }
    throw new Error(response.ok ? "API 回應格式錯誤" : `API 請求失敗（HTTP ${response.status}）`);
  }
  if (!response.ok) {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

// --------------------------------------------------------------------------
// Standard Vben / Ant Design Pagination Builder (Image 2 standard)
// --------------------------------------------------------------------------
function buildPaginationHTML({
  total,
  currentPage,
  pageSize,
  pageSizeOptions = [10, 20, 50, 100],
  dataPrefix,
  unit = "項"
}) {
  const isAll = pageSize === "all";
  const sizeNum = isAll ? total : Number(pageSize) || 10;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(total / sizeNum));
  const cur = Math.min(Math.max(1, currentPage), totalPages);

  const pages = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    if (cur <= 4) {
      for (let i = 1; i <= 5; i++) pages.push(i);
      pages.push("...");
      pages.push(totalPages);
    } else if (cur >= totalPages - 3) {
      pages.push(1);
      pages.push("...");
      for (let i = totalPages - 4; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      pages.push("...");
      pages.push(cur - 1);
      pages.push(cur);
      pages.push(cur + 1);
      pages.push("...");
      pages.push(totalPages);
    }
  }

  const pageButtonsHtml = pages.map(p => {
    if (p === "...") {
      return `<span class="pagination-ellipsis">•••</span>`;
    }
    const isActive = p === cur;
    return `<button type="button" class="pagination-num-btn${isActive ? " active" : ""}" data-${dataPrefix}-goto-page="${p}">${p}</button>`;
  }).join("");

  return `
    <div class="vben-pagination" data-pagination-prefix="${dataPrefix}">
      <span class="pagination-total">共 ${total} ${unit}</span>
      <div class="pagination-size-select-wrap">
        <select class="pagination-size-select" data-${dataPrefix}-size-select>
          ${pageSizeOptions.map(opt => {
            const val = opt.value !== undefined ? opt.value : opt;
            const label = opt.label !== undefined ? opt.label : `${val}${unit}/頁`;
            const selected = String(pageSize) === String(val);
            return `<option value="${val}"${selected ? " selected" : ""}>${label}</option>`;
          }).join("")}
        </select>
      </div>
      <button type="button" class="pagination-nav-btn" data-${dataPrefix}-page-nav="prev" ${cur <= 1 ? "disabled" : ""} title="上一頁">
        <i class="ti ti-chevron-left"></i>
      </button>
      <div class="pagination-pages-wrap">
        ${pageButtonsHtml}
      </div>
      <button type="button" class="pagination-nav-btn" data-${dataPrefix}-page-nav="next" ${cur >= totalPages ? "disabled" : ""} title="下一頁">
        <i class="ti ti-chevron-right"></i>
      </button>
      <div class="pagination-jumper">
        <span>前往</span>
        <input type="number" min="1" max="${totalPages}" value="${cur}" class="pagination-jumper-input" data-${dataPrefix}-jump-input>
        <span>頁</span>
      </div>
    </div>
  `;
}

async function loadTelegramListenerStatus() {
  if (!telegramListenerStatus) return;
  try {
    const payload = await api("/api/telegram/listener");
    const listener = payload.listener || {};
    if (listener.running) {
      telegramListenerStatus.textContent = "Telegram 監聽中";
      telegramListenerStatus.className = "badge success";
    } else if (listener.enabled) {
      telegramListenerStatus.textContent = "Telegram 待啟動";
      telegramListenerStatus.className = "badge running";
    } else {
      telegramListenerStatus.textContent = "Telegram 未監聽";
      telegramListenerStatus.className = "badge";
    }
  } catch (error) {
    telegramListenerStatus.textContent = "Telegram 狀態異常";
    telegramListenerStatus.className = "badge failed";
  }
}

function statusBadge(status, enabled = true) {
  if (!enabled) return `<span class="badge disabled">未啟用</span>`;
  if (!status) return `<span class="badge">未運行</span>`;
  const label = status === "success" ? "成功" : status === "failed" ? "失敗" : status === "pending" ? "待運行" : status === "running" ? "運行中" : status;
  return `<span class="badge ${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}

function formatDate(value) {
  if (!value) return "無";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatSyncTime(val) {
  if (!val) return "無";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).replace(/\//g, "-");
}

function renderAgents() {
  const filtered = agents.filter((agent) => {
    if (!searchQuery) return true;
    const nameMatch = agent.name.toLowerCase().includes(searchQuery);
    const descMatch = (agent.description || "").toLowerCase().includes(searchQuery);
    const folderMatch = agent.folder.toLowerCase().includes(searchQuery);
    return nameMatch || descMatch || folderMatch;
  });

  if (agentCount) agentCount.textContent = `${filtered.length} 個任務`;

  const sidebarTaskNavItems = document.querySelector("#sidebarTaskNavItems");
  if (sidebarTaskNavItems) {
    sidebarTaskNavItems.innerHTML = filtered.map(agent => `
      <button class="nav-task-item-btn${agent.id === selectedAgentId ? " active" : ""}" data-agent-id="${escapeHtml(agent.id)}" type="button">
        <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(agent.name || agent.id)}</span>
        <span style="font-size: 11px; opacity: 0.7;">${escapeHtml(agent.task_count)}</span>
      </button>
    `).join("");
  }

  if (!agentsList) return;
  agentsList.innerHTML = "";

  if (filtered.length === 0) {
    agentsList.innerHTML = `<div class="empty">無匹配的任務</div>`;
    return;
  }

  for (let i = 0; i < filtered.length; i++) {
    const agent = filtered[i];
    const isFirst = i === 0;
    const isLast = i === filtered.length - 1;

    const wrap = document.createElement("div");
    wrap.className = "agent-item-wrap";
    wrap.innerHTML = `
      <button class="agent-item${agent.id === selectedAgentId ? " active" : ""}" data-agent-id="${agent.id}">
        <div class="agent-main">
          <strong>${escapeHtml(agent.name)}</strong>
          <span>${escapeHtml(agent.alias ? `${agent.default_name} · ${agent.folder}` : agent.folder)}</span>
        </div>
        <div class="agent-meta" style="justify-content: flex-end;">
          <span>${escapeHtml(agent.enabled_count)} / ${escapeHtml(agent.task_count)} 啟用</span>
        </div>
      </button>
      <div class="agent-sort-actions">
        <button class="sort-btn up" data-action="move-up" data-agent-id="${agent.id}" title="上移"${isFirst ? " disabled" : ""}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="18 15 12 9 6 15"></polyline>
          </svg>
        </button>
        <button class="sort-btn down" data-action="move-down" data-agent-id="${agent.id}" title="下移"${isLast ? " disabled" : ""}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
      </div>
    `;
    agentsList.appendChild(wrap);
  }
}

function renderAgentDetail() {
  if (!agentDetail) return;
  const agent = agents.find((item) => item.id === selectedAgentId) || agents[0];
  if (!agent) {
    agentDetail.innerHTML = `<div class="empty">暫無任務</div>`;
    return;
  }
  selectedAgentId = agent.id;

  let headerHtml = "";
  if (editingAlias) {
    headerHtml = `
      <form class="inline-alias-form" data-alias-form>
        <input data-alias-input type="text" autocomplete="off" maxlength="80" value="${escapeHtml(agent.alias || "")}" placeholder="${escapeHtml(agent.default_name || agent.id)}" />
        <button class="button primary" type="submit">保存</button>
        <button class="button" type="button" data-action="cancel-edit-alias">取消</button>
      </form>
    `;
  } else {
    headerHtml = `
      <h2 class="detail-title">
        <span>${escapeHtml(agent.name)}</span>
        <button class="button edit-alias-btn" type="button" data-action="edit-alias">編輯別名</button>
      </h2>
    `;
  }

  agentDetail.innerHTML = `
    <div class="detail-head">
      <div class="detail-main-info">
        ${headerHtml}
      </div>
    </div>
    <div class="detail-tabs" role="tablist" aria-label="任務詳情">
      <button class="tab-button${selectedDetailTab === "runs" ? " active" : ""}" type="button" data-detail-tab="runs">最近運行結果</button>
      <button class="tab-button${selectedDetailTab === "tasks" ? " active" : ""}" type="button" data-detail-tab="tasks">任務列表</button>
    </div>
    <div class="detail-content">
      ${selectedDetailTab === "runs" ? renderRunsPanel(agent) : renderTaskList(agent)}
    </div>
  `;
  if (selectedDetailTab === "runs") {
    queueRunsLoad(agent.id);
  }
}

function renderTaskList(agent) {
  return `
    <div class="tasks-panel">
      <div class="tasks-table-wrap">
        <table class="tasks-table">
          <thead>
            <tr>
              <th>子任務</th>
              <th>時間配置 / 下次</th>
              <th>最近運行</th>
              <th>TG 通知群</th>
              <th style="width: 100px;">狀態</th>
              <th style="width: 380px;">操作</th>
            </tr>
          </thead>
          <tbody>
            ${agent.tasks.map((task, idx) => renderTaskRow(task, idx, agent.tasks.length)).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderRunsPanel(agent) {
  const key = runsCacheKey(agent.id);
  const cached = runsCache[key];
  const isLoading = loadingRunsKey === key;
  return `
    <section class="runs-panel">
      <form class="runs-toolbar" data-runs-limit-form>
        <div>
          <label>
            <span>篩選子任務</span>
            <select data-run-filter-task>
              <option value="all">全部子任務</option>
              ${agent.tasks.map(t => `<option value="${escapeHtml(t.id)}"${selectedRunFilterTaskId === t.id ? " selected" : ""}>${escapeHtml((t.schedule && t.schedule.name) || t.name)}</option>`).join("")}
            </select>
          </label>
        </div>
        <div>
          <label>
            <span>篩選狀態</span>
            <select data-run-filter-status>
              <option value="all" ${selectedRunFilterStatus === "all" ? "selected" : ""}>全部狀態</option>
              <option value="success" ${selectedRunFilterStatus === "success" ? "selected" : ""}>成功</option>
              <option value="failed" ${selectedRunFilterStatus === "failed" ? "selected" : ""}>失敗</option>
              <option value="running" ${selectedRunFilterStatus === "running" ? "selected" : ""}>運行中</option>
              <option value="pending" ${selectedRunFilterStatus === "pending" ? "selected" : ""}>待運行</option>
            </select>
          </label>
        </div>
        <button class="button" type="button" data-refresh-runs>
          <i class="ti ti-refresh"></i> 刷新結果
        </button>
      </form>
      ${renderRunsTable(cached?.runs || [], cached?.total ?? 0, isLoading)}
    </section>
  `;
}

function renderRunsTable(runs, total, isLoading) {
  if (isLoading && runs.length === 0) {
    return `<div class="empty">正在載入運行結果...</div>`;
  }
  if (!runs || runs.length === 0) {
    return `<div class="empty">暫無符合條件的運行結果</div>`;
  }

  const limitStr = resolvedRunLimit();
  const isAll = limitStr === "all";
  const limit = isAll ? total : Number(limitStr) || 10;
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(total / limit));
  const curPage = isAll ? 1 : Math.min(Math.max(1, Math.floor(runsOffset / limit) + 1), totalPages);

  const paginationHtml = buildPaginationHTML({
    total: total,
    currentPage: curPage,
    pageSize: limitStr,
    pageSizeOptions: [
      { value: "10", label: "10項/頁" },
      { value: "20", label: "20項/頁" },
      { value: "50", label: "50項/頁" },
      { value: "100", label: "100項/頁" },
      { value: "all", label: "全部" }
    ],
    dataPrefix: "runs",
    unit: "項"
  });

  return `
    <div class="runs-table-wrap">
      <table class="runs-table">
        <thead>
          <tr>
            <th class="col-run-time">時間</th>
            <th class="col-run-task">子任務</th>
            <th class="col-run-status">狀態</th>
            <th class="col-run-trigger">觸發</th>
            <th class="col-run-notify">TG 通知</th>
            <th class="col-run-duration">耗時</th>
            <th class="col-run-summary">結果摘要</th>
          </tr>
        </thead>
        <tbody>
          ${runs.map(renderRunRow).join("")}
        </tbody>
      </table>
    </div>
    ${paginationHtml}
  `;
}

function compareRunsDesc(left, right) {
  const leftTime = new Date(left.started_at || 0).getTime();
  const rightTime = new Date(right.started_at || 0).getTime();
  if (rightTime !== leftTime) return rightTime - leftTime;
  return Number(right.id || 0) - Number(left.id || 0);
}

function renderRunRow(run) {
  let triggerLabel = "手動";
  if (run.trigger_type === "schedule") {
    triggerLabel = "計劃";
  } else if (run.trigger_type && run.trigger_type !== "manual") {
    triggerLabel = run.trigger_type;
  }

  let notifyLabel = "";
  const ns = (run.notify_status || "").toLowerCase();
  if (ns === "sent" || ns === "success") {
    notifyLabel = `<span class="badge success">已發送</span>`;
  } else if (ns === "failed") {
    notifyLabel = `<span class="badge failed" style="cursor: help;" title="${escapeHtml(run.notify_error || '未知錯誤')}">發送失敗 ❓</span>`;
  } else if (ns === "skipped") {
    notifyLabel = `<span class="badge" style="background: #e2e8f0; color: #4a5568;">已略過</span>`;
  } else {
    notifyLabel = `<span class="badge" style="background: transparent; border: 1px solid var(--line); color: var(--muted);">未發送</span>`;
  }

  const isBuildersDigest = run.task_id === "builders.daily_digest";
  const reportUrl = run.report_url || (isBuildersDigest ? (findTask("builders.daily_digest")?.report_url || "/reports/builders/latest.html?token=b_sec_builders_2026") : null);
  const summaryText = run.summary || run.stderr || run.stdout || "無";

  return `
    <tr data-run-id="${escapeHtml(run.id)}">
      <td class="col-run-time">${escapeHtml(formatDate(run.started_at))}</td>
      <td class="col-run-task">
        <strong>${escapeHtml(run.task_name || run.task_id)}</strong>
        <span class="subtask-id">${escapeHtml(run.task_id)}</span>
      </td>
      <td class="col-run-status">${statusBadge(run.status)}</td>
      <td class="col-run-trigger">${escapeHtml(triggerLabel)}</td>
      <td class="col-run-notify">${notifyLabel}</td>
      <td class="col-run-duration">${escapeHtml(formatDuration(run.duration_ms))}</td>
      <td class="col-run-summary run-summary">
        <div class="run-summary-box">
          <div class="run-summary-text">${escapeHtml(summaryText)}</div>
          ${reportUrl ? `
            <div class="run-summary-more">
              <a class="run-report-btn" href="${escapeHtml(reportUrl)}" target="_blank" title="查看完整諮詢報告">
                <i class="ti ti-external-link"></i> 查看更多（完整內容）
              </a>
            </div>
          ` : ''}
          <div class="run-row-tools">
            <button class="run-mini-action" type="button" data-action="view-run-log" data-run-id="${escapeHtml(run.id)}" title="查看運行日誌">日誌</button>
            <button class="run-mini-action danger" type="button" data-action="delete-run" data-run-id="${escapeHtml(run.id)}" title="刪除此記錄">刪除</button>
          </div>
        </div>
      </td>
    </tr>
  `;
}

function formatDuration(value) {
  if (value === null || value === undefined || value === "") return "無";
  const ms = Number(value);
  if (Number.isNaN(ms)) return String(value);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function resolvedRunLimit() {
  if (runLimitMode === "all") return "all";
  if (runLimitMode === "custom") {
    const parsed = Number.parseInt(customRunLimit, 10);
    return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : "10";
  }
  return runLimitMode;
}

function runsCacheKey(agentId) {
  return `${agentId}:${selectedRunFilterTaskId || "all"}:${selectedRunFilterStatus || "all"}:${resolvedRunLimit()}:${runsOffset}`;
}

function queueRunsLoad(agentId, force = false) {
  const key = runsCacheKey(agentId);
  if (!force && (runsCache[key] || loadingRunsKey === key)) return;
  loadAgentRuns(agentId, key).catch((error) => {
    loadingRunsKey = "";
    alert(error.message);
    renderAgentDetail();
  });
}

async function loadAgentRuns(agentId, key) {
  loadingRunsKey = key;
  renderAgentDetail();
  const query = new URLSearchParams({
    limit: resolvedRunLimit(),
    offset: String(runsOffset),
    task_id: selectedRunFilterTaskId || "all",
    status: selectedRunFilterStatus || "all",
    _t: String(Date.now())
  });
  const payload = await api(`/api/task-groups/${encodeURIComponent(agentId)}/runs?${query.toString()}`);
  runsCache[key] = payload;
  if (loadingRunsKey === key) loadingRunsKey = "";
  if (selectedAgentId === agentId && selectedDetailTab === "runs") {
    renderAgentDetail();
  }
}

async function saveAgentAlias(agentId, alias, button) {
  button.disabled = true;
  button.textContent = "保存中";
  try {
    await api(`/api/task-groups/${encodeURIComponent(agentId)}/alias`, {
      method: "POST",
      body: JSON.stringify({ alias }),
    });
    editingAlias = false;
    await loadTasks();
  } finally {
    button.disabled = false;
    button.textContent = "保存";
  }
}

function renderTaskRow(task, idx, total) {
  const run = task.last_run;
  let tgGroupHtml = '<span style="color: var(--muted); font-size: 12px;">未配置</span>';
  if (task.telegram_chat_id) {
    tgGroupHtml = `
      <div style="font-weight: 500; color: var(--text); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;" title="群名：${escapeHtml(task.telegram_group_name || "無")}">
        群名：${escapeHtml(task.telegram_group_name || "無")}
      </div>
      <div style="font-size: 11px; color: var(--muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;" title="群id：${escapeHtml(task.telegram_chat_id)}">
        群id：${escapeHtml(task.telegram_chat_id)}
      </div>
    `;
  }

  const isFirst = idx === 0;
  const isLast = idx === total - 1;

  const sortActionsHtml = `
    <div class="task-sort-actions" style="display: flex; gap: 4px; justify-content: center;">
      <button class="sort-btn up" data-action="move-task-up" data-task-id="${escapeHtml(task.id)}" title="上移"${isFirst ? " disabled" : ""}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="18 15 12 9 6 15"></polyline>
        </svg>
      </button>
      <button class="sort-btn down" data-action="move-task-down" data-task-id="${escapeHtml(task.id)}" title="下移"${isLast ? " disabled" : ""}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>
    </div>
  `;

  return `
    <tr>
      <td>
        <div class="task-name-row" style="display: flex; align-items: center; gap: 8px;">
          <strong style="color: var(--text); font-size: 14px;">${escapeHtml((task.schedule && task.schedule.name) || task.name || "")}</strong>
        </div>
        <div class="task-desc" style="margin-top: 4px; font-size: 12px; color: var(--muted); max-width: 420px; line-height: 1.4;">
          ${escapeHtml(task.note || (task.schedule && task.schedule.note) || task.description || "")}
        </div>
        ${task.id === "builders.daily_digest" && task.latest_result_summary ? `
          <div class="task-digest-preview" style="margin-top: 8px; font-size: 12px; color: var(--text); background: rgba(56, 189, 248, 0.06); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 6px; padding: 8px 10px; max-width: 440px; line-height: 1.5;">
            <div style="font-size: 11px; font-weight: 600; color: var(--accent); margin-bottom: 4px; display: flex; align-items: center; gap: 4px;">
              <span>⚡️ 最新资讯摘要速览</span>
            </div>
            <div style="color: var(--text); white-space: pre-wrap; font-size: 11.5px; max-height: 85px; overflow-y: auto;">${escapeHtml(task.latest_result_summary.length > 220 ? task.latest_result_summary.slice(0, 220) + '...' : task.latest_result_summary)}</div>
            <div style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed rgba(56, 189, 248, 0.2);">
              <a href="${escapeHtml(task.report_url || '/reports/builders/latest.html?token=b_sec_builders_2026')}" target="_blank" rel="noopener noreferrer" style="color: var(--accent); font-weight: 600; text-decoration: none; font-size: 12px; display: inline-flex; align-items: center; gap: 3px;">
                <span>📖 查看更多 (完整双语报告)</span> <span>↗</span>
              </a>
            </div>
          </div>
        ` : ''}
        ${task.config_preview ? `
          <div class="task-config-preview" style="margin-top: 6px; font-size: 11px; color: var(--accent); background: rgba(37, 111, 108, 0.08); padding: 3px 8px; border-radius: 4px; display: inline-flex; align-items: center; gap: 4px; font-family: monospace; border: 1px solid rgba(37, 111, 108, 0.15);">
            <span style="font-size: 12px; line-height: 1;">⚙️</span> <span>${escapeHtml(task.config_preview)}</span>
          </div>
        ` : ''}
      </td>
      <td>
        <div style="font-weight: 600; color: var(--text);">${escapeHtml(task.schedule_label)}</div>
        <div style="font-size: 11px; color: var(--muted); margin-top: 2px;">下次: ${escapeHtml(formatDate(task.next_run_at))}</div>
      </td>
      <td>
        ${run ? `
          <div style="font-weight: 500;">${escapeHtml(formatDate(run.started_at))}</div>
          <div style="margin-top: 2px;">${statusBadge(run.status)}</div>
        ` : `<span style="color: var(--muted);">無</span>`}
      </td>
      <td>
        ${tgGroupHtml}
      </td>
      <td style="text-align: center;">
        ${task.enabled
          ? `<span class="badge success">已啟動</span>`
          : `<span class="badge disabled">未啟動</span>`
        }
      </td>
      <td style="text-align: right;">
        <div class="task-actions" style="display: inline-flex; gap: 6px; align-items: center;">
          ${sortActionsHtml}
          ${task.id === "builders.daily_digest" ? `
            <a class="button" href="${escapeHtml(task.report_url || '/reports/builders/latest.html?token=b_sec_builders_2026')}" target="_blank" style="text-decoration: none; color: var(--accent);">查看報告</a>
          ` : ''}
          <button class="button" data-view-workflow="${escapeHtml(task.id)}">工作流</button>
          <button class="button" data-edit-schedule="${escapeHtml(task.id)}">編輯</button>
          <button class="button" data-view-config="${escapeHtml(task.id)}">配置</button>
          ${task.enabled
            ? `<button class="button" data-toggle-enabled="${escapeHtml(task.id)}" data-enabled="false">停止</button>`
            : `<button class="button primary" data-toggle-enabled="${escapeHtml(task.id)}" data-enabled="true">啟動</button>`
          }
          <button class="button" data-run="${escapeHtml(task.id)}">運行一次</button>
        </div>
      </td>
    </tr>
  `;
}

function renderScheduleEditor(task) {
  const schedule = task.schedule || {};
  const times = schedule.times || [];
  const isDateRange = schedule.mode === "date_range";
  const effectiveChatId = schedule.telegram_chat_id || task.telegram_chat_id || "";
  return `
    <form class="schedule-form" data-schedule-form data-task-id="${escapeHtml(task.id)}" style="display: flex; flex-direction: column; gap: 14px; margin-top: 0;">
      <div style="display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid var(--apple-border-subtle); padding-bottom: 12px;">
        <label style="display: flex; flex-direction: column; gap: 4px;">
          <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">任務名稱</span>
          <input data-schedule-name type="text" autocomplete="off" placeholder="${escapeHtml(task.default_name || task.name)}" value="${escapeHtml(schedule.name || "")}" style="width: 100%;" />
        </label>
        <label style="display: flex; flex-direction: column; gap: 4px;">
          <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">任務備註</span>
          <textarea data-schedule-note placeholder="添加任務備註，說明具體用途或注意事項..." style="width: 100%; min-height: 64px; resize: vertical; padding: 8px 12px; font-size: 13px;">${escapeHtml(schedule.note || task.note || task.description || "")}</textarea>
        </label>
      </div>
      <div class="schedule-row" style="display: flex; gap: 12px; align-items: flex-end;">
        <label style="flex: 1; min-width: 120px;">
          <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">範圍</span>
          <select data-schedule-mode>
            <option value="long_term"${!isDateRange ? " selected" : ""}>長期</option>
            <option value="date_range"${isDateRange ? " selected" : ""}>指定日期範圍</option>
          </select>
        </label>
        <div data-schedule-date-range-fields style="display: ${isDateRange ? "flex" : "none"}; gap: 10px; flex: 2;">
          <label style="flex: 1;">
            <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">開始日期</span>
            <input data-schedule-start type="date" value="${escapeHtml(schedule.start_date || "")}" />
          </label>
          <label style="flex: 1;">
            <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">結束日期</span>
            <input data-schedule-end type="date" value="${escapeHtml(schedule.end_date || "")}" />
          </label>
        </div>
      </div>
      <fieldset class="weekday-fieldset" style="border: 1px solid var(--apple-border-subtle); border-radius: var(--apple-radius-sm); padding: 10px 14px; margin: 0; background: var(--apple-card-subtle);">
        <legend style="padding: 0 6px; font-size: 12px; font-weight: 600; color: var(--apple-text-secondary);">執行星期</legend>
        <div class="weekday-list" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;">
          ${weekdayLabels.map((label, index) => `
            <label class="check-label" style="display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
              <input data-schedule-weekday type="checkbox" value="${index}"${(schedule.weekdays || []).includes(index) ? " checked" : ""} style="margin: 0; width: 15px; height: 15px;" />
              <span>${escapeHtml(label)}</span>
            </label>
          `).join("")}
        </div>
      </fieldset>
      <div class="schedule-times-section">
        <span class="schedule-times-title" style="font-size: 13px; font-weight: 500; color: var(--apple-text); display: block; margin-bottom: 6px;">執行時間</span>
        <div class="schedule-times-list" style="display: flex; flex-direction: column; gap: 8px;">
          ${(times.length > 0 ? times : [""]).map((time) => `
            <div class="schedule-time-item" style="display: flex; align-items: center; gap: 8px;">
              <input data-schedule-time type="time" value="${escapeHtml(time)}" required style="flex: 1;" />
              <button type="button" class="delete-time-btn button secondary small" data-delete-time title="刪除" style="padding: 4px 10px; height: 34px;">&times;</button>
            </div>
          `).join("")}
        </div>
        <button type="button" class="button secondary small add-time-btn" data-add-time style="margin-top: 8px;">+ 添加時間</button>
      </div>
      <div style="border-top: 1px solid var(--apple-border-subtle); padding-top: 12px;">
        <strong style="font-size: 13px; color: var(--apple-text); display: block; margin-bottom: 8px;">通知配置 (Telegram)</strong>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          <label style="display: flex; flex-direction: column; gap: 4px;">
            <span style="font-size: 13px; font-weight: 500; color: var(--apple-text);">專屬 Chat ID</span>
            <input data-schedule-telegram-chat-id type="text" autocomplete="off" placeholder="留空則使用全局 Chat ID" value="${escapeHtml(effectiveChatId)}" />
          </label>
          ${["cp.predict", "cp.check_result", "tycp.dlt_recommend", "tycp.dlt_fetch", "shence.order_reconcile"].includes(task.id) ? "" : `
          <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; user-select: none; margin-top: 4px;">
            <input data-schedule-only-alert type="checkbox" ${schedule.only_alert_on_abnormal ? "checked" : ""} style="margin: 0; width: 15px; height: 15px;" />
            <span>異常才提醒 (僅在檢測到異常時發送消息通知)</span>
          </label>
          `}
        </div>
      </div>
      <div class="schedule-actions" style="display: flex; flex-wrap: wrap; align-items: center; gap: 8px; justify-content: flex-end; border-top: 1px solid var(--apple-border-subtle); padding-top: 14px; margin-top: 6px;">
        <button class="button primary" type="submit">保存計劃</button>
      </div>
    </form>
  `;
}

async function loadTasks() {
  if (refreshBtn) refreshBtn.disabled = true;
  try {
    await loadTelegramListenerStatus();
    const payload = await api(`/api/tasks?t=${Date.now()}`);
    agents = payload.agents || groupTasks(payload.tasks || []);
    if (!selectedAgentId || !agents.some((agent) => agent.id === selectedAgentId)) {
      selectedAgentId = agents[0]?.id || "";
    }
    renderAgents();
    renderAgentDetail();
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

function groupTasks(tasks) {
  const byGroup = new Map();
  for (const task of tasks) {
    if (!byGroup.has(task.group)) byGroup.set(task.group, []);
    byGroup.get(task.group).push(task);
  }
  return Array.from(byGroup, ([id, groupedTasks]) => ({
    id,
    name: id,
    folder: id,
    description: "",
    task_count: groupedTasks.length,
    enabled_count: groupedTasks.filter((task) => task.enabled).length,
    status: "",
    schedule_summary: groupedTasks.map((task) => task.schedule_label).join(" / "),
    next_run_at: groupedTasks.find((task) => task.next_run_at)?.next_run_at || null,
    tasks: groupedTasks,
  }));
}

async function runTask(taskId, button, sendToTelegram = false) {
  button.disabled = true;
  button.textContent = "運行中...";
  try {
    await api(`/api/tasks/${encodeURIComponent(taskId)}/run`, {
      method: "POST",
      body: JSON.stringify({ send_to_telegram: sendToTelegram }),
    });
    await loadTasks();
    queueRunsLoad(selectedAgentId, true);
  } finally {
    button.disabled = false;
    button.textContent = "運行一次";
  }
}

function promptRunTask(taskId, button) {
  pendingRunTaskId = taskId;
  pendingRunButton = button;

  const allTasks = agents.flatMap(a => a.tasks || []);
  const task = allTasks.find(t => t.id === taskId);
  const taskName = task ? task.name : taskId;

  const titleEl = document.querySelector("#runConfirmModalTitle");
  if (titleEl) titleEl.textContent = `確認運行 - ${taskName}`;
  const ALWAYS_NOTIFY_TASK_IDS = new Set(["cp.predict", "cp.check_result", "tycp.dlt_recommend", "tycp.dlt_fetch", "shence.order_reconcile"]);
  if (runSendToTelegram) runSendToTelegram.checked = ALWAYS_NOTIFY_TASK_IDS.has(taskId);
  if (runConfirmModal) runConfirmModal.classList.add("show");
}

function closeRunConfirmModal() {
  if (runConfirmModal) runConfirmModal.classList.remove("show");
  pendingRunTaskId = null;
  pendingRunButton = null;
}

if (closeRunConfirmModalBtn) closeRunConfirmModalBtn.addEventListener("click", closeRunConfirmModal);
if (cancelRunBtn) cancelRunBtn.addEventListener("click", closeRunConfirmModal);

if (confirmRunBtn) {
  confirmRunBtn.addEventListener("click", () => {
    const taskId = pendingRunTaskId;
    const button = pendingRunButton;
    const sendToTelegram = runSendToTelegram ? runSendToTelegram.checked : false;
    closeRunConfirmModal();
    if (taskId && button) {
      runTask(taskId, button, sendToTelegram).catch((error) => {
        alert(error.message);
        loadTasks();
      });
    }
  });
}

async function toggleTaskEnabled(taskId, enabled, button) {
  button.disabled = true;
  const originalText = button.textContent;
  button.textContent = enabled ? "啟動中" : "停止中";
  try {
    await api(`/api/tasks/${encodeURIComponent(taskId)}/enabled`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    await loadTasks();
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

function openScheduleModal(taskId) {
  const agent = agents.find((item) => item.id === selectedAgentId) || agents[0];
  if (!agent) return;
  const task = agent.tasks.find((t) => t.id === taskId);
  if (!task) return;

  if (scheduleModalTitle) scheduleModalTitle.textContent = `計劃設置 - ${task.name}`;
  if (scheduleModalBody) scheduleModalBody.innerHTML = renderScheduleEditor(task);
  if (scheduleModal) scheduleModal.classList.add("show");
}

function closeScheduleModal() {
  if (scheduleModal) scheduleModal.classList.remove("show");
  if (scheduleModalBody) scheduleModalBody.innerHTML = "";
}

if (closeScheduleModalBtn) closeScheduleModalBtn.addEventListener("click", closeScheduleModal);

if (scheduleModalBody) {
  scheduleModalBody.addEventListener("change", (event) => {
    if (event.target.matches("[data-schedule-mode]")) {
      const form = event.target.closest("form");
      if (form) updateScheduleMode(form);
    }
  });

  scheduleModalBody.addEventListener("click", (event) => {
    const addBtn = event.target.closest("[data-add-time]");
    if (addBtn) {
      const timesList = scheduleModalBody.querySelector(".schedule-times-list");
      if (timesList) {
        const item = document.createElement("div");
        item.className = "schedule-time-item";
        item.style.display = "flex";
        item.style.alignItems = "center";
        item.style.gap = "8px";
        item.innerHTML = `
          <input data-schedule-time type="time" value="" required style="flex: 1;" />
          <button type="button" class="delete-time-btn button secondary small" data-delete-time title="刪除" style="padding: 4px 10px; height: 34px;">&times;</button>
        `;
        timesList.appendChild(item);
      }
      return;
    }

    const delBtn = event.target.closest("[data-delete-time]");
    if (delBtn) {
      const item = delBtn.closest(".schedule-time-item");
      const timesList = scheduleModalBody.querySelector(".schedule-times-list");
      if (item && timesList) {
        if (timesList.children.length > 1) {
          item.remove();
        } else {
          const input = item.querySelector("input");
          if (input) input.value = "";
        }
      }
      return;
    }
  });

  scheduleModalBody.addEventListener("submit", (event) => {
    const form = event.target.closest("form[data-schedule-form]");
    if (!form) return;
    event.preventDefault();
    const taskId = form.dataset.taskId;
    const button = form.querySelector("button[type='submit']");
    const payload = collectSchedulePayload(form);
    saveTaskSchedule(taskId, payload, button).catch((error) => {
      alert(error.message);
    });
  });
}

async function saveTaskSchedule(taskId, payload, button) {
  button.disabled = true;
  button.textContent = "保存中";
  try {
    await api(`/api/tasks/${encodeURIComponent(taskId)}/schedule`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    runsCache = {};
    closeScheduleModal();
    await loadTasks();
  } finally {
    button.disabled = false;
    button.textContent = "保存計劃";
  }
}

async function moveTask(taskId, action) {
  const agent = agents.find((item) => item.id === selectedAgentId);
  if (!agent) return;
  const idx = agent.tasks.findIndex(t => t.id === taskId);
  if (idx === -1) return;

  if (action === "move-up" && idx > 0) {
    const temp = agent.tasks[idx];
    agent.tasks[idx] = agent.tasks[idx - 1];
    agent.tasks[idx - 1] = temp;
  } else if (action === "move-down" && idx < agent.tasks.length - 1) {
    const temp = agent.tasks[idx];
    agent.tasks[idx] = agent.tasks[idx + 1];
    agent.tasks[idx + 1] = temp;
  } else {
    return;
  }

  renderAgentDetail();

  try {
    await api("/api/tasks/reorder", {
      method: "POST",
      body: JSON.stringify({
        agent_id: agent.id,
        order: agent.tasks.map(t => t.id)
      })
    });
  } catch (error) {
    console.error("Failed to save task order:", error);
    loadTasks();
  }
}

function openWorkflowModal(taskId) {
  const agent = agents.find((item) => item.id === selectedAgentId) || agents[0];
  if (!agent) return;
  const task = agent.tasks.find((t) => t.id === taskId);
  if (!task) return;

  const steps = task.workflow_steps || taskWorkflows[taskId] || [];
  if (workflowModalTitle) workflowModalTitle.textContent = `工作流 - ${task.name}`;

  if (steps.length === 0) {
    if (workflowModalBody) workflowModalBody.innerHTML = `<div class="empty">暫無該任務的工作流描述</div>`;
  } else {
    if (workflowModalBody) {
      workflowModalBody.innerHTML = `
        <div class="workflow-steps">
          ${steps.map((step, idx) => `
            <div class="workflow-step">
              <div class="workflow-step-badge">${idx + 1}</div>
              <div class="workflow-step-content">
                <div class="workflow-step-title">${escapeHtml(step.title)}</div>
                <div class="workflow-step-desc">${escapeHtml(step.detail)}</div>
              </div>
            </div>
          `).join("")}
        </div>
      `;
    }
  }

  if (workflowModal) workflowModal.classList.add("show");
}

function closeWorkflowModal() {
  if (workflowModal) workflowModal.classList.remove("show");
  if (workflowModalBody) workflowModalBody.innerHTML = "";
}

function openAlertModal(title, contentHtml) {
  const titleEl = document.querySelector("#alertModalTitle");
  if (titleEl && title) titleEl.innerHTML = `<i class="ti ti-alert-triangle" style="color: var(--apple-orange);"></i> ${escapeHtml(title)}`;
  if (alertModalBody) alertModalBody.innerHTML = contentHtml || "";
  if (alertModal) alertModal.classList.add("show");
}

function closeAlertModal() {
  if (alertModal) alertModal.classList.remove("show");
  if (alertModalBody) alertModalBody.innerHTML = "";
}

async function openConfigModal(taskId) {
  const agent = agents.find((item) => item.id === selectedAgentId) || agents[0];
  if (!agent) return;
  const task = agent.tasks.find((t) => t.id === taskId);
  if (!task) return;

  activeConfigTaskId = taskId;
  const modalTitle = document.querySelector("#configModalTitle");
  if (modalTitle) modalTitle.textContent = `任務配置 - ${task.name}`;
  if (configTextarea) {
    configTextarea.value = "正在載入配置...";
    configTextarea.disabled = true;
  }
  if (saveConfigBtn) saveConfigBtn.disabled = true;

  if (toolSelectContainer && (taskId === "facebook.yesterday_summary" || taskId.startsWith("facebook."))) {
    toolSelectContainer.style.display = "flex";
  } else if (toolSelectContainer) {
    toolSelectContainer.style.display = "none";
  }

  if (configModal) configModal.classList.add("show");

  try {
    const payload = await api(`/api/tasks/${encodeURIComponent(taskId)}/config`);
    if (payload.has_config) {
      if (configTextarea) configTextarea.disabled = false;
      if (saveConfigBtn) saveConfigBtn.disabled = false;
      try {
        const parsed = JSON.parse(payload.config_content);
        if (taskToolSelect && parsed.tool) {
          taskToolSelect.value = parsed.tool;
        } else if (taskToolSelect) {
          taskToolSelect.value = "ego-browser";
        }
        if (configTextarea) configTextarea.value = JSON.stringify(parsed, null, 2);
      } catch (e) {
        if (configTextarea) configTextarea.value = payload.config_content;
      }
    } else {
      if (configTextarea) {
        configTextarea.value = "此子任務為系統內置核心邏輯，無需外部配置文件。";
        configTextarea.disabled = true;
      }
      if (saveConfigBtn) saveConfigBtn.disabled = true;
    }
  } catch (error) {
    if (configTextarea) {
      configTextarea.value = `載入配置失敗: ${error.message}`;
      configTextarea.disabled = true;
    }
    if (saveConfigBtn) saveConfigBtn.disabled = true;
  }
}

function closeConfigModal() {
  if (configModal) configModal.classList.remove("show");
  if (configTextarea) configTextarea.value = "";
  if (toolSelectContainer) toolSelectContainer.style.display = "none";
  activeConfigTaskId = null;
}

function openRunLogModal(runId, dataList = null) {
  let run = null;
  if (dataList && Array.isArray(dataList)) {
    run = dataList.find(r => String(r.id) === String(runId));
  }
  if (!run) {
    const agent = agents.find((item) => item.id === selectedAgentId) || agents[0];
    if (agent) {
      const key = runsCacheKey(agent.id);
      const cached = runsCache[key];
      if (cached && cached.runs) {
        run = cached.runs.find(r => String(r.id) === String(runId));
      }
    }
  }
  if (!run) return;

  if (runLogModalTitle) runLogModalTitle.textContent = `運行日誌 - ${(run.task_name || run.task_id)}`;

  let content = "";
  content += `開始時間: ${new Date(run.started_at).toLocaleString("zh-CN")}\n`;
  content += `運行狀態: ${run.status === "success" ? "成功" : run.status === "failed" ? "失敗" : run.status}\n`;
  content += `執行耗時: ${formatDuration(run.duration_ms)}\n`;
  if (run.exit_code !== null && run.exit_code !== undefined) {
    content += `退出代碼 (Exit Code): ${run.exit_code}\n`;
  }
  content += `\n======================================================================\n`;
  content += `摘要 (Summary):\n`;
  content += `======================================================================\n`;
  content += `${run.summary || "無"}\n\n`;

  content += `======================================================================\n`;
  content += `標準輸出 (Stdout):\n`;
  content += `======================================================================\n`;
  content += `${run.stdout || "無"}\n\n`;

  content += `======================================================================\n`;
  content += `標準錯誤 (Stderr):\n`;
  content += `======================================================================\n`;
  content += `${run.stderr || "無"}\n`;

  if (runLogModalBody) runLogModalBody.textContent = content;
  if (runLogModal) runLogModal.classList.add("show");
}

function closeRunLogModal() {
  if (runLogModal) runLogModal.classList.remove("show");
  if (runLogModalBody) runLogModalBody.innerHTML = "";
}

async function deleteRun(runId, button) {
  button.disabled = true;
  try {
    await api(`/api/runs/${encodeURIComponent(runId)}/delete`, { method: "POST" });
    delete runsCache[runsCacheKey(selectedAgentId)];
    queueRunsLoad(selectedAgentId, true);
  } finally {
    button.disabled = false;
  }
}

function collectSchedulePayload(form) {
  const mode = form.querySelector("[data-schedule-mode]").value;
  return {
    name: form.querySelector("[data-schedule-name]")?.value.trim() || "",
    note: form.querySelector("[data-schedule-note]")?.value.trim() || "",
    mode,
    start_date: form.querySelector("[data-schedule-start]").value,
    end_date: form.querySelector("[data-schedule-end]").value,
    weekdays: Array.from(form.querySelectorAll("[data-schedule-weekday]:checked")).map((input) => Number(input.value)),
    times: Array.from(form.querySelectorAll("[data-schedule-time]")).map((input) => input.value.trim()).filter(Boolean),
    telegram_chat_id: form.querySelector("[data-schedule-telegram-chat-id]")?.value.trim() || "",
    only_alert_on_abnormal: form.querySelector("[data-schedule-only-alert]")?.checked || false,
  };
}

function updateScheduleMode(form) {
  const mode = form.querySelector("[data-schedule-mode]").value;
  const disabled = mode !== "date_range";
  form.querySelector("[data-schedule-start]").disabled = disabled;
  form.querySelector("[data-schedule-end]").disabled = disabled;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

if (refreshBtn) refreshBtn.addEventListener("click", loadTasks);

if (agentsList) {
  agentsList.addEventListener("click", (event) => {
    const sortBtn = event.target.closest("button[data-action]");
    if (sortBtn) {
      event.stopPropagation();
      const action = sortBtn.dataset.action;
      const agentId = sortBtn.dataset.agentId;
      moveAgent(agentId, action);
      return;
    }

    const button = event.target.closest("button.agent-item");
    if (!button) return;
    selectedAgentId = button.dataset.agentId;
    selectedDetailTab = "runs";
    selectedRunFilterTaskId = "all";
    selectedRunFilterStatus = "all";
    runsOffset = 0;
    editingAlias = false;
    renderAgents();
    renderAgentDetail();
  });
}

async function moveAgent(agentId, action) {
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx === -1) return;

  if (action === "move-up" && idx > 0) {
    const temp = agents[idx];
    agents[idx] = agents[idx - 1];
    agents[idx - 1] = temp;
  } else if (action === "move-down" && idx < agents.length - 1) {
    const temp = agents[idx];
    agents[idx] = agents[idx + 1];
    agents[idx + 1] = temp;
  } else {
    return;
  }

  renderAgents();

  try {
    await api("/api/agents/reorder", {
      method: "POST",
      body: JSON.stringify({ order: agents.map(a => a.id) })
    });
  } catch (error) {
    console.error("Failed to save agent order:", error);
    loadTasks();
  }
}

if (agentDetail) {
  agentDetail.addEventListener("click", (event) => {
    const editAliasBtn = event.target.closest("button[data-action='edit-alias']");
    if (editAliasBtn) {
      editingAlias = true;
      renderAgentDetail();
      return;
    }

    const cancelEditAliasBtn = event.target.closest("button[data-action='cancel-edit-alias']");
    if (cancelEditAliasBtn) {
      editingAlias = false;
      renderAgentDetail();
      return;
    }

    const tabButton = event.target.closest("button[data-detail-tab]");
    if (tabButton) {
      selectedDetailTab = tabButton.dataset.detailTab;
      renderAgentDetail();
      return;
    }

    const refreshRunsButton = event.target.closest("button[data-refresh-runs]");
    if (refreshRunsButton) {
      delete runsCache[runsCacheKey(selectedAgentId)];
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const editBtn = event.target.closest("button[data-edit-schedule]");
    if (editBtn) {
      openScheduleModal(editBtn.dataset.editSchedule);
      return;
    }

    const toggleEnabledBtn = event.target.closest("button[data-toggle-enabled]");
    if (toggleEnabledBtn) {
      const taskId = toggleEnabledBtn.dataset.toggleEnabled;
      const enabled = toggleEnabledBtn.dataset.enabled === "true";
      toggleTaskEnabled(taskId, enabled, toggleEnabledBtn).catch((error) => {
        alert(error.message);
        loadTasks();
      });
      return;
    }

    const moveUpBtn = event.target.closest("button[data-action='move-task-up']");
    if (moveUpBtn) {
      event.stopPropagation();
      moveTask(moveUpBtn.dataset.taskId, "move-up");
      return;
    }

    const moveDownBtn = event.target.closest("button[data-action='move-task-down']");
    if (moveDownBtn) {
      event.stopPropagation();
      moveTask(moveDownBtn.dataset.taskId, "move-down");
      return;
    }

    const viewWorkflowBtn = event.target.closest("button[data-view-workflow]");
    if (viewWorkflowBtn) {
      openWorkflowModal(viewWorkflowBtn.dataset.viewWorkflow);
      return;
    }

    // Image 2 Standard Pagination handlers for task detail runs
    const runsPageNavBtn = event.target.closest("[data-runs-page-nav]");
    if (runsPageNavBtn && !runsPageNavBtn.disabled) {
      const limitStr = resolvedRunLimit();
      const limit = limitStr === "all" ? 10 : Number(limitStr);
      const isNext = runsPageNavBtn.dataset.runsPageNav === "next";
      runsOffset = isNext ? (runsOffset + limit) : Math.max(0, runsOffset - limit);
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const runsGotoPageBtn = event.target.closest("[data-runs-goto-page]");
    if (runsGotoPageBtn) {
      const targetPage = Number(runsGotoPageBtn.dataset.runsGotoPage);
      const limitStr = resolvedRunLimit();
      const limit = limitStr === "all" ? 10 : Number(limitStr);
      runsOffset = Math.max(0, (targetPage - 1) * limit);
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const refreshRunsBtn = event.target.closest("[data-refresh-runs]");
    if (refreshRunsBtn) {
      event.stopPropagation();
      runsOffset = 0;
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const viewRunLogBtn = event.target.closest("[data-action='view-run-log']");
    if (viewRunLogBtn) {
      event.stopPropagation();
      openRunLogModal(viewRunLogBtn.dataset.runId);
      return;
    }

    const deleteRunBtn = event.target.closest("[data-action='delete-run']");
    if (deleteRunBtn) {
      event.stopPropagation();
      if (confirm("確定要刪除這條運行記錄嗎？")) {
        const runId = deleteRunBtn.dataset.runId;
        deleteRun(runId, deleteRunBtn).catch((error) => alert(error.message));
      }
      return;
    }

    const runRow = event.target.closest("tr[data-run-id]");
    if (runRow && !event.target.closest("button, a, input, select")) {
      openRunLogModal(runRow.dataset.runId);
      return;
    }

    const viewConfigBtn = event.target.closest("button[data-view-config]");
    if (viewConfigBtn) {
      event.stopPropagation();
      openConfigModal(viewConfigBtn.dataset.viewConfig);
      return;
    }

    const button = event.target.closest("button[data-run]");
    if (!button) return;
    event.stopPropagation();
    promptRunTask(button.dataset.run, button);
  });

  agentDetail.addEventListener("change", (event) => {
    const sizeSelect = event.target.closest("[data-runs-size-select]");
    if (sizeSelect) {
      runLimitMode = sizeSelect.value;
      runsOffset = 0;
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const jumpInput = event.target.closest("[data-runs-jump-input]");
    if (jumpInput) {
      const targetPage = Math.max(1, Number(jumpInput.value) || 1);
      const limitStr = resolvedRunLimit();
      const limit = limitStr === "all" ? 10 : Number(limitStr);
      runsOffset = Math.max(0, (targetPage - 1) * limit);
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const filterSelect = event.target.closest("[data-run-filter-task]");
    if (filterSelect) {
      selectedRunFilterTaskId = filterSelect.value;
      runsOffset = 0;
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }

    const statusFilterSelect = event.target.closest("[data-run-filter-status]");
    if (statusFilterSelect) {
      selectedRunFilterStatus = statusFilterSelect.value;
      runsOffset = 0;
      queueRunsLoad(selectedAgentId, true);
      renderAgentDetail();
      return;
    }
  });

  agentDetail.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const jumpInput = event.target.closest("[data-runs-jump-input]");
      if (jumpInput) {
        event.preventDefault();
        const targetPage = Math.max(1, Number(jumpInput.value) || 1);
        const limitStr = resolvedRunLimit();
        const limit = limitStr === "all" ? 10 : Number(limitStr);
        runsOffset = Math.max(0, (targetPage - 1) * limit);
        queueRunsLoad(selectedAgentId, true);
        renderAgentDetail();
      }
    }
  });

  agentDetail.addEventListener("submit", (event) => {
    const form = event.target.closest("form[data-alias-form]");
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector("[data-alias-input]");
    const button = form.querySelector("button[type='submit']");
    saveAgentAlias(selectedAgentId, input.value.trim(), button).catch((error) => {
      alert(error.message);
      loadTasks();
    });
  });
}

// --------------------------------------------------------------------------
// 雙色球 (SSQ) Module with Image 2 Pagination & Last Fetch Time & Matrix/Omission
// --------------------------------------------------------------------------
const manualFetchSsqBtn = document.querySelector("#manualFetchSsqBtn");
const ssqFetchMsg = document.querySelector("#ssqFetchMsg");
const ssqTabMatrix = document.querySelector("#ssqTabMatrix");
const ssqTabOmission = document.querySelector("#ssqTabOmission");
const ssqMatrixView = document.querySelector("#ssqMatrixView") || document.querySelector("#ssqTableContainer");
const ssqOmissionView = document.querySelector("#ssqOmissionView");
const ssqLastSyncWrap = document.querySelector("#ssqLastSyncWrap");
const ssqLastSyncText = document.querySelector("#ssqLastSyncText");

let ssqMatrixPage = 1;
let ssqLimitMode = "30";
let ssqCachedData = [];

if (ssqTabMatrix && ssqTabOmission) {
  ssqTabMatrix.addEventListener("click", () => {
    ssqMatrixPage = 1;
    ssqTabMatrix.classList.add("active");
    ssqTabOmission.classList.remove("active");
    if (ssqMatrixView) ssqMatrixView.style.display = "block";
    if (ssqOmissionView) ssqOmissionView.style.display = "none";
    loadSSQData();
  });
  ssqTabOmission.addEventListener("click", () => {
    ssqTabMatrix.classList.remove("active");
    ssqTabOmission.classList.add("active");
    if (ssqMatrixView) ssqMatrixView.style.display = "none";
    if (ssqOmissionView) ssqOmissionView.style.display = "block";
    loadSSQOmissionData();
  });
}

if (manualFetchSsqBtn) {
  manualFetchSsqBtn.addEventListener("click", async () => {
    manualFetchSsqBtn.disabled = true;
    manualFetchSsqBtn.innerHTML = `<i class="ti ti-loader animate-spin"></i> 正在從網絡抓取官方最新雙色球...`;
    if (ssqFetchMsg) {
      ssqFetchMsg.style.display = "inline-flex";
      ssqFetchMsg.className = "badge pending";
      ssqFetchMsg.textContent = "連線官方彩票數據中...";
    }
    try {
      const res = await api("/api/ssq/fetch-latest", { method: "POST" });
      if (ssqFetchMsg) {
        ssqFetchMsg.className = res.success ? "badge success" : "badge failed";
        ssqFetchMsg.textContent = res.message || "雙色球網絡數據同步完成！";
      }
      if (res.last_sync_time && ssqLastSyncText && ssqLastSyncWrap) {
        ssqLastSyncWrap.style.display = "inline-flex";
        ssqLastSyncText.textContent = `最新拉取：${formatSyncTime(res.last_sync_time)}`;
      }
      ssqMatrixPage = 1;
      if (ssqTabOmission && ssqTabOmission.classList.contains("active")) {
        await loadSSQOmissionData();
      } else {
        await loadSSQData();
      }
    } catch (e) {
      if (ssqFetchMsg) {
        ssqFetchMsg.className = "badge failed";
        ssqFetchMsg.textContent = "同步失敗: " + e.message;
      }
    } finally {
      manualFetchSsqBtn.disabled = false;
      manualFetchSsqBtn.innerHTML = `<i class="ti ti-refresh"></i> 拉取最新開獎`;
    }
  });
}

const SSQ_PRIMES = new Set([2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31]);

function calculateSSQStats(reds, blue) {
  const sortedReds = [...(reds || [])].map(Number).sort((a, b) => a - b);
  const blueNum = Number(blue) || 0;
  const redSum = sortedReds.reduce((a, b) => a + b, 0);
  const totalSum = redSum + blueNum;
  const span = sortedReds.length >= 2 ? (sortedReds[sortedReds.length - 1] - sortedReds[0]) : 0;

  // 3-Zone: Zone 1 (01-11), Zone 2 (12-22), Zone 3 (23-33)
  const z1 = sortedReds.filter(n => n >= 1 && n <= 11).length;
  const z2 = sortedReds.filter(n => n >= 12 && n <= 22).length;
  const z3 = sortedReds.filter(n => n >= 23 && n <= 33).length;
  const zoneRatio = `${z1}:${z2}:${z3}`;

  // Big-Small: 01-16 (Small), 17-33 (Big)
  const bigCount = sortedReds.filter(n => n >= 17).length;
  const bigSmall = `${bigCount}:${6 - bigCount}`;

  // Odd-Even
  const oddCount = sortedReds.filter(n => n % 2 !== 0).length;
  const oddEven = `${oddCount}:${6 - oddCount}`;

  // Prime-Composite
  const primeCount = sortedReds.filter(n => SSQ_PRIMES.has(n)).length;
  const primeComp = `${primeCount}:${6 - primeCount}`;

  // 012-Road (Modulo 3)
  const r0 = sortedReds.filter(n => n % 3 === 0).length;
  const r1 = sortedReds.filter(n => n % 3 === 1).length;
  const r2 = sortedReds.filter(n => n % 3 === 2).length;
  const road012 = `${r0}:${r1}:${r2}`;

  // AC Complexity Value
  const diffs = new Set();
  for (let i = 0; i < sortedReds.length; i++) {
    for (let j = i + 1; j < sortedReds.length; j++) {
      diffs.add(Math.abs(sortedReds[j] - sortedReds[i]));
    }
  }
  const ac = Math.max(0, diffs.size - 5);

  // Consecutive numbers (连号)
  const consPairs = [];
  for (let i = 0; i < sortedReds.length - 1; i++) {
    if (sortedReds[i + 1] === sortedReds[i] + 1) {
      consPairs.push(`${String(sortedReds[i]).padStart(2, "0")}-${String(sortedReds[i+1]).padStart(2, "0")}`);
    }
  }
  const consecutive = consPairs.length > 0 ? consPairs.join(",") : "-";

  // Same tail (同尾号)
  const tails = {};
  for (const n of sortedReds) {
    const t = n % 10;
    tails[t] = (tails[t] || 0) + 1;
  }
  const sameTails = Object.entries(tails).filter(([t, count]) => count > 1).map(([t, count]) => `尾${t}(${count})`);
  const sameTailStr = sameTails.length > 0 ? sameTails.join(" ") : "-";

  // Blue attributes (大/小, 单/双, 012路)
  const blueBig = blueNum >= 9 ? "大" : "小";
  const blueOdd = blueNum % 2 !== 0 ? "单" : "双";
  const blueRoad = `${blueNum % 3}路`;
  const blueAttr = `${blueBig}·${blueOdd}·${blueRoad}`;

  return {
    sortedReds,
    blueNum,
    redSum,
    totalSum,
    span,
    zoneRatio,
    bigSmall,
    oddEven,
    primeComp,
    road012,
    ac,
    consecutive,
    sameTailStr,
    blueAttr
  };
}

async function loadSSQData() {
  if (!ssqMatrixView) return;
  ssqMatrixView.innerHTML = '<div class="empty"><i class="ti ti-loader animate-spin"></i> 載入雙色球走勢矩陣中...</div>';
  try {
    const res = await api(`/api/ssq/history?limit=100`);
    const list = res.data || [];
    ssqCachedData = list;
    if (res.last_sync_time && ssqLastSyncText && ssqLastSyncWrap) {
      ssqLastSyncWrap.style.display = "inline-flex";
      ssqLastSyncText.textContent = `最新拉取：${formatSyncTime(res.last_sync_time)}`;
    }
    if (!list.length) {
      ssqMatrixView.innerHTML = `<div class="empty">暫無雙色球歷史開獎記錄</div>`;
      return;
    }

    // Process omission numbers from oldest to newest
    const redOm = Array(34).fill(0);
    const blueOm = Array(17).fill(0);

    const orderedList = [...list].reverse(); // oldest to newest
    const rowsData = orderedList.map(item => {
      const reds = (item.red_balls || []).map(Number).filter(n => !isNaN(n));
      const blue = Number(item.blue_ball) || 0;
      const rSet = new Set(reds);

      const rCells = [];
      for (let i = 1; i <= 33; i++) {
        if (rSet.has(i)) {
          redOm[i] = 0;
          rCells.push(`<span class="ball-red ball-sm">${String(i).padStart(2, '0')}</span>`);
        } else {
          redOm[i]++;
          rCells.push(`<span class="omission-num" style="color: var(--apple-text-muted); font-size: 11px;">${redOm[i]}</span>`);
        }
      }

      const bCells = [];
      for (let i = 1; i <= 16; i++) {
        if (blue === i) {
          blueOm[i] = 0;
          bCells.push(`<span class="ball-blue ball-sm">${String(i).padStart(2, '0')}</span>`);
        } else {
          blueOm[i]++;
          bCells.push(`<span class="omission-num" style="color: var(--apple-text-muted); font-size: 11px;">${blueOm[i]}</span>`);
        }
      }

      const st = calculateSSQStats(reds, blue);

      return { item, rCells, bCells, st };
    });

    const displayRows = [...rowsData].reverse();
    const pageSize = ssqLimitMode === "all" ? displayRows.length : Number(ssqLimitMode) || 30;
    const totalPages = ssqLimitMode === "all" ? 1 : Math.max(1, Math.ceil(displayRows.length / pageSize));
    ssqMatrixPage = Math.min(Math.max(1, ssqMatrixPage), totalPages);
    const startIdx = (ssqMatrixPage - 1) * pageSize;
    const pageRows = displayRows.slice(startIdx, startIdx + pageSize);

    let matrixHtml = `
      <div class="dlt-matrix-table-scroll">
        <table class="trend-matrix-table" style="width: 100%; border-collapse: collapse; text-align: center;">
          <thead>
            <tr>
              <th rowspan="2" style="width: 80px;">期號</th>
              <th rowspan="2" style="width: 95px;">日期</th>
              <th colspan="33" style="background: rgba(255, 59, 48, 0.08); color: var(--apple-red); font-weight: 700; border-bottom: 1px solid var(--apple-border-subtle);">紅球走勢 (01-33)</th>
              <th colspan="16" style="background: rgba(0, 122, 255, 0.08); color: var(--apple-blue); font-weight: 700; border-bottom: 1px solid var(--apple-border-subtle);">藍球走勢 (01-16)</th>
              <th rowspan="2" style="width: 60px;">紅和值</th>
              <th rowspan="2" style="width: 60px;">全和值</th>
              <th rowspan="2" style="width: 50px;">跨度</th>
              <th rowspan="2" style="width: 65px;">三區比</th>
              <th rowspan="2" style="width: 60px;">大小比</th>
              <th rowspan="2" style="width: 60px;">奇偶比</th>
              <th rowspan="2" style="width: 60px;">質合比</th>
              <th rowspan="2" style="width: 65px;">012路</th>
              <th rowspan="2" style="width: 50px;">AC值</th>
              <th rowspan="2" style="width: 70px;">連號</th>
              <th rowspan="2" style="width: 85px;">同尾</th>
            </tr>
            <tr>
    `;

    for (let i = 1; i <= 33; i++) matrixHtml += `<th style="background: rgba(255, 59, 48, 0.04); font-size: 10px; padding: 3px 1px; min-width: 24px;">${String(i).padStart(2,'0')}</th>`;
    for (let i = 1; i <= 16; i++) matrixHtml += `<th style="background: rgba(0, 122, 255, 0.04); font-size: 10px; padding: 3px 1px; min-width: 24px;">${String(i).padStart(2,'0')}</th>`;
    matrixHtml += `</tr></thead><tbody>`;

    pageRows.forEach(row => {
      matrixHtml += `
        <tr>
          <td style="font-weight: 700; font-family: 'SF Mono', monospace; padding: 4px;">${escapeHtml(row.item.issue_code)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary); padding: 4px;">${escapeHtml(row.item.draw_date)}${row.item.draw_week ? ` <span style="opacity: 0.8;">(${escapeHtml(row.item.draw_week)})</span>` : ""}</td>
          ${row.rCells.map(c => `<td style="padding: 2px 1px;">${c}</td>`).join('')}
          ${row.bCells.map(c => `<td style="padding: 2px 1px;">${c}</td>`).join('')}
          <td style="font-weight: 700; color: var(--apple-text);">${row.st.redSum}</td>
          <td style="font-weight: 600; color: var(--apple-text-secondary);">${row.st.totalSum}</td>
          <td style="color: var(--apple-text-secondary);">${row.st.span}</td>
          <td style="font-size: 11px; font-weight: 600; color: var(--apple-blue);">${escapeHtml(row.st.zoneRatio)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary);">${escapeHtml(row.st.bigSmall)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary);">${escapeHtml(row.st.oddEven)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary);">${escapeHtml(row.st.primeComp)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary);">${escapeHtml(row.st.road012)}</td>
          <td style="font-weight: 700; color: var(--apple-orange);">${row.st.ac}</td>
          <td style="font-size: 11px; color: ${row.st.consecutive !== '-' ? 'var(--apple-red)' : 'var(--apple-text-muted)'}; font-weight: ${row.st.consecutive !== '-' ? '600' : 'normal'};">${escapeHtml(row.st.consecutive)}</td>
          <td style="font-size: 11px; color: ${row.st.sameTailStr !== '-' ? 'var(--apple-purple, #af52de)' : 'var(--apple-text-muted)'}; font-weight: ${row.st.sameTailStr !== '-' ? '600' : 'normal'};">${escapeHtml(row.st.sameTailStr)}</td>
        </tr>
      `;
    });

    matrixHtml += `
          </tbody>
        </table>
      </div>
    `;

    const paginationHtml = buildPaginationHTML({
      total: displayRows.length,
      currentPage: ssqMatrixPage,
      pageSize: ssqLimitMode,
      pageSizeOptions: [
        { value: "10", label: "10期/頁" },
        { value: "15", label: "15期/頁" },
        { value: "20", label: "20期/頁" },
        { value: "30", label: "30期/頁" },
        { value: "50", label: "50期/頁" },
        { value: "all", label: "全部" }
      ],
      dataPrefix: "ssq",
      unit: "期"
    });

    matrixHtml += paginationHtml;
    ssqMatrixView.innerHTML = matrixHtml;
  } catch (e) {
    ssqMatrixView.innerHTML = `<div class="empty" style="color: var(--apple-red);">載入失敗: ${escapeHtml(e.message)}</div>`;
  }
}

if (ssqMatrixView) {
  ssqMatrixView.addEventListener("change", (event) => {
    const select = event.target.closest("[data-ssq-size-select]");
    if (select) {
      ssqLimitMode = select.value;
      ssqMatrixPage = 1;
      loadSSQData();
      return;
    }
    const jumpInput = event.target.closest("[data-ssq-jump-input]");
    if (jumpInput) {
      const pageSize = ssqLimitMode === "all" ? ssqCachedData.length : Number(ssqLimitMode) || 30;
      const totalPages = ssqLimitMode === "all" ? 1 : Math.max(1, Math.ceil(ssqCachedData.length / pageSize));
      ssqMatrixPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
      loadSSQData();
      return;
    }
  });

  ssqMatrixView.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const jumpInput = event.target.closest("[data-ssq-jump-input]");
      if (jumpInput) {
        event.preventDefault();
        const pageSize = ssqLimitMode === "all" ? ssqCachedData.length : Number(ssqLimitMode) || 30;
        const totalPages = ssqLimitMode === "all" ? 1 : Math.max(1, Math.ceil(ssqCachedData.length / pageSize));
        ssqMatrixPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
        loadSSQData();
      }
    }
  });

  ssqMatrixView.addEventListener("click", (event) => {
    const navBtn = event.target.closest("[data-ssq-page-nav]");
    if (navBtn && !navBtn.disabled) {
      const pageSize = ssqLimitMode === "all" ? ssqCachedData.length : Number(ssqLimitMode) || 30;
      const totalPages = ssqLimitMode === "all" ? 1 : Math.max(1, Math.ceil(ssqCachedData.length / pageSize));
      if (navBtn.dataset.ssqPageNav === "prev") {
        ssqMatrixPage = Math.max(1, ssqMatrixPage - 1);
      } else {
        ssqMatrixPage = Math.min(totalPages, ssqMatrixPage + 1);
      }
      loadSSQData();
      return;
    }

    const gotoBtn = event.target.closest("[data-ssq-goto-page]");
    if (gotoBtn) {
      ssqMatrixPage = Number(gotoBtn.dataset.ssqGotoPage);
      loadSSQData();
      return;
    }
  });
}

async function loadSSQOmissionData() {
  if (!ssqOmissionView) return;
  ssqOmissionView.innerHTML = `<div class="empty"><i class="ti ti-loader animate-spin"></i> 計算遺漏與熱冷數據中...</div>`;
  try {
    const res = await api(`/api/ssq/omission?limit=100`);
    const redOm = res.red_omission || [];
    const blueOm = res.blue_omission || [];

    let html = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; align-items: start; padding: 12px;">
        <div class="apple-card" style="padding: 16px;">
          <h4 style="margin: 0 0 12px 0; font-size: 13.5px; font-weight: 700; color: var(--apple-red); display: flex; align-items: center; gap: 6px;">
            <span class="ball-red ball-sm" style="width: 18px; height: 18px; font-size: 10px;">紅</span> 紅球 33 碼當前遺漏與熱冷
          </h4>
          <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; text-align: center;">
            ${redOm.map(item => `
              <div style="padding: 6px 2px; border-radius: 6px; background: rgba(0,0,0,0.02); border: 1px solid var(--apple-border-subtle);">
                <div class="ball-red ball-sm" style="margin: 0 auto 4px auto;">${String(item.num).padStart(2,'0')}</div>
                <div style="font-size: 11px; font-weight: 700; color: ${item.omission > 10 ? 'var(--apple-red)' : 'var(--apple-text)'};">${item.omission}</div>
                <div style="font-size: 9.5px; color: var(--apple-text-secondary);">${item.hot_level || '溫'}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="apple-card" style="padding: 16px;">
          <h4 style="margin: 0 0 12px 0; font-size: 13.5px; font-weight: 700; color: var(--apple-blue); display: flex; align-items: center; gap: 6px;">
            <span class="ball-blue ball-sm" style="width: 18px; height: 18px; font-size: 10px;">藍</span> 藍球 16 碼當前遺漏與熱冷
          </h4>
          <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; text-align: center;">
            ${blueOm.map(item => `
              <div style="padding: 6px 2px; border-radius: 6px; background: rgba(0,0,0,0.02); border: 1px solid var(--apple-border-subtle);">
                <div class="ball-blue ball-sm" style="margin: 0 auto 4px auto;">${String(item.num).padStart(2,'0')}</div>
                <div style="font-size: 11px; font-weight: 700; color: ${item.omission > 8 ? 'var(--apple-blue)' : 'var(--apple-text)'};">${item.omission}</div>
                <div style="font-size: 9.5px; color: var(--apple-text-secondary);">${item.hot_level || '溫'}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    ssqOmissionView.innerHTML = html;
  } catch (e) {
    ssqOmissionView.innerHTML = `<div class="empty" style="color: var(--apple-red);">載入遺漏失敗: ${escapeHtml(e.message)}</div>`;
  }
}

// --------------------------------------------------------------------------
// 超級大樂透 (DLT) Module with Image 2 Pagination & Last Fetch Time
// --------------------------------------------------------------------------
const manualFetchDltBtn = document.querySelector("#manualFetchDltBtn");
const dltFetchMsg = document.querySelector("#dltFetchMsg");
const dltTabMatrix = document.querySelector("#dltTabMatrix");
const dltTabOmission = document.querySelector("#dltTabOmission");
const dltMatrixView = document.querySelector("#dltMatrixView");
const dltOmissionView = document.querySelector("#dltOmissionView");
const dltLastSyncWrap = document.querySelector("#dltLastSyncWrap");
const dltLastSyncText = document.querySelector("#dltLastSyncText");

let dltMatrixPage = 1;
let dltLimitMode = "30";
let dltCachedData = [];

if (dltTabMatrix && dltTabOmission) {
  dltTabMatrix.addEventListener("click", () => {
    dltMatrixPage = 1;
    dltTabMatrix.classList.add("active");
    dltTabOmission.classList.remove("active");
    if (dltMatrixView) dltMatrixView.style.display = "block";
    if (dltOmissionView) dltOmissionView.style.display = "none";
    loadDLTData();
  });
  dltTabOmission.addEventListener("click", () => {
    dltTabOmission.classList.add("active");
    dltTabMatrix.classList.remove("active");
    if (dltMatrixView) dltMatrixView.style.display = "none";
    if (dltOmissionView) dltOmissionView.style.display = "block";
    loadDLTOmissionData();
  });
}

if (manualFetchDltBtn) {
  manualFetchDltBtn.addEventListener("click", async () => {
    manualFetchDltBtn.disabled = true;
    manualFetchDltBtn.innerHTML = `<i class="ti ti-loader animate-spin"></i> 正在從網絡抓取官方最新大樂透...`;
    if (dltFetchMsg) {
      dltFetchMsg.style.display = "inline-flex";
      dltFetchMsg.className = "badge pending";
      dltFetchMsg.textContent = "連線官方體彩數據中...";
    }
    try {
      const res = await api("/api/dlt/fetch-latest", { method: "POST" });
      if (dltFetchMsg) {
        dltFetchMsg.className = res.success ? "badge success" : "badge failed";
        dltFetchMsg.textContent = res.message || "大樂透網絡數據同步完成！";
      }
      if (res.last_sync_time && dltLastSyncText && dltLastSyncWrap) {
        dltLastSyncWrap.style.display = "inline-flex";
        dltLastSyncText.textContent = `最新拉取：${formatSyncTime(res.last_sync_time)}`;
      }
      dltMatrixPage = 1;
      await loadDLTData();
    } catch (e) {
      if (dltFetchMsg) {
        dltFetchMsg.className = "badge failed";
        dltFetchMsg.textContent = "同步失敗: " + e.message;
      }
    } finally {
      manualFetchDltBtn.disabled = false;
      manualFetchDltBtn.innerHTML = `<i class="ti ti-refresh"></i> 拉取最新開獎`;
    }
  });
}

async function loadDLTData() {
  if (!dltMatrixView) return;
  dltMatrixView.innerHTML = `<div class="empty"><i class="ti ti-loader animate-spin"></i> 載入大樂透走勢網格中...</div>`;
  try {
    const res = await api(`/api/dlt/history?limit=100`);
    dltCachedData = res.data || [];
    if (res.last_sync_time && dltLastSyncText && dltLastSyncWrap) {
      dltLastSyncWrap.style.display = "inline-flex";
      dltLastSyncText.textContent = `最新拉取：${formatSyncTime(res.last_sync_time)}`;
    }
    if (!dltCachedData.length) {
      dltMatrixView.innerHTML = `<div class="empty">暫無體彩大樂透記錄</div>`;
      return;
    }

    const reversed = [...dltCachedData].reverse();
    const frontOm = {}; for (let i = 1; i <= 35; i++) frontOm[i] = 0;
    const backOm = {}; for (let i = 1; i <= 12; i++) backOm[i] = 0;

    const rowsData = reversed.map(item => {
      const fSet = new Set(item.front);
      const bSet = new Set(item.back);

      const fCells = [];
      for (let i = 1; i <= 35; i++) {
        if (fSet.has(i)) {
          frontOm[i] = 0;
          fCells.push(`<span class="ball-red ball-sm">${String(i).padStart(2,'0')}</span>`);
        } else {
          frontOm[i]++;
          fCells.push(`<span class="omission-num" style="color: var(--apple-text-muted); font-size: 11px;">${frontOm[i]}</span>`);
        }
      }

      const bCells = [];
      for (let i = 1; i <= 12; i++) {
        if (bSet.has(i)) {
          backOm[i] = 0;
          bCells.push(`<span class="ball-blue ball-sm">${String(i).padStart(2,'0')}</span>`);
        } else {
          backOm[i]++;
          bCells.push(`<span class="omission-num" style="color: var(--apple-text-muted); font-size: 11px;">${backOm[i]}</span>`);
        }
      }

      return { item, fCells, bCells };
    });

    const displayRows = [...rowsData].reverse();
    const pageSize = dltLimitMode === "all" ? displayRows.length : Number(dltLimitMode) || 30;
    const totalPages = dltLimitMode === "all" ? 1 : Math.max(1, Math.ceil(displayRows.length / pageSize));
    dltMatrixPage = Math.min(Math.max(1, dltMatrixPage), totalPages);
    const startIdx = (dltMatrixPage - 1) * pageSize;
    const pageRows = displayRows.slice(startIdx, startIdx + pageSize);

    let matrixHtml = `
      <div class="dlt-matrix-table-scroll">
        <table class="trend-matrix-table" style="width: 100%; border-collapse: collapse; text-align: center;">
          <thead>
            <tr>
              <th rowspan="2" style="width: 80px;">期號</th>
              <th rowspan="2" style="width: 95px;">日期</th>
              <th colspan="35" style="background: rgba(255, 59, 48, 0.08); color: var(--apple-red); font-weight: 700; border-bottom: 1px solid var(--apple-border-subtle);">前區走勢 (01-35)</th>
              <th colspan="12" style="background: rgba(0, 122, 255, 0.08); color: var(--apple-blue); font-weight: 700; border-bottom: 1px solid var(--apple-border-subtle);">後區走勢 (01-12)</th>
              <th rowspan="2" style="width: 60px;">和值</th>
              <th rowspan="2" style="width: 50px;">跨度</th>
              <th rowspan="2" style="width: 70px;">三區比</th>
            </tr>
            <tr>
    `;

    for (let i = 1; i <= 35; i++) matrixHtml += `<th style="background: rgba(255, 59, 48, 0.04); font-size: 10px; padding: 3px 1px; min-width: 24px;">${String(i).padStart(2,'0')}</th>`;
    for (let i = 1; i <= 12; i++) matrixHtml += `<th style="background: rgba(0, 122, 255, 0.04); font-size: 10px; padding: 3px 1px; min-width: 24px;">${String(i).padStart(2,'0')}</th>`;
    matrixHtml += `</tr></thead><tbody>`;

    pageRows.forEach(row => {
      matrixHtml += `
        <tr>
          <td style="font-weight: 700; font-family: 'SF Mono', monospace; padding: 4px;">${escapeHtml(row.item.draw_num)}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary); padding: 4px;">${escapeHtml(row.item.draw_time)}</td>
          ${row.fCells.map(c => `<td style="padding: 2px 1px;">${c}</td>`).join('')}
          ${row.bCells.map(c => `<td style="padding: 2px 1px;">${c}</td>`).join('')}
          <td style="font-weight: 700; color: var(--apple-text);">${row.item.front_sum}</td>
          <td style="color: var(--apple-text-secondary);">${row.item.front_span}</td>
          <td style="font-size: 11px; color: var(--apple-text-secondary);">${escapeHtml(row.item.zone_ratio)}</td>
        </tr>
      `;
    });

    matrixHtml += `
          </tbody>
        </table>
      </div>
    `;

    const paginationHtml = buildPaginationHTML({
      total: displayRows.length,
      currentPage: dltMatrixPage,
      pageSize: dltLimitMode,
      pageSizeOptions: [
        { value: "10", label: "10期/頁" },
        { value: "15", label: "15期/頁" },
        { value: "20", label: "20期/頁" },
        { value: "30", label: "30期/頁" },
        { value: "50", label: "50期/頁" },
        { value: "all", label: "全部" }
      ],
      dataPrefix: "dlt",
      unit: "期"
    });

    matrixHtml += paginationHtml;
    dltMatrixView.innerHTML = matrixHtml;
  } catch (e) {
    dltMatrixView.innerHTML = `<div class="empty" style="color: var(--apple-red);">載入失敗: ${escapeHtml(e.message)}</div>`;
  }
}

if (dltMatrixView) {
  dltMatrixView.addEventListener("change", (event) => {
    const select = event.target.closest("[data-dlt-size-select]");
    if (select) {
      dltLimitMode = select.value;
      dltMatrixPage = 1;
      loadDLTData();
      return;
    }
    const jumpInput = event.target.closest("[data-dlt-jump-input]");
    if (jumpInput) {
      const pageSize = dltLimitMode === "all" ? dltCachedData.length : Number(dltLimitMode) || 30;
      const totalPages = dltLimitMode === "all" ? 1 : Math.max(1, Math.ceil(dltCachedData.length / pageSize));
      dltMatrixPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
      loadDLTData();
      return;
    }
  });

  dltMatrixView.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const jumpInput = event.target.closest("[data-dlt-jump-input]");
      if (jumpInput) {
        event.preventDefault();
        const pageSize = dltLimitMode === "all" ? dltCachedData.length : Number(dltLimitMode) || 30;
        const totalPages = dltLimitMode === "all" ? 1 : Math.max(1, Math.ceil(dltCachedData.length / pageSize));
        dltMatrixPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
        loadDLTData();
      }
    }
  });

  dltMatrixView.addEventListener("click", (event) => {
    const navBtn = event.target.closest("[data-dlt-page-nav]");
    if (navBtn && !navBtn.disabled) {
      const pageSize = dltLimitMode === "all" ? dltCachedData.length : Number(dltLimitMode) || 30;
      const totalPages = dltLimitMode === "all" ? 1 : Math.max(1, Math.ceil(dltCachedData.length / pageSize));
      if (navBtn.dataset.dltPageNav === "prev") {
        dltMatrixPage = Math.max(1, dltMatrixPage - 1);
      } else {
        dltMatrixPage = Math.min(totalPages, dltMatrixPage + 1);
      }
      loadDLTData();
      return;
    }

    const gotoBtn = event.target.closest("[data-dlt-goto-page]");
    if (gotoBtn) {
      dltMatrixPage = Number(gotoBtn.dataset.dltGotoPage);
      loadDLTData();
      return;
    }
  });
}

async function loadDLTOmissionData() {
  if (!dltOmissionView) return;
  dltOmissionView.innerHTML = `<div class="empty"><i class="ti ti-loader animate-spin"></i> 計算遺漏與熱冷數據中...</div>`;
  try {
    const res = await api(`/api/dlt/omission?limit=100`);
    const frontOm = res.front_omission || [];
    const backOm = res.back_omission || [];

    let html = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; align-items: start; padding: 12px;">
        <div class="apple-card" style="padding: 16px;">
          <h4 style="margin: 0 0 12px 0; font-size: 13.5px; font-weight: 700; color: var(--apple-red); display: flex; align-items: center; gap: 6px;">
            <span class="ball-red ball-sm" style="width: 18px; height: 18px; font-size: 10px;">前</span> 前區 35 碼當前遺漏與熱冷
          </h4>
          <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; text-align: center;">
            ${frontOm.map(item => `
              <div style="padding: 6px 2px; border-radius: 6px; background: rgba(0,0,0,0.02); border: 1px solid var(--apple-border-subtle);">
                <div class="ball-red ball-sm" style="margin: 0 auto 4px auto;">${String(item.num).padStart(2,'0')}</div>
                <div style="font-size: 11px; font-weight: 700; color: ${item.omission > 10 ? 'var(--apple-red)' : 'var(--apple-text)'};">${item.omission}</div>
                <div style="font-size: 9.5px; color: var(--apple-text-secondary);">${item.hot_level || '溫'}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="apple-card" style="padding: 16px;">
          <h4 style="margin: 0 0 12px 0; font-size: 13.5px; font-weight: 700; color: var(--apple-blue); display: flex; align-items: center; gap: 6px;">
            <span class="ball-blue ball-sm" style="width: 18px; height: 18px; font-size: 10px;">後</span> 後區 12 碼當前遺漏與熱冷
          </h4>
          <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; text-align: center;">
            ${backOm.map(item => `
              <div style="padding: 6px 2px; border-radius: 6px; background: rgba(0,0,0,0.02); border: 1px solid var(--apple-border-subtle);">
                <div class="ball-blue ball-sm" style="margin: 0 auto 4px auto;">${String(item.num).padStart(2,'0')}</div>
                <div style="font-size: 11px; font-weight: 700; color: ${item.omission > 8 ? 'var(--apple-blue)' : 'var(--apple-text)'};">${item.omission}</div>
                <div style="font-size: 9.5px; color: var(--apple-text-secondary);">${item.hot_level || '溫'}</div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
    dltOmissionView.innerHTML = html;
  } catch (e) {
    dltOmissionView.innerHTML = `<div class="empty" style="color: var(--apple-red);">載入遺漏失敗: ${escapeHtml(e.message)}</div>`;
  }
}

// --------------------------------------------------------------------------
// 全局執行記錄 (Global Runs) Module with Image 2 Pagination
// --------------------------------------------------------------------------
const globalRunsContainer = document.querySelector("#globalRunsContainer");
const refreshGlobalRunsBtn = document.querySelector("#refreshGlobalRunsBtn");
const filterAgent = document.querySelector("#globalFilterAgent");
const filterStatus = document.querySelector("#globalFilterStatus");
const filterTrigger = document.querySelector("#globalFilterTrigger");

let globalRunsOffset = 0;
let globalRunsTotal = 0;
let globalRunsData = [];
let globalRunsLimitMode = "20";

async function loadGlobalRuns() {
  if (!globalRunsContainer) return;
  const agentId = filterAgent ? filterAgent.value : "all";
  const status = filterStatus ? filterStatus.value : "all";
  const triggerType = filterTrigger ? filterTrigger.value : "all";
  const limitMode = globalRunsLimitMode;

  globalRunsContainer.innerHTML = '<div class="empty"><i class="ti ti-loader animate-spin"></i> 載入全局執行記錄中...</div>';

  try {
    const query = new URLSearchParams({
      agent_id: agentId,
      status: status,
      trigger_type: triggerType,
      limit: limitMode,
      offset: String(globalRunsOffset),
      _t: String(Date.now())
    });
    const payload = await api(`/api/runs?${query.toString()}`);
    globalRunsData = payload.runs || [];
    globalRunsTotal = payload.total || 0;
    renderGlobalRuns(globalRunsData, payload.has_next, limitMode);
  } catch (err) {
    globalRunsContainer.innerHTML = `<div class="empty" style="color: var(--apple-red);">${escapeHtml(err.message)}</div>`;
  }
}

function renderGlobalRuns(runs, hasNext, limitMode) {
  if (!globalRunsContainer) return;
  if (!runs || !runs.length) {
    globalRunsContainer.innerHTML = '<div class="empty">暫無符合條件的執行記錄</div>';
    return;
  }

  const limit = limitMode === "all" ? globalRunsTotal : Number(limitMode) || 20;
  const curPage = limitMode === "all" ? 1 : Math.floor(globalRunsOffset / limit) + 1;
  const paginationHtml = buildPaginationHTML({
    total: globalRunsTotal,
    currentPage: curPage,
    pageSize: limitMode,
    pageSizeOptions: [
      { value: "10", label: "10項/頁" },
      { value: "20", label: "20項/頁" },
      { value: "50", label: "50項/頁" },
      { value: "100", label: "100項/頁" },
      { value: "all", label: "全部" }
    ],
    dataPrefix: "global-runs",
    unit: "項"
  });

  globalRunsContainer.innerHTML = `
    <div class="runs-table-wrap">
      <table class="runs-table">
        <thead>
          <tr>
            <th class="col-run-time">時間</th>
            <th class="col-run-task">子任務</th>
            <th class="col-run-status">狀態</th>
            <th class="col-run-trigger">觸發</th>
            <th class="col-run-notify">TG 通知</th>
            <th class="col-run-duration">耗時</th>
            <th class="col-run-summary">結果摘要</th>
          </tr>
        </thead>
        <tbody>
          ${runs.map(renderGlobalRunRow).join("")}
        </tbody>
      </table>
    </div>
    ${paginationHtml}
  `;
}

function renderGlobalRunRow(run) {
  let triggerLabel = "手動";
  if (run.trigger_type === "schedule") {
    triggerLabel = "計劃";
  } else if (run.trigger_type && run.trigger_type !== "manual") {
    triggerLabel = run.trigger_type;
  }

  let notifyLabel = "";
  const ns = (run.notify_status || "").toLowerCase();
  if (ns === "sent" || ns === "success") {
    notifyLabel = '<span class="badge success">已發送</span>';
  } else if (ns === "failed") {
    notifyLabel = `<span class="badge failed" style="cursor: help;" title="${escapeHtml(run.notify_error || '未知錯誤')}">發送失敗 ❓</span>`;
  } else if (ns === "skipped") {
    notifyLabel = '<span class="badge" style="background: #e2e8f0; color: #4a5568;">已略過</span>';
  } else {
    notifyLabel = '<span class="badge" style="background: transparent; border: 1px solid var(--line); color: var(--muted);">未發送</span>';
  }

  const isBuildersDigest = run.task_id === "builders.daily_digest";
  const reportUrl = run.report_url || (isBuildersDigest ? (findTask("builders.daily_digest")?.report_url || "/reports/builders/latest.html?token=b_sec_builders_2026") : null);
  const summaryText = run.summary || run.stderr || run.stdout || "無";

  return `
    <tr data-run-id="${escapeHtml(run.id)}">
      <td class="col-run-time">${escapeHtml(formatDate(run.started_at))}</td>
      <td class="col-run-task">
        <strong>${escapeHtml(run.task_name || run.task_id)}</strong>
        <span class="subtask-id">${escapeHtml(run.task_id)}${run.agent_name ? ` · ${escapeHtml(run.agent_name)}` : ''}</span>
      </td>
      <td class="col-run-status">${statusBadge(run.status)}</td>
      <td class="col-run-trigger">${escapeHtml(triggerLabel)}</td>
      <td class="col-run-notify">${notifyLabel}</td>
      <td class="col-run-duration">${escapeHtml(formatDuration(run.duration_ms))}</td>
      <td class="col-run-summary run-summary">
        <div class="run-summary-box">
          <div class="run-summary-text">${escapeHtml(summaryText)}</div>
          ${reportUrl ? `
            <div class="run-summary-more">
              <a class="run-report-btn" href="${escapeHtml(reportUrl)}" target="_blank" title="查看完整資訊報告">
                <i class="ti ti-external-link"></i> 查看更多（完整內容）
              </a>
            </div>
          ` : ''}
          <div class="run-row-tools">
            <button class="run-mini-action" type="button" data-action="view-run-log" data-run-id="${escapeHtml(run.id)}" title="查看日誌">日誌</button>
            <button class="run-mini-action danger" type="button" data-action="delete-run" data-run-id="${escapeHtml(run.id)}" title="刪除記錄">刪除</button>
          </div>
        </div>
      </td>
    </tr>
  `;
}

if (refreshGlobalRunsBtn) {
  refreshGlobalRunsBtn.addEventListener("click", () => {
    globalRunsOffset = 0;
    loadGlobalRuns();
  });
}
if (filterAgent) filterAgent.addEventListener("change", () => { globalRunsOffset = 0; loadGlobalRuns(); });
if (filterStatus) filterStatus.addEventListener("change", () => { globalRunsOffset = 0; loadGlobalRuns(); });
if (filterTrigger) filterTrigger.addEventListener("change", () => { globalRunsOffset = 0; loadGlobalRuns(); });

if (globalRunsContainer) {
  globalRunsContainer.addEventListener("change", (event) => {
    const sizeSelect = event.target.closest("[data-global-runs-size-select]");
    if (sizeSelect) {
      globalRunsLimitMode = sizeSelect.value;
      globalRunsOffset = 0;
      loadGlobalRuns();
      return;
    }
    const jumpInput = event.target.closest("[data-global-runs-jump-input]");
    if (jumpInput) {
      const limit = globalRunsLimitMode === "all" ? globalRunsTotal : Number(globalRunsLimitMode) || 20;
      const totalPages = globalRunsLimitMode === "all" ? 1 : Math.max(1, Math.ceil(globalRunsTotal / limit));
      const targetPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
      globalRunsOffset = (targetPage - 1) * limit;
      loadGlobalRuns();
      return;
    }
  });

  globalRunsContainer.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const jumpInput = event.target.closest("[data-global-runs-jump-input]");
      if (jumpInput) {
        event.preventDefault();
        const limit = globalRunsLimitMode === "all" ? globalRunsTotal : Number(globalRunsLimitMode) || 20;
        const totalPages = globalRunsLimitMode === "all" ? 1 : Math.max(1, Math.ceil(globalRunsTotal / limit));
        const targetPage = Math.min(totalPages, Math.max(1, Number(jumpInput.value) || 1));
        globalRunsOffset = (targetPage - 1) * limit;
        loadGlobalRuns();
      }
    }
  });

  globalRunsContainer.addEventListener("click", (event) => {
    const navBtn = event.target.closest("[data-global-runs-page-nav]");
    if (navBtn && !navBtn.disabled) {
      const limit = globalRunsLimitMode === "all" ? globalRunsTotal : Number(globalRunsLimitMode) || 20;
      if (navBtn.dataset.globalRunsPageNav === "prev") {
        globalRunsOffset = Math.max(0, globalRunsOffset - limit);
      } else {
        globalRunsOffset += limit;
      }
      loadGlobalRuns();
      return;
    }

    const gotoBtn = event.target.closest("[data-global-runs-goto-page]");
    if (gotoBtn) {
      const targetPage = Number(gotoBtn.dataset.globalRunsGotoPage);
      const limit = globalRunsLimitMode === "all" ? globalRunsTotal : Number(globalRunsLimitMode) || 20;
      globalRunsOffset = (targetPage - 1) * limit;
      loadGlobalRuns();
      return;
    }

    const viewLogBtn = event.target.closest("[data-action='view-run-log']");
    if (viewLogBtn) {
      openRunLogModal(viewLogBtn.dataset.runId, globalRunsData);
      return;
    }

    const deleteBtn = event.target.closest("[data-action='delete-run']");
    if (deleteBtn) {
      if (confirm("確定要刪除這條執行記錄嗎？")) {
        deleteRun(deleteBtn.dataset.runId, deleteBtn).then(() => loadGlobalRuns());
      }
      return;
    }

    const runRow = event.target.closest("tr[data-run-id]");
    if (runRow && !event.target.closest("button, a, input, select")) {
      openRunLogModal(runRow.dataset.runId, globalRunsData);
      return;
    }
  });
}

// --------------------------------------------------------------------------
// 系統告警中心 (Alerts Hub) Module
// --------------------------------------------------------------------------
const globalAlertsContainer = document.querySelector("#globalAlertsContainer");
const refreshGlobalAlertsBtn = document.querySelector("#refreshGlobalAlertsBtn");

async function loadGlobalAlerts() {
  if (!globalAlertsContainer) return;
  globalAlertsContainer.innerHTML = '<div class="empty"><i class="ti ti-loader animate-spin"></i> 載入系統告警中...</div>';
  try {
    const payload = await api(`/api/health?_t=${Date.now()}`);
    renderGlobalAlerts(payload);
  } catch (err) {
    globalAlertsContainer.innerHTML = `<div class="empty" style="color: var(--apple-red);">${escapeHtml(err.message)}</div>`;
  }
}

function renderGlobalAlerts(healthData) {
  if (!globalAlertsContainer) return;
  const alerts = [];

  const mfood = healthData?.mfood || {};
  if (mfood.token_state === "invalid" || mfood.token_state === "degraded" || mfood.token_state === "unconfigured") {
    alerts.push({
      level: "error",
      title: "mFood Token 狀態異常",
      message: `當前 Token 狀態為【${mfood.token_state}】，最近錯誤：${mfood.last_error || "未配置或已過期"}`,
      time: mfood.last_check_time || "剛才"
    });
  }

  const tg = healthData?.telegram || {};
  if (tg.status === "error") {
    alerts.push({
      level: "error",
      title: "Telegram Bot 連線告警",
      message: tg.message || "無法與 Telegram Bot 伺服器通訊",
      time: "剛才"
    });
  }

  if (alerts.length === 0) {
    globalAlertsContainer.innerHTML = `
      <div class="empty" style="padding: 48px 16px;">
        <div style="font-size: 40px; margin-bottom: 12px;">✅</div>
        <div style="font-size: 15px; font-weight: 600; color: var(--apple-text);">系統運行一切正常</div>
        <div style="font-size: 13px; color: var(--apple-text-secondary); margin-top: 6px;">目前未檢測到任何服務中斷、Token 異常或近期執行失敗。</div>
      </div>
    `;
    return;
  }

  globalAlertsContainer.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 12px;">
      ${alerts.map(a => `
        <div class="apple-card" style="padding: 16px; border-left: 4px solid var(--apple-red);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <strong style="font-size: 14px; color: var(--apple-text);">${escapeHtml(a.title)}</strong>
            <span class="badge failed">${escapeHtml(a.time)}</span>
          </div>
          <div style="font-size: 13px; color: var(--apple-text-secondary);">${escapeHtml(a.message)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

if (refreshGlobalAlertsBtn) refreshGlobalAlertsBtn.addEventListener("click", loadGlobalAlerts);

// --------------------------------------------------------------------------
// Telegram Hub & AI Jobs Modules
// --------------------------------------------------------------------------
const adminUpdatesList = document.querySelector("#adminUpdatesList");
const refreshAdminTelegramBtn = document.querySelector("#refreshAdminTelegramBtn");
const adminToggleTelegramBtn = document.querySelector("#adminToggleTelegramBtn");
const adminPollTelegramBtn = document.querySelector("#adminPollTelegramBtn");
const adminTelegramPollMsg = document.querySelector("#adminTelegramPollMsg");
const adminAiJobsList = document.querySelector("#adminAiJobsList");
const refreshAdminAiBtn = document.querySelector("#refreshAdminAiBtn");

let adminExpandedUpdateIds = new Set();
let adminTelegramUpdates = [];
let adminTelegramRunning = false;

async function loadAdminTelegram() {
  const payload = await api("/api/telegram/listener");
  updateAdminTelegramUI(payload.listener || {});
}

function updateAdminTelegramUI(listener) {
  adminTelegramRunning = Boolean(listener.running || listener.enabled);
  adminTelegramUpdates = listener.updates || listener.recent_updates || [];

  const botEl = document.querySelector("#adminTelegramBot");
  if (botEl) {
    botEl.textContent = listener.bot_username ? `@${listener.bot_username}` : (listener.bot_token_configured ? "已配置" : "未配置");
  }

  const defaultChatEl = document.querySelector("#adminTelegramDefaultChat");
  if (defaultChatEl) {
    defaultChatEl.textContent = listener.default_chat_id || "未指定";
  }

  const sendChatInput = document.querySelector("#adminSendChatId");
  if (sendChatInput && !sendChatInput.value && listener.default_chat_id) {
    sendChatInput.placeholder = `默認：${listener.default_chat_id}`;
  }

  const lastPollEl = document.querySelector("#adminTelegramLastPoll");
  if (lastPollEl) {
    if (listener.last_poll_at) {
      const d = new Date(listener.last_poll_at);
      lastPollEl.textContent = isNaN(d.getTime()) ? listener.last_poll_at : d.toLocaleString();
    } else {
      lastPollEl.textContent = "尚未輪詢";
    }
  }

  const badgeEl = document.querySelector("#adminTelegramBadge");
  if (badgeEl) {
    badgeEl.textContent = adminTelegramRunning ? "監聽中" : "已停止";
    badgeEl.className = adminTelegramRunning ? "badge bg-success-lt text-success" : "badge bg-secondary-lt text-secondary";
  }

  const errorCard = document.querySelector("#adminTelegramErrorCard");
  const errorEl = document.querySelector("#adminTelegramError");
  if (errorCard && errorEl) {
    if (listener.last_error) {
      errorCard.style.display = "block";
      errorEl.textContent = listener.last_error;
    } else {
      errorCard.style.display = "none";
    }
  }

  if (adminToggleTelegramBtn) {
    adminToggleTelegramBtn.textContent = adminTelegramRunning ? "停止監聽" : "啟動監聽";
    adminToggleTelegramBtn.className = adminTelegramRunning ? "button danger small" : "button primary small";
  }
  renderAdminUpdates(adminTelegramUpdates);
}

function renderAdminUpdates(updates) {
  if (!adminUpdatesList) return;
  if (!updates.length) {
    adminUpdatesList.innerHTML = '<div class="empty">暫無訊息</div>';
    return;
  }
  adminUpdatesList.innerHTML = updates.map((update) => {
    const id = String(update.update_id ?? "");
    const expanded = adminExpandedUpdateIds.has(id);
    return `<article class="update-item${update.is_mention ? " mention" : ""}">
      <div class="update-item-header"><span class="update-item-sender">來自：${escapeHtml(update.from_name || "未知")}（ID：${escapeHtml(update.from_id || "無")}）</span><span>${escapeHtml(update.received_at ? new Date(update.received_at).toLocaleString() : "未知時間")}</span></div>
      <div class="update-item-text">${escapeHtml(update.text || "[空內容]")}</div>
      <div class="update-item-meta"><span>對話：${escapeHtml(update.chat_title || "個人對話")}（ID：${escapeHtml(update.chat_id || "無")}）</span><button class="update-item-raw-btn" type="button" data-admin-toggle-raw="${escapeHtml(id)}">${expanded ? "收起原始 JSON" : "查看原始 JSON"}</button></div>
      <pre class="update-item-raw-content" style="display:${expanded ? "block" : "none"};">${escapeHtml(JSON.stringify(update.raw || {}, null, 2))}</pre>
    </article>`;
  }).join("");
}

if (adminUpdatesList) {
  adminUpdatesList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-admin-toggle-raw]");
    if (!button) return;
    const id = button.dataset.adminToggleRaw;
    if (adminExpandedUpdateIds.has(id)) adminExpandedUpdateIds.delete(id); else adminExpandedUpdateIds.add(id);
    renderAdminUpdates(adminTelegramUpdates);
  });
}

// 快捷模版插入
document.addEventListener("click", (e) => {
  const quickBtn = e.target.closest("[data-quick-msg]");
  if (quickBtn) {
    const textarea = document.querySelector("#adminSendText");
    if (textarea) {
      textarea.value = quickBtn.dataset.quickMsg;
      textarea.focus();
    }
  }
});

// 发送 Telegram 消息表单
const adminSendTelegramForm = document.querySelector("#adminSendTelegramForm");
if (adminSendTelegramForm) {
  adminSendTelegramForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const sendBtn = document.querySelector("#adminSendMsgBtn");
    const resultMsg = document.querySelector("#adminSendResultMsg");
    const chatId = document.querySelector("#adminSendChatId")?.value.trim();
    const text = document.querySelector("#adminSendText")?.value.trim();
    if (!text) {
      alert("請輸入訊息內容");
      return;
    }
    if (sendBtn) sendBtn.disabled = true;
    if (resultMsg) {
      resultMsg.textContent = "發送中...";
      resultMsg.style.color = "var(--apple-text-secondary)";
    }
    try {
      const res = await api("/api/telegram/send", {
        method: "POST",
        body: JSON.stringify({ chat_id: chatId, text })
      });
      if (resultMsg) {
        resultMsg.textContent = "✓ 發送成功";
        resultMsg.style.color = "var(--apple-green)";
      }
      const textarea = document.querySelector("#adminSendText");
      if (textarea) textarea.value = "";
    } catch (err) {
      if (resultMsg) {
        resultMsg.textContent = `✗ 發送失敗: ${err.message}`;
        resultMsg.style.color = "var(--apple-red)";
      }
    } finally {
      if (sendBtn) sendBtn.disabled = false;
    }
  });
}

if (refreshAdminTelegramBtn) refreshAdminTelegramBtn.addEventListener("click", () => loadAdminTelegram().catch((error) => alert(error.message)));
if (adminToggleTelegramBtn) {
  adminToggleTelegramBtn.addEventListener("click", async () => {
    adminToggleTelegramBtn.disabled = true;
    try {
      const payload = await api("/api/telegram/listener", { method: "POST", body: JSON.stringify({ enabled: !adminTelegramRunning }) });
      updateAdminTelegramUI(payload.listener || {});
    } catch (error) { alert(error.message); }
    finally { adminToggleTelegramBtn.disabled = false; }
  });
}

if (adminPollTelegramBtn) {
  adminPollTelegramBtn.addEventListener("click", async () => {
    adminPollTelegramBtn.disabled = true;
    if (adminTelegramPollMsg) {
      adminTelegramPollMsg.textContent = "正在拉取...";
      adminTelegramPollMsg.className = "health-test-message";
    }
    try {
      const payload = await api("/api/telegram/listener/poll", { method: "POST" });
      updateAdminTelegramUI(payload.listener || {});
      await loadAdminAiJobs();
      const poll = payload.listener?.poll || {};
      const received = Number(poll.received || 0);
      const saved = Number(poll.saved || 0);
      if (adminTelegramPollMsg) {
        adminTelegramPollMsg.textContent = received ? `收到 ${received} 條，新增 ${saved} 條` : "暫無新訊息";
        adminTelegramPollMsg.className = "health-test-message success";
      }
    } catch (error) {
      if (adminTelegramPollMsg) {
        adminTelegramPollMsg.textContent = `拉取失敗：${error.message}`;
        adminTelegramPollMsg.className = "health-test-message error";
      }
    }
    finally { adminPollTelegramBtn.disabled = false; }
  });
}

async function loadAdminAiJobs() {
  const payload = await api("/api/telegram/ai-jobs");
  renderAdminAiJobs(payload.jobs || []);
}

function renderAdminAiJobs(jobs) {
  if (!adminAiJobsList) return;
  if (!jobs.length) {
    adminAiJobsList.innerHTML = '<div class="empty">暫無 AI 作業</div>';
    return;
  }
  adminAiJobsList.innerHTML = jobs.map((job) => `
    <article class="job-item">
      <div class="job-item-header"><strong>作業 #${escapeHtml(job.id)}</strong><span class="badge ${escapeHtml(job.status || "pending")}">${escapeHtml(job.status || "pending")}</span></div>
      <div class="job-item-prompt">${escapeHtml(job.prompt || "")}</div>
      <div class="job-item-meta"><span>模型：${escapeHtml(job.model || "默認")}</span><span>建立時間：${escapeHtml(job.created_at ? new Date(job.created_at).toLocaleString() : "")}</span></div>
      ${job.response_text ? `<div class="job-item-response">${escapeHtml(job.response_text)}</div>` : ""}
      ${job.error_text ? `<div class="job-item-error">錯誤：${escapeHtml(job.error_text)}</div>` : ""}
    </article>
  `).join("");
}

if (refreshAdminAiBtn) refreshAdminAiBtn.addEventListener("click", () => loadAdminAiJobs().catch((error) => alert(error.message)));

// --------------------------------------------------------------------------
// 健康診斷 (Health) Module
// --------------------------------------------------------------------------
const healthStatusGrid = document.querySelector("#healthStatusGrid");
const healthTestBtn = document.querySelector("#healthTestBtn");
const healthTestMsg = document.querySelector("#healthTestMsg");
const healthRefreshBtn = document.querySelector("#healthRefreshBtn");
const healthMFoodCheckBtn = document.querySelector("#healthMFoodCheckBtn");
const healthMFoodCheckMsg = document.querySelector("#healthMFoodCheckMsg");

const healthApiBadge = document.querySelector("#healthApiBadge");
const healthApiDetails = document.querySelector("#healthApiDetails");
const healthDbBadge = document.querySelector("#healthDbBadge");
const healthDbDetails = document.querySelector("#healthDbDetails");
const healthTgBadge = document.querySelector("#healthTgBadge");
const healthTgDetails = document.querySelector("#healthTgDetails");
const healthRunnerBadge = document.querySelector("#healthRunnerBadge");
const healthRunnerDetails = document.querySelector("#healthRunnerDetails");
const healthMFoodBadge = document.querySelector("#healthMFoodBadge");
const healthMFoodDetails = document.querySelector("#healthMFoodDetails");
const healthRestartBtn = document.querySelector("#healthRestartBtn");

async function loadHealth() {
  const payload = await api("/api/health");
  renderHealth(payload);
}

function renderHealth(payload) {
  const apiStatus = payload.status || "ok";
  if (healthApiBadge) {
    healthApiBadge.textContent = apiStatus === "ok" ? "正常" : "異常";
    healthApiBadge.className = `badge${apiStatus === "ok" ? " success" : " failed"}`;
  }
  if (healthApiDetails) {
    healthApiDetails.innerHTML = `<div><strong>版本：</strong>${escapeHtml(payload.version || "1.0.0")}</div><div><strong>運行環境：</strong>${escapeHtml(payload.runtime || "Cloudflare Workers")}</div>`;
  }

  const db = payload.database || {};
  const dbStatus = db.status || "ok";
  if (healthDbBadge) {
    healthDbBadge.textContent = dbStatus === "ok" ? "正常" : "異常";
    healthDbBadge.className = `badge${dbStatus === "ok" ? " success" : " failed"}`;
  }
  if (healthDbDetails) {
    healthDbDetails.innerHTML = `<div><strong>驅動：</strong>${escapeHtml(db.type || "Cloudflare D1")}</div><div><strong>連接狀態：</strong>${escapeHtml(dbStatus === "ok" ? "已連線" : "異常")}</div>`;
  }

  const tg = payload.telegram || {};
  const tgStatus = tg.status || "unconfigured";
  if (healthTgBadge) {
    healthTgBadge.textContent = tgStatus === "ok" ? "正常" : tgStatus === "error" ? "異常" : "未配置";
    healthTgBadge.className = `badge${tgStatus === "ok" ? " success" : tgStatus === "error" ? " failed" : " disabled"}`;
  }
  if (healthTgDetails) {
    healthTgDetails.innerHTML = `<div><strong>Bot Token：</strong>${escapeHtml(tg.bot_token_configured ? "已配置" : "未配置")}</div><div><strong>預設 Chat ID：</strong>${escapeHtml(tg.default_chat_id || "未配置")}</div>`;
  }

  const runner = payload.runner || {};
  const runnerStatus = runner.status || "ok";
  if (healthRunnerBadge) {
    healthRunnerBadge.textContent = runnerStatus === "ok" ? "正常" : "異常";
    healthRunnerBadge.className = `badge${runnerStatus === "ok" ? " success" : " failed"}`;
  }
  if (healthRunnerDetails) {
    healthRunnerDetails.innerHTML = `<div><strong>執行器狀態：</strong>${escapeHtml(runner.state || "Cron Trigger 運行中")}</div>`;
  }

  const mfood = payload.mfood || {};
  const mfoodStatus = mfood.status || (mfood.token_configured ? "configured" : "unconfigured");
  if (healthMFoodBadge) {
    healthMFoodBadge.textContent = mfoodStatus === "ok" ? "正常" : mfoodStatus === "error" ? "異常" : mfoodStatus === "configured" ? "已配置" : "未配置";
    healthMFoodBadge.className = `badge${mfoodStatus === "ok" ? " success" : mfoodStatus === "error" ? " failed" : mfoodStatus === "configured" ? " running" : ""}`;
  }
  if (healthMFoodDetails) {
    const stateLabels = { valid: "有效", degraded: "降級", invalid: "失效", unconfigured: "未配置", unknown: "未檢查" };
    healthMFoodDetails.innerHTML = `<div><strong>Token：</strong>${escapeHtml(mfood.token_configured ? "已配置（不顯示）" : "未配置")}</div><div><strong>健康狀態：</strong>${escapeHtml(stateLabels[mfood.token_state] || mfood.token_state || "未檢查")}</div><div><strong>上次檢查：</strong>${escapeHtml(mfood.last_check_time || "無")}</div>${mfood.last_validated_at ? `<div><strong>最近有效：</strong>${escapeHtml(mfood.last_validated_at)}</div>` : ""}${mfood.last_error ? `<div class="health-error-text"><strong>最近錯誤：</strong>${escapeHtml(mfood.last_error)}</div>` : ""}`;
  }
}

async function testHealth() {
  if (healthTestBtn) healthTestBtn.disabled = true;
  if (healthTestMsg) healthTestMsg.textContent = "正在測試 API 與 Telegram...";
  try {
    const payload = await api("/api/health/test", { method: "POST" });
    renderHealth(payload);
    if (healthTestMsg) {
      healthTestMsg.textContent = payload.telegram?.status === "ok" ? "API 與 Telegram 連線正常" : `Telegram 測試失敗：${payload.telegram?.message || "未知錯誤"}`;
      healthTestMsg.className = `health-test-message ${payload.telegram?.status === "ok" ? "success" : "error"}`;
    }
  } catch (error) {
    if (healthTestMsg) { healthTestMsg.textContent = error.message; healthTestMsg.className = "health-test-message error"; }
  } finally {
    if (healthTestBtn) healthTestBtn.disabled = false;
  }
}

if (healthTestBtn) healthTestBtn.addEventListener("click", () => testHealth());
if (healthRefreshBtn) healthRefreshBtn.addEventListener("click", () => loadHealth().catch((error) => alert(error.message)));

if (healthMFoodCheckBtn) {
  healthMFoodCheckBtn.addEventListener("click", async () => {
    healthMFoodCheckBtn.disabled = true;
    if (healthMFoodCheckMsg) { healthMFoodCheckMsg.textContent = "正在檢查 mFood Token..."; healthMFoodCheckMsg.className = "health-test-message"; }
    try {
      const payload = await api("/api/settings/mfood/check", { method: "POST" });
      await loadHealth();
      if (healthMFoodCheckMsg) {
        healthMFoodCheckMsg.textContent = payload.message || (payload.ok ? "Token 檢查正常" : "Token 檢查異常");
        healthMFoodCheckMsg.className = `health-test-message ${payload.ok ? "success" : "error"}`;
      }
    } catch (error) {
      await loadHealth().catch(() => {});
      if (healthMFoodCheckMsg) { healthMFoodCheckMsg.textContent = error.message; healthMFoodCheckMsg.className = "health-test-message error"; }
    } finally { healthMFoodCheckBtn.disabled = false; }
  });
}

// --------------------------------------------------------------------------
// Navigation & Views Switcher
// --------------------------------------------------------------------------
const viewPanels = {
  tasks: document.querySelector("#viewTasks"),
  ssq: document.querySelector("#viewSSQ"),
  dlt: document.querySelector("#viewDLT"),
  runs: document.querySelector("#viewRuns"),
  alerts: document.querySelector("#viewAlerts"),
  telegram: document.querySelector("#viewTelegram"),
  ai: document.querySelector("#viewAi"),
  health: document.querySelector("#viewHealth"),
  settings: document.querySelector("#viewSettings"),
};

const navElements = {
  tasks: document.querySelector("#navTasksBtn") || document.querySelector("#navTasks"),
  ssq: document.querySelector("#navSsqBtn") || document.querySelector("#navSSQ"),
  dlt: document.querySelector("#navDltBtn") || document.querySelector("#navDLT"),
  runs: document.querySelector("#navRunsBtn") || document.querySelector("#navRuns"),
  alerts: document.querySelector("#navAlertsBtn") || document.querySelector("#navAlerts"),
  telegram: document.querySelector("#navTelegramBtn") || document.querySelector("#navTelegram"),
  ai: document.querySelector("#navAiBtn") || document.querySelector("#navAi"),
  health: document.querySelector("#navHealthBtn") || document.querySelector("#navHealth"),
  settings: document.querySelector("#navSettingsBtn") || document.querySelector("#navSettings"),
};

const viewTitleEl = document.querySelector("#vbenViewTitle");
const viewSubtitleEl = document.querySelector("#vbenViewSubtitle");

const viewTitles = {
  tasks: { title: "任務控制台", sub: "管理所有定時與自動化子任務" },
  ssq: { title: "雙色球開獎走勢", sub: "雙色球歷史開獎號碼、和值與走勢矩陣" },
  dlt: { title: "超級大樂透走勢", sub: "前區 35 選 5、後區 12 選 2 矩陣與遺漏分析" },
  runs: { title: "全局執行記錄", sub: "匯總各任務分類最近的自動化與手動執行結果" },
  alerts: { title: "系統告警中心", sub: "實時監控所有異常指標與任務錯誤" },
  telegram: { title: "Telegram 監聽中心", sub: "即時接收 Telegram 群組/頻道消息與交互日誌" },
  ai: { title: "AI 作業調度日誌", sub: "智能助理與大模型分析任務流水" },
  health: { title: "系統健康診斷", sub: "服務連通性、數據庫與第三方接口健康檢查" },
  settings: { title: "全局設定中心", sub: "系統參數、通知渠道與賬號憑據管理" },
};

function syncUrlRoute(replace = false) {
  const currentView = window.currentVbenView || "tasks";
  let hash = `#/${currentView}`;
  if (currentView === "tasks" && selectedAgentId) {
    hash = `#/tasks/${encodeURIComponent(selectedAgentId)}`;
  }
  if (window.location.hash !== hash) {
    if (replace) {
      window.location.replace(hash);
    } else {
      window.location.hash = hash;
    }
  }
}

function handleRoute() {
  const hash = window.location.hash || "#/tasks";
  const path = hash.replace(/^#\/?/, "");
  const [viewName, subId] = path.split("/");

  const targetView = viewPanels[viewName] ? viewName : "tasks";
  if (targetView === "tasks" && subId) {
    selectedAgentId = decodeURIComponent(subId);
  }
  switchAdminView(targetView, false);
}

function switchAdminView(viewName, shouldSyncRoute = true) {
  const nextView = viewPanels[viewName] ? viewName : "tasks";
  window.currentVbenView = nextView;

  Object.entries(viewPanels).forEach(([key, panel]) => {
    if (panel) panel.style.display = key === nextView ? "block" : "none";
  });

  Object.entries(navElements).forEach(([key, nav]) => {
    if (nav) nav.classList.toggle("active", key === nextView);
  });

  const info = viewTitles[nextView] || viewTitles.tasks;
  if (viewTitleEl) viewTitleEl.textContent = info.title;
  if (viewSubtitleEl) viewSubtitleEl.textContent = info.sub;

  const breadcrumbTag = document.querySelector("#breadcrumbTag");
  if (breadcrumbTag) breadcrumbTag.textContent = info.title;

  const currentNav = navElements[nextView];
  if (currentNav) {
    const parentGroup = currentNav.closest(".nav-parent-group");
    if (parentGroup) parentGroup.classList.add("open");
  }

  if (nextView === "ssq") {
    if (ssqTabOmission && ssqTabOmission.classList.contains("active")) {
      loadSSQOmissionData();
    } else {
      loadSSQData();
    }
  } else if (nextView === "dlt") {
    if (dltTabOmission && dltTabOmission.classList.contains("active")) {
      loadDLTOmissionData();
    } else {
      loadDLTData();
    }
  } else if (nextView === "runs") {
    loadGlobalRuns();
  } else if (nextView === "alerts") {
    loadGlobalAlerts();
  } else if (nextView === "telegram") {
    loadAdminTelegram().catch(() => {});
  } else if (nextView === "ai") {
    loadAdminAiJobs().catch(() => {});
  } else if (nextView === "health") {
    loadHealth().catch(() => {});
  }

  document.querySelectorAll("#adminTabs .vben-tab-item").forEach((tab) => tab.classList.toggle("active", tab.dataset.tabView === nextView));
  if (window.innerWidth <= 760) document.body.classList.remove("mobile-menu-open");

  if (shouldSyncRoute) {
    syncUrlRoute(false);
  }
}

Object.entries(navElements).forEach(([viewId, button]) => {
  if (button) button.addEventListener("click", () => switchAdminView(viewId));
});

document.querySelectorAll("[data-open-tasks]").forEach((button) => button.addEventListener("click", () => switchAdminView("tasks")));
document.querySelectorAll("[data-open-settings]").forEach((button) => button.addEventListener("click", () => switchAdminView("settings")));

const adminTabs = document.querySelector("#adminTabs");
if (adminTabs) {
  adminTabs.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-tab-view]");
    if (tab) switchAdminView(tab.dataset.tabView);
  });
}

// --------------------------------------------------------------------------
// Theme & Sidebar States
// --------------------------------------------------------------------------
const themeToggleBtn = document.querySelector("#themeToggleBtn");
const themeToggleIcon = document.querySelector("#themeToggleIcon");
function initTheme() {
  const savedTheme = localStorage.getItem("tabler_theme") || "light";
  document.documentElement.setAttribute("data-bs-theme", savedTheme);
  if (themeToggleIcon) {
    themeToggleIcon.className = savedTheme === "dark" ? "ti ti-sun fs-2" : "ti ti-moon fs-2";
  }
}
if (themeToggleBtn) {
  themeToggleBtn.addEventListener("click", () => {
    const currentTheme = document.documentElement.getAttribute("data-bs-theme") || "light";
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-bs-theme", nextTheme);
    localStorage.setItem("tabler_theme", nextTheme);
    if (themeToggleIcon) {
      themeToggleIcon.className = nextTheme === "dark" ? "ti ti-sun fs-2" : "ti ti-moon fs-2";
    }
  });
}
initTheme();

const sidebarCollapseBtn = document.querySelector("#sidebarCollapseBtn");
const sidebarCollapseIcon = document.querySelector("#sidebarCollapseIcon");
const adminSidebar = document.querySelector("#adminSidebar") || document.querySelector(".app-sidebar");

function initSidebarState() {
  const isCollapsed = localStorage.getItem("sidebar_collapsed") === "true";
  if (isCollapsed && adminSidebar) {
    adminSidebar.classList.add("collapsed");
    if (sidebarCollapseIcon) sidebarCollapseIcon.className = "ti ti-layout-sidebar-left-expand";
  }
}

if (sidebarToggleBtn) {
  sidebarToggleBtn.addEventListener("click", () => {
    if (window.innerWidth <= 760) {
      document.body.classList.toggle("mobile-menu-open");
    } else if (adminSidebar) {
      const willCollapse = !adminSidebar.classList.contains("collapsed");
      adminSidebar.classList.toggle("collapsed", willCollapse);
      localStorage.setItem("sidebar_collapsed", willCollapse);
      if (sidebarCollapseIcon) {
        sidebarCollapseIcon.className = willCollapse ? "ti ti-layout-sidebar-left-expand" : "ti ti-layout-sidebar-left-collapse";
      }
    }
  });
}

if (sidebarCollapseBtn && adminSidebar) {
  sidebarCollapseBtn.addEventListener("click", () => {
    const willCollapse = !adminSidebar.classList.contains("collapsed");
    adminSidebar.classList.toggle("collapsed", willCollapse);
    localStorage.setItem("sidebar_collapsed", willCollapse);
    if (sidebarCollapseIcon) {
      sidebarCollapseIcon.className = willCollapse ? "ti ti-layout-sidebar-left-expand" : "ti ti-layout-sidebar-left-collapse";
    }
  });
}
initSidebarState();

document.querySelectorAll("[data-toggle-group]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const parentGroup = btn.closest(".nav-parent-group");
    if (parentGroup) parentGroup.classList.toggle("open");
  });
});

const sidebarTaskNavItems = document.querySelector("#sidebarTaskNavItems");
if (sidebarTaskNavItems) {
  sidebarTaskNavItems.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-agent-id]");
    if (!btn) return;
    const agentId = btn.dataset.agentId;
    selectedAgentId = agentId;
    selectedDetailTab = "runs";
    selectedRunFilterTaskId = "all";
    selectedRunFilterStatus = "all";
    runsOffset = 0;
    editingAlias = false;
    switchAdminView("tasks", false);
    renderAgents();
    renderAgentDetail();
    syncUrlRoute(false);
  });
}

// --------------------------------------------------------------------------
// Search & Modals Handlers
// --------------------------------------------------------------------------
if (searchToggleBtn && searchBarWrap) {
  searchToggleBtn.addEventListener("click", () => {
    const isExpanded = searchBarWrap.classList.toggle("expanded");
    searchToggleBtn.classList.toggle("active", isExpanded);
    if (isExpanded && searchInput) {
      searchInput.focus();
    } else if (searchInput) {
      searchInput.value = "";
      searchQuery = "";
      if (layoutContainer) layoutContainer.classList.remove("searching");
      renderAgents();
    }
  });
}

if (searchInput) {
  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    if (layoutContainer) layoutContainer.classList.toggle("searching", !!searchQuery);
    renderAgents();
  });
}

if (closeScheduleModalBtn) closeScheduleModalBtn.addEventListener("click", closeScheduleModal);
if (closeWorkflowModalBtn) closeWorkflowModalBtn.addEventListener("click", closeWorkflowModal);
if (closeAlertModalBtn) closeAlertModalBtn.addEventListener("click", closeAlertModal);
if (closeRunLogModalBtn) closeRunLogModalBtn.addEventListener("click", closeRunLogModal);
if (closeConfigModalBtn) closeConfigModalBtn.addEventListener("click", closeConfigModal);
if (cancelConfigBtn) cancelConfigBtn.addEventListener("click", closeConfigModal);

if (configForm) {
  configForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!activeConfigTaskId) return;

    const newContent = configTextarea.value.trim();
    try {
      JSON.parse(newContent);
    } catch (e) {
      alert(`保存失敗: JSON 格式錯誤 (${e.message})`);
      return;
    }

    saveConfigBtn.disabled = true;
    saveConfigBtn.textContent = "保存中...";

    api(`/api/tasks/${encodeURIComponent(activeConfigTaskId)}/config`, {
      method: "POST",
      body: JSON.stringify({ config_content: newContent })
    }).then(() => {
      alert("配置保存成功！");
      closeConfigModal();
      loadTasks();
    }).catch((error) => {
      alert(`保存失敗: ${error.message}`);
    }).finally(() => {
      saveConfigBtn.disabled = false;
      saveConfigBtn.textContent = "保存配置";
    });
  });
}

if (taskToolSelect) {
  taskToolSelect.addEventListener("change", () => {
    try {
      let parsed = {};
      try {
        parsed = JSON.parse(configTextarea.value);
      } catch (e) {}
      parsed.tool = taskToolSelect.value;
      configTextarea.value = JSON.stringify(parsed, null, 2);
    } catch (e) {}
  });
}

const copyRunLogBtn = document.querySelector("#copyRunLogBtn");
if (copyRunLogBtn) {
  copyRunLogBtn.addEventListener("click", () => {
    const text = runLogModalBody?.textContent || "";
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      alert("✓ 運行日誌已成功複製到剪貼簿！");
    }).catch(() => {
      alert("複製失敗，請手動選取複製");
    });
  });
}

const logoutBtn = document.querySelector("#logoutBtn");
if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST" });
      localStorage.removeItem("token");
      window.location.href = "/login";
    } catch (err) {
      console.error("Logout failed:", err);
    }
  });
}

// --------------------------------------------------------------------------
// Initial Startup & Route Listening
// --------------------------------------------------------------------------
window.addEventListener("hashchange", handleRoute);
window.addEventListener("popstate", handleRoute);

loadTasks().then(() => {
  handleRoute();
}).catch((error) => {
  if (agentsList) agentsList.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  if (agentDetail) agentDetail.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
});
