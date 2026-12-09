const telegramForm = document.querySelector("#telegramForm");
const telegramEnabled = document.querySelector("#telegramEnabled");
const telegramToken = document.querySelector("#telegramToken");
const telegramChat = document.querySelector("#telegramChat");
const telegramState = document.querySelector("#telegramState");
const aiForm = document.querySelector("#aiForm");
const aiState = document.querySelector("#aiState");
const aiEnabled = document.querySelector("#aiEnabled");
const aiDefaultProvider = document.querySelector("#aiDefaultProvider");
const aiDeepseekApiBase = document.querySelector("#aiDeepseekApiBase");
const aiDeepseekApiKey = document.querySelector("#aiDeepseekApiKey");
const aiDeepseekModel = document.querySelector("#aiDeepseekModel");
const aiGeminiCliEnabled = document.querySelector("#aiGeminiCliEnabled");
const aiGeminiCliCommand = document.querySelector("#aiGeminiCliCommand");
const testDeepseekBtn = document.querySelector("#testDeepseekBtn");
const mfoodForm = document.querySelector("#mfoodForm");
const mfoodState = document.querySelector("#mfoodState");

const loginMFoodBtn = document.querySelector("#loginMFoodBtn");

const mfoodFields = {
  login: {
    account: "#mfoodLoginAccount",
    password_md5: "#mfoodLoginPasswordMd5",
  },
  shence: {
    api_url: "#mfoodShenceApiUrl",
    sensors_api_key: "#mfoodShenceApiKey",
    sensors_project: "#mfoodShenceProject",
  },
};

const settingsScrollContainer = document.querySelector(".settings-scroll-container");
const settingsLocalLinks = Array.from(document.querySelectorAll(".settings-local-link"));
const settingsSections = settingsLocalLinks
  .map((link) => document.querySelector(link.getAttribute("href")))
  .filter(Boolean);
let settingsNavigationTarget = "";
let settingsNavigationTimer = null;

function setActiveSettingsLink(id) {
  settingsLocalLinks.forEach((link) => {
    const active = link.getAttribute("href") === `#${id}`;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}

function updateActiveSettingsLink() {
  if (!settingsScrollContainer || !settingsSections.length) return;
  if (settingsNavigationTarget) {
    const target = document.getElementById(settingsNavigationTarget);
    if (target) {
      const targetTop = target.getBoundingClientRect().top - settingsScrollContainer.getBoundingClientRect().top;
      if (Math.abs(targetTop - 20) < 8) {
        settingsNavigationTarget = "";
      } else {
        setActiveSettingsLink(settingsNavigationTarget);
        return;
      }
    }
  }
  const rootTop = settingsScrollContainer.getBoundingClientRect().top;
  const marker = rootTop + 80;
  let current = settingsSections[0];
  settingsSections.forEach((section) => {
    if (section.getBoundingClientRect().top <= marker) current = section;
  });
  setActiveSettingsLink(current.id);
}

settingsLocalLinks.forEach((link) => {
  link.addEventListener("click", (event) => {
    const target = document.querySelector(link.getAttribute("href"));
    if (!target) return;
    event.preventDefault();
    settingsNavigationTarget = target.id;
    setActiveSettingsLink(target.id);
    const containerTop = settingsScrollContainer.getBoundingClientRect().top;
    const targetTop = target.getBoundingClientRect().top;
    settingsScrollContainer.scrollTo({ top: Math.max(0, settingsScrollContainer.scrollTop + targetTop - containerTop - 20), behavior: "smooth" });
    window.clearTimeout(settingsNavigationTimer);
    settingsNavigationTimer = window.setTimeout(() => {
      settingsNavigationTarget = "";
      updateActiveSettingsLink();
    }, 700);
  });
});

if (settingsScrollContainer) {
  settingsScrollContainer.addEventListener("scroll", updateActiveSettingsLink, { passive: true });
  window.addEventListener("resize", updateActiveSettingsLink);
  requestAnimationFrame(updateActiveSettingsLink);
}

async function api(path, options = {}) {
  const token = localStorage.getItem("traeclaw_token");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { "Authorization": `Bearer ${token}` } : {}),
    ...options.headers,
  };
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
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

async function loadTelegram() {
  const payload = await api("/api/settings/telegram");
  const settings = payload.settings;
  telegramEnabled.checked = Boolean(settings.enabled);
  telegramChat.value = settings.chat_id || "";
  telegramToken.value = "";
  if (settings.configured) {
    telegramToken.placeholder = "已配置，留空則保留現有值";
  } else {
    telegramToken.placeholder = "輸入 Bot Token";
  }
  telegramState.textContent = settings.configured ? "已配置" : "未配置";
  telegramState.className = settings.configured ? "badge bg-success-lt text-success" : "badge bg-secondary-lt text-secondary";
}

async function loadAiSettings() {
  const payload = await api("/api/settings/ai");
  const settings = payload.settings;
  aiEnabled.checked = Boolean(settings.enabled);
  aiDefaultProvider.value = settings.default_provider || "deepseek";
  aiDeepseekApiBase.value = settings.deepseek_api_base || "";
  aiDeepseekApiKey.value = "";
  if (settings.deepseek_api_key_configured) {
    aiDeepseekApiKey.placeholder = "已配置，留空則保留現有值";
  } else {
    aiDeepseekApiKey.placeholder = "輸入 DeepSeek API Key";
  }
  aiDeepseekModel.value = settings.deepseek_model || "deepseek-chat";
  aiGeminiCliEnabled.checked = Boolean(settings.gemini_cli_enabled);
  aiGeminiCliCommand.value = settings.gemini_cli_command || "gemini";
  const configured = settings.deepseek_api_key_configured || settings.gemini_cli_enabled;
  aiState.textContent = configured ? "已配置" : "未配置";
  aiState.className = configured ? "badge bg-success-lt text-success" : "badge bg-secondary-lt text-secondary";
}

async function loadMFood() {
  const payload = await api("/api/settings/mfood");
  const settings = payload.settings;
  let configuredCount = 0;
  for (const [section, fields] of Object.entries(mfoodFields)) {
    if (settings[section]?.configured) configuredCount += 1;
    for (const [field, selector] of Object.entries(fields)) {
      const input = document.querySelector(selector);
      if (input.type === "password") {
        input.value = "";
        if (settings[section]?.configured) {
          input.placeholder = "已配置，留空則保留現有值";
        } else {
          input.placeholder = "請輸入密鑰或雜湊";
        }
      } else {
        input.value = settings[section]?.[field] || "";
      }
    }
  }
  mfoodState.textContent = `${configuredCount}/2`;
  mfoodState.className = configuredCount === 2 ? "badge bg-success-lt text-success" : configuredCount > 0 ? "badge bg-warning-lt text-warning" : "badge bg-secondary-lt text-secondary";
}



function showToast(message, type = "success") {
  let container = document.querySelector(".toast-container");
  if (!container) {
    container = document.createElement("div");
    container.className = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add("show"), 10);
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function showError(error) {
  showToast(error.message || error, "error");
}

telegramForm.addEventListener("submit", (event) => {
  event.preventDefault();
  api("/api/settings/telegram", {
    method: "POST",
    body: JSON.stringify({
      enabled: telegramEnabled.checked,
      bot_token: telegramToken.value.trim(),
      chat_id: telegramChat.value.trim(),
    }),
  })
    .then(() => {
      telegramToken.value = "";
      showToast("Telegram 配置保存成功", "success");
      return loadTelegram();
    })
    .catch(showError);
});

aiForm.addEventListener("submit", (event) => {
  event.preventDefault();
  api("/api/settings/ai", {
    method: "POST",
    body: JSON.stringify({
      enabled: aiEnabled.checked,
      default_provider: aiDefaultProvider.value,
      deepseek_api_base: aiDeepseekApiBase.value.trim(),
      deepseek_api_key: aiDeepseekApiKey.value.trim(),
      deepseek_model: aiDeepseekModel.value.trim(),
      gemini_cli_enabled: aiGeminiCliEnabled.checked,
      gemini_cli_command: aiGeminiCliCommand.value.trim(),
    }),
  })
    .then(() => {
      aiDeepseekApiKey.value = "";
      showToast("AI 配置保存成功", "success");
      return loadAiSettings();
    })
    .catch(showError);
});

testDeepseekBtn.addEventListener("click", async () => {
  testDeepseekBtn.disabled = true;
  const originalText = testDeepseekBtn.textContent;
  testDeepseekBtn.textContent = "测试中...";
  try {
    const payload = await api("/api/settings/ai/test", {
      method: "POST",
      body: JSON.stringify({
        deepseek_api_base: aiDeepseekApiBase.value.trim(),
        deepseek_api_key: aiDeepseekApiKey.value.trim(),
        deepseek_model: aiDeepseekModel.value.trim(),
      }),
    });
    const reply = payload.result?.reply || "";
    showToast(`DeepSeek 返回: ${reply || "(空回复)"}`, "success");
  } catch (err) {
    showError(err);
  } finally {
    testDeepseekBtn.disabled = false;
    testDeepseekBtn.textContent = originalText;
  }
});

const mfoodLoginForm = document.querySelector("#mfoodLoginForm");
const mfoodShenceForm = document.querySelector("#mfoodShenceForm");

mfoodLoginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const payload = {
    login: {
      account: document.querySelector("#mfoodLoginAccount").value.trim(),
      password_md5: document.querySelector("#mfoodLoginPasswordMd5").value.trim(),
    }
  };
  api("/api/settings/mfood", {
    method: "POST",
    body: JSON.stringify(payload),
  })
    .then(() => {
      showToast("mFood 登录配置保存成功", "success");
      return loadMFood();
    })
    .catch(showError);
});



mfoodShenceForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const payload = {
    shence: {
      api_url: document.querySelector("#mfoodShenceApiUrl").value.trim(),
      sensors_api_key: document.querySelector("#mfoodShenceApiKey").value.trim(),
      sensors_project: document.querySelector("#mfoodShenceProject").value.trim(),
    }
  };
  api("/api/settings/mfood", {
    method: "POST",
    body: JSON.stringify(payload),
  })
    .then(() => {
      showToast("mFood 神策配置保存成功", "success");
      return loadMFood();
    })
    .catch(showError);
});



loginMFoodBtn.addEventListener("click", async () => {
  if (!confirm("确定要启动浏览器进行手动登录吗？这可能需要几十秒钟。")) {
    return;
  }
  loginMFoodBtn.disabled = true;
  loginMFoodBtn.textContent = "正在登录...";
  try {
    const res = await api("/api/settings/mfood/login", { method: "POST" });
    if (res.ok) {
      showToast("手动登录成功，Token 已保存", "success");
      await loadMFood();
    } else {
      showToast(`登录失败: ${res.error}`, "error");
    }
  } catch (err) {
    showError(err);
  } finally {
    loginMFoodBtn.disabled = false;
    loginMFoodBtn.textContent = "手动登录";
  }
});

// Telegram 訊息監聽已移至主頁的 Telegram 功能頁；設定中心只保留通知設定。
const openListenerBtn = document.querySelector("#openListenerBtn");
const listenerModal = document.querySelector("#listenerModal");
if (openListenerBtn && listenerModal) {
const closeModalBtn = document.querySelector("#closeModalBtn");

const listenerBadge = document.querySelector("#listenerBadge");
const toggleListenerBtn = document.querySelector("#toggleListenerBtn");
const pollOnceBtn = document.querySelector("#pollOnceBtn");
const listenerBotUser = document.querySelector("#listenerBotUser");
const listenerLastPoll = document.querySelector("#listenerLastPoll");
const listenerErrorContainer = document.querySelector("#listenerErrorContainer");
const listenerErrorText = document.querySelector("#listenerErrorText");
const updatesList = document.querySelector("#updatesList");
const aiJobsList = document.querySelector("#aiJobsList");

let listenerPollInterval = null;
let isListenerRunning = false;
const expandedUpdateIds = new Set();

// 打開彈窗
openListenerBtn.addEventListener("click", () => {
  listenerModal.classList.add("show");
  loadListener();
});

// 關閉彈窗
function closeListenerModal() {
  listenerModal.classList.remove("show");
  stopStatusPolling();
}

closeModalBtn.addEventListener("click", closeListenerModal);

// 點擊彈窗外部（遮罩層）也可關閉
listenerModal.addEventListener("click", (event) => {
  if (event.target === listenerModal) {
    closeListenerModal();
  }
});

async function loadListener() {
  try {
    const [listenerPayload, jobsPayload] = await Promise.all([
      api("/api/telegram/listener"),
      api("/api/telegram/ai-jobs"),
    ]);
    updateListenerUI(listenerPayload.listener);
    renderAiJobs(jobsPayload.jobs || []);
  } catch (err) {
    updatesList.innerHTML = `<div class="empty" style="color: var(--red);">加載失敗: ${escapeHtml(err.message)}</div>`;
    aiJobsList.innerHTML = `<div class="empty" style="color: var(--red);">加載失敗: ${escapeHtml(err.message)}</div>`;
  }
}

function updateListenerUI(listener) {
  isListenerRunning = Boolean(listener.running);
  
  listenerBadge.textContent = listener.running ? "運行中" : "未運行";
  listenerBadge.className = listener.running ? "badge success" : "badge";
  
  toggleListenerBtn.textContent = listener.running ? "停止監聽" : "開啟監聽";
  toggleListenerBtn.className = listener.running ? "button" : "button primary";
  
  listenerBotUser.textContent = listener.bot_username ? `@${listener.bot_username}` : "未獲取";
  
  if (listener.last_poll_at) {
    const d = new Date(listener.last_poll_at);
    listenerLastPoll.textContent = isNaN(d.getTime()) ? listener.last_poll_at : d.toLocaleString();
  } else {
    listenerLastPoll.textContent = "無";
  }
  
  if (listener.last_error) {
    listenerErrorText.textContent = listener.last_error;
    listenerErrorContainer.style.display = "block";
  } else {
    listenerErrorContainer.style.display = "none";
  }
  
  renderUpdates(listener.updates || []);
  
  if (listener.running) {
    startStatusPolling();
  } else {
    stopStatusPolling();
  }
}

function renderUpdates(updates) {
  if (updates.length === 0) {
    updatesList.innerHTML = '<div class="empty">暫無消息</div>';
    return;
  }
  
  updatesList.innerHTML = updates.map(update => {
    const dateStr = update.received_at ? new Date(update.received_at).toLocaleString() : "未知時間";
    const updateId = update.update_id;
    const isMention = update.is_mention ? 'mention' : '';
    const textContent = update.text || '[空內容]';
    const rawJsonStr = JSON.stringify(update.raw, null, 2);
    
    const isExpanded = expandedUpdateIds.has(updateId);
    const displayStyle = isExpanded ? 'block' : 'none';
    
    return `
      <div class="update-item ${isMention}">
        <div class="update-item-header">
          <span class="update-item-sender">來自: ${escapeHtml(update.from_name || '未知')} (ID: ${update.from_id || '無'})</span>
          <span>${dateStr}</span>
        </div>
        <div class="update-item-text">${escapeHtml(textContent)}</div>
        <div class="update-item-meta">
          <span>對話: ${escapeHtml(update.chat_title || '個人對話')} (ID: ${update.chat_id}) | 類型: ${update.chat_type || '未知'}</span>
          <button class="update-item-raw-btn" onclick="toggleRaw(${updateId})">查看原始 JSON</button>
        </div>
        <pre id="raw-${updateId}" class="update-item-raw-content" style="display: ${displayStyle};">${escapeHtml(rawJsonStr)}</pre>
      </div>
    `;
  }).join('');
}

function aiJobStatusLabel(status) {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "处理中";
    case "rolled_back":
      return "已回滚";
    case "rerun_success":
      return "已成功重跑";
    case "failed":
      return "失败";
    default:
      return status || "未知";
  }
}

function renderAiJobs(jobs) {
  if (!jobs.length) {
    aiJobsList.innerHTML = '<div class="empty">暂无 AI 作业</div>';
    return;
  }
  aiJobsList.innerHTML = jobs.map((job) => {
    const createdAt = job.created_at ? new Date(job.created_at).toLocaleString() : "未知时间";
    const touched = (job.files_touched || []).length ? job.files_touched.join(", ") : "无";
    return `
      <div class="update-item">
        <div class="update-item-header">
          <span class="update-item-sender">${escapeHtml(job.task_id || "未知任务")}</span>
          <span>${createdAt}</span>
        </div>
        <div class="update-item-text">${escapeHtml(job.request_text || "无请求内容")}</div>
        <div class="update-item-meta" style="align-items: flex-start; flex-direction: column; gap: 6px;">
          <span>状态: ${escapeHtml(aiJobStatusLabel(job.status))} | Provider: ${escapeHtml(job.provider || "-")}</span>
          <span>修改文件: ${escapeHtml(touched)}</span>
          <span>验证: ${escapeHtml(job.verification_status || "未执行")}</span>
          ${job.reply_text ? `<span>回复: ${escapeHtml(job.reply_text)}</span>` : ""}
          <div style="display: flex; gap: 8px;">
            <button class="button" data-retry-ai-job="${job.id}">重试</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
}

window.toggleRaw = function(updateId) {
  const el = document.getElementById(`raw-${updateId}`);
  if (el) {
    if (el.style.display === 'none') {
      el.style.display = 'block';
      expandedUpdateIds.add(updateId);
    } else {
      el.style.display = 'none';
      expandedUpdateIds.delete(updateId);
    }
  }
};

function startStatusPolling() {
  if (listenerPollInterval) return;
  listenerPollInterval = setInterval(async () => {
    // 只有在彈窗顯示的情況下才進行輪詢
    if (!listenerModal.classList.contains("show")) {
      stopStatusPolling();
      return;
    }
    try {
      const payload = await api("/api/telegram/listener");
      isListenerRunning = Boolean(payload.listener.running);
      listenerBadge.textContent = payload.listener.running ? "運行中" : "未運行";
      listenerBadge.className = payload.listener.running ? "badge success" : "badge";
      toggleListenerBtn.textContent = payload.listener.running ? "停止監聽" : "開啟監聽";
      toggleListenerBtn.className = payload.listener.running ? "button" : "button primary";
      listenerBotUser.textContent = payload.listener.bot_username ? `@${payload.listener.bot_username}` : "未獲取";
      if (payload.listener.last_poll_at) {
        const d = new Date(payload.listener.last_poll_at);
        listenerLastPoll.textContent = isNaN(d.getTime()) ? payload.listener.last_poll_at : d.toLocaleString();
      } else {
        listenerLastPoll.textContent = "無";
      }
      if (payload.listener.last_error) {
        listenerErrorText.textContent = payload.listener.last_error;
        listenerErrorContainer.style.display = "block";
      } else {
        listenerErrorContainer.style.display = "none";
      }
      renderUpdates(payload.listener.updates || []);
      const jobsPayload = await api("/api/telegram/ai-jobs");
      renderAiJobs(jobsPayload.jobs || []);
      if (!payload.listener.running) {
        stopStatusPolling();
      }
    } catch (err) {
      console.error("輪詢 Telegram 監聽器狀態失敗:", err);
    }
  }, 3000);
}

function stopStatusPolling() {
  if (listenerPollInterval) {
    clearInterval(listenerPollInterval);
    listenerPollInterval = null;
  }
}

toggleListenerBtn.addEventListener("click", async () => {
  toggleListenerBtn.disabled = true;
  try {
    const payload = await api("/api/telegram/listener", {
      method: "POST",
      body: JSON.stringify({ enabled: !isListenerRunning }),
    });
    updateListenerUI(payload.listener);
  } catch (err) {
    showError(err);
  } finally {
    toggleListenerBtn.disabled = false;
  }
});

pollOnceBtn.addEventListener("click", async () => {
  pollOnceBtn.disabled = true;
  try {
    const payload = await api("/api/telegram/listener/poll", {
      method: "POST",
    });
    updateListenerUI(payload.listener);
    const jobsPayload = await api("/api/telegram/ai-jobs");
    renderAiJobs(jobsPayload.jobs || []);
  } catch (err) {
    showError(err);
  } finally {
    pollOnceBtn.disabled = false;
  }
});

listenerModal.addEventListener("click", async (event) => {
  const retryButton = event.target.closest("[data-retry-ai-job]");
  if (!retryButton) {
    return;
  }
  retryButton.disabled = true;
  try {
    await api(`/api/telegram/ai-jobs/${retryButton.dataset.retryAiJob}/retry`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    showToast("AI 作业已重试", "success");
    await loadListener();
  } catch (err) {
    showError(err);
  } finally {
    retryButton.disabled = false;
  }
});
}

// Browser Scraping Tool Settings Logic
const browserToolForm = document.querySelector("#browserToolForm");
const browserToolState = document.querySelector("#browserToolState");
const settingsBrowserToolSelect = document.querySelector("#settingsBrowserToolSelect");

async function loadBrowserSettings() {
  const payload = await api("/api/settings/browser");
  if (settingsBrowserToolSelect && payload.settings?.tool) {
    settingsBrowserToolSelect.value = payload.settings.tool;
  }
}

if (browserToolForm) {
  browserToolForm.addEventListener("submit", (event) => {
    event.preventDefault();
    api("/api/settings/browser", {
      method: "POST",
      body: JSON.stringify({
        tool: settingsBrowserToolSelect.value
      })
    })
      .then(() => {
        showToast("网页抓取工具设置保存成功", "success");
        return loadBrowserSettings();
      })
      .catch(showError);
  });
}

const accountForm = document.querySelector("#accountForm");
const accountUsername = document.querySelector("#accountUsername");
const accountOldPassword = document.querySelector("#accountOldPassword");
const accountNewPassword = document.querySelector("#accountNewPassword");
const accountConfirmPassword = document.querySelector("#accountConfirmPassword");
const accountMsg = document.querySelector("#accountMsg");
const accountState = document.querySelector("#accountState");

async function loadAccountSettings() {
  try {
    const payload = await api("/api/settings/account");
    if (payload.username) {
      if (accountUsername) accountUsername.value = payload.username;
      if (accountState) accountState.textContent = payload.username;
    }
  } catch (e) {}
}

function accountBase64Url(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  data.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function accountFromBase64Url(text) {
  const normalized = String(text).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), (char) => char.charCodeAt(0));
}

async function deriveAccountPasswordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 310000;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256));
  return `pbkdf2_sha256$${iterations}$${accountBase64Url(salt)}$${accountBase64Url(digest)}`;
}

async function makeAccountPasswordProof(password, challengePayload, username) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const digest = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: accountFromBase64Url(challengePayload.salt), iterations: challengePayload.iterations, hash: "SHA-256" }, key, 256));
  const hmacKey = await crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const canonical = JSON.stringify(["change_password", username, challengePayload.challenge_id, challengePayload.challenge, "", ""]);
  return accountBase64Url(await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(canonical)));
}

if (accountForm) {
  accountForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = accountUsername.value.trim();
    const oldPassword = accountOldPassword.value;
    const newPassword = accountNewPassword.value;
    const confirmPassword = accountConfirmPassword.value;

    if (!username) {
      showAccountMsg("账号不能为空", "red");
      return;
    }
    if (newPassword !== confirmPassword) {
      showAccountMsg("两次输入的新密码不一致", "red");
      return;
    }
    if (newPassword.length < 12) {
      showAccountMsg("新密码至少需要 12 位字符", "red");
      return;
    }

    try {
      const challengeResponse = await fetch("/api/login/challenge?purpose=change_password", { credentials: "same-origin" });
      const challengePayload = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challengePayload.error || "获取改密挑战失败");
      const oldPasswordProof = await makeAccountPasswordProof(oldPassword, challengePayload, username);
      const newPasswordHash = await deriveAccountPasswordHash(newPassword);
      await api("/api/settings/account", {
        method: "POST",
        body: JSON.stringify({ username, challenge_id: challengePayload.challenge_id, challenge: challengePayload.challenge, password_proof: oldPasswordProof, new_password_hash: newPasswordHash })
      });
      showAccountMsg("账号密码修改成功！", "green");
      if (accountState) accountState.textContent = username;
      accountOldPassword.value = "";
      accountNewPassword.value = "";
      accountConfirmPassword.value = "";
    } catch (err) {
      showAccountMsg(err.message || "修改失败，请检查原密码", "red");
    }
  });
}

function showAccountMsg(msg, color) {
  if (!accountMsg) return;
  accountMsg.style.display = "block";
  accountMsg.style.color = color === "green" ? "#10b981" : "#ef4444";
  accountMsg.textContent = msg;
}

const lotteryStrategyForm = document.querySelector("#lotteryStrategyForm");
const lotteryCrowdState = document.querySelector("#lotteryCrowdState");
const lotteryCrowdExcludeEnabled = document.querySelector("#lotteryCrowdExcludeEnabled");
const lotteryCooldownEnabled = document.querySelector("#lotteryCooldownEnabled");
const lotteryCrowdExcludeWeight = document.querySelector("#lotteryCrowdExcludeWeight");
const lotteryFixedDltBack = document.querySelector("#lotteryFixedDltBack");
const lotteryFixedSsqBlue = document.querySelector("#lotteryFixedSsqBlue");
const lotteryCrowdPreview = document.querySelector("#lotteryCrowdPreview");
const testFetchDltCrowdBtn = document.querySelector("#testFetchDltCrowdBtn");
const testFetchSsqCrowdBtn = document.querySelector("#testFetchSsqCrowdBtn");

function renderCrowdPreview(payload) {
  if (!lotteryCrowdPreview) return;
  const lines = [];
  const fmt = (label, row) => {
    if (!row || !row.sample_size) return `${label}：暫無已抓取的當期擁擠度數據`;
    return `${label}（第 ${row.issue_code} 期｜樣本 ${row.sample_size} 份｜來源 ${row.source || "-"}）：最扎堆避雷 [${row.hot_crowd_nums || "-"}] ｜ 最冷門 [${row.cold_crowd_nums || "-"}]`;
  };
  lines.push(fmt("大樂透", payload && payload.dlt));
  lines.push(fmt("雙色球", payload && payload.ssq));
  lotteryCrowdPreview.innerHTML = lines.map((l) => `<div>${l}</div>`).join("");
}

async function loadLotteryStrategySettings() {
  if (!lotteryStrategyForm) return;
  const payload = await api("/api/lottery/crowd");
  const cfg = (payload && payload.config) || {};
  const enabled = cfg.crowdExcludeEnabled !== false;
  if (lotteryCrowdExcludeEnabled) lotteryCrowdExcludeEnabled.checked = enabled;
  if (lotteryCooldownEnabled) lotteryCooldownEnabled.checked = cfg.cooldownEnabled !== false;
  if (lotteryCrowdExcludeWeight) {
    const wStr = String(cfg.crowdExcludeWeight ?? 1.2);
    lotteryCrowdExcludeWeight.value = ["0.6", "1.2", "2.0"].includes(wStr) ? wStr : "1.2";
  }
  if (lotteryFixedDltBack) lotteryFixedDltBack.value = (cfg.raw && cfg.raw["lottery.fixed_dlt_back"]) || "";
  if (lotteryFixedSsqBlue) lotteryFixedSsqBlue.value = (cfg.raw && cfg.raw["lottery.fixed_ssq_blue"]) || "";
  if (lotteryCrowdState) {
    lotteryCrowdState.textContent = enabled ? "反擁擠已開啟" : "反擁擠已關閉";
    lotteryCrowdState.className = enabled ? "badge bg-success-lt text-success" : "badge bg-secondary-lt text-secondary";
  }
  renderCrowdPreview(payload);
}

if (lotteryStrategyForm) {
  lotteryStrategyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/settings/lottery", {
        method: "POST",
        body: JSON.stringify({
          "lottery.crowd_exclude_enabled": lotteryCrowdExcludeEnabled && lotteryCrowdExcludeEnabled.checked ? "1" : "0",
          "lottery.cooldown_enabled": lotteryCooldownEnabled && lotteryCooldownEnabled.checked ? "1" : "0",
          "lottery.crowd_exclude_weight": (lotteryCrowdExcludeWeight && lotteryCrowdExcludeWeight.value) || "1.2",
          "lottery.fixed_dlt_back": (lotteryFixedDltBack && lotteryFixedDltBack.value.trim()) || "",
          "lottery.fixed_ssq_blue": (lotteryFixedSsqBlue && lotteryFixedSsqBlue.value.trim()) || ""
        })
      });
      showToast("彩票反擁擠與策略開關保存成功", "success");
      await loadLotteryStrategySettings();
    } catch (err) {
      showError(err);
    }
  });
}

async function triggerCrowdFetch(type, btn) {
  if (!btn) return;
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "抓取中...";
  try {
    const res = await api("/api/lottery/crowd/fetch", {
      method: "POST",
      body: JSON.stringify({ type })
    });
    if (res && res.ok) {
      showToast(`${type === "dlt" ? "大樂透" : "雙色球"} 第 ${res.issue_code} 期抓取成功（樣本 ${res.sample_size} 份）`, "success");
    } else {
      showToast(`抓取未獲有效樣本：${(res && res.errors && res.errors.join("; ")) || "上游暫不可用"}`, "error");
    }
    await loadLotteryStrategySettings();
  } catch (err) {
    showError(err);
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

if (testFetchDltCrowdBtn) {
  testFetchDltCrowdBtn.addEventListener("click", () => triggerCrowdFetch("dlt", testFetchDltCrowdBtn));
}
if (testFetchSsqCrowdBtn) {
  testFetchSsqCrowdBtn.addEventListener("click", () => triggerCrowdFetch("ssq", testFetchSsqCrowdBtn));
}

Promise.all([loadAccountSettings(), loadTelegram(), loadAiSettings(), loadMFood(), loadBrowserSettings(), loadLotteryStrategySettings()]).catch(showError);


const logoutBtn = document.querySelector("#logoutBtn");
if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST" });
      window.location.href = "/login";
    } catch (err) {
      console.error("Logout failed:", err);
      window.location.href = "/login";
    }
  });
}
