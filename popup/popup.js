// popup/popup.js — 弹窗UI交互逻辑
// 职责：搜索、同步触发、进度显示、结果列表渲染

// ============================================================
// DOM 元素引用
// ============================================================
const elements = {
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  statusBar: document.getElementById('statusBar'),
  statusText: document.getElementById('statusText'),
  syncBtn: document.getElementById('syncBtn'),
  syncBtnText: document.getElementById('syncBtnText'),
  clearBtn: document.getElementById('clearBtn'),
  progressContainer: document.getElementById('progressContainer'),
  progressFill: document.getElementById('progressFill'),
  progressPercent: document.getElementById('progressPercent'),
  progressDetail: document.getElementById('progressDetail'),
  resultsArea: document.getElementById('resultsArea'),
  resultsHeader: document.getElementById('resultsHeader'),
  resultsCount: document.getElementById('resultsCount'),
  resultsList: document.getElementById('resultsList'),
  emptyState: document.getElementById('emptyState'),
  noResults: document.getElementById('noResults'),
  noResultsDesc: document.getElementById('noResultsDesc'),
  searchingIndicator: document.getElementById('searchingIndicator'),
  footerStats: document.getElementById('footerStats'),
  actions: document.getElementById('actions'),
};

// ============================================================
// 状态
// ============================================================
let searchTimeout = null;
let lastSearchQuery = '';
let pollingInterval = null;

// ============================================================
// 初始化
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
  console.log('[Zhihu Search Popup] Initializing...');

  // 绑定事件
  bindEvents();

  // 加载状态
  await refreshStatus();

  // 如果正在同步，开始轮询进度
  const state = await getBackgroundStatus();
  if (state && state.status === 'syncing') {
    startPolling();
  }
});

// ============================================================
// 事件绑定
// ============================================================
function bindEvents() {
  // 搜索输入
  elements.searchInput.addEventListener('input', onSearchInput);
  elements.searchInput.addEventListener('keydown', onSearchKeydown);

  // 清除搜索
  elements.clearSearchBtn.addEventListener('click', onClearSearch);

  // 同步按钮
  elements.syncBtn.addEventListener('click', onStartSync);

  // 清除数据按钮
  elements.clearBtn.addEventListener('click', onClearData);
}

// ============================================================
// 搜索相关
// ============================================================
function onSearchInput() {
  const query = elements.searchInput.value;

  // 显示/隐藏清除按钮
  if (query.length > 0) {
    elements.clearSearchBtn.classList.add('visible');
  } else {
    elements.clearSearchBtn.classList.remove('visible');
  }

  // Debounce 搜索
  if (searchTimeout) {
    clearTimeout(searchTimeout);
  }

  if (query.trim().length === 0) {
    showEmptyState();
    return;
  }

  searchTimeout = setTimeout(() => {
    performSearch(query.trim());
  }, 200);
}

function onSearchKeydown(e) {
  // Escape 清除搜索
  if (e.key === 'Escape') {
    onClearSearch();
  }
}

function onClearSearch() {
  elements.searchInput.value = '';
  elements.clearSearchBtn.classList.remove('visible');
  lastSearchQuery = '';
  showEmptyState();
  elements.searchInput.focus();
}

async function performSearch(query) {
  if (query === lastSearchQuery) return;
  lastSearchQuery = query;

  // 显示搜索中状态
  showSearching();

  try {
    const result = await chrome.runtime.sendMessage({
      action: 'search',
      data: { query }
    });

    if (!result || !result.success) {
      showNoResults(query, result?.error || 'Search failed');
      return;
    }

    const { results, total } = result.data;

    if (results.length === 0) {
      showNoResults(query);
    } else {
      renderResults(results, total, query);
    }

  } catch (e) {
    console.error('[Zhihu Search Popup] Search error:', e);
    showNoResults(query, e.message);
  }
}

// ============================================================
// 同步相关
// ============================================================
async function onStartSync() {
  const state = await getBackgroundStatus();

  if (state && state.status === 'syncing') {
    // 正在同步中，改为停止
    await chrome.runtime.sendMessage({ action: 'stop_sync' });
    return;
  }

  // 禁用搜索框
  elements.searchInput.disabled = true;

  // 更新UI为同步中
  setUIState('syncing');

  // 开始轮询进度（必须在start_sync之前启动，因为content script的start_sync
  // 会阻塞到同步全部完成才返回，之后才开始轮询就看不到实时进度了）
  startPolling();

  try {
    const result = await chrome.runtime.sendMessage({ action: 'start_sync' });

    if (!result || !result.success) {
      showError(result?.error || 'Failed to start sync');
      await refreshStatus();
      return;
    }

  } catch (e) {
    console.error('[Zhihu Search Popup] Start sync error:', e);
    showError(e.message);
    await refreshStatus();
  }
}

async function onClearData() {
  const confirmed = confirm('Clear all synced data? This cannot be undone.');
  if (!confirmed) return;

  try {
    await chrome.runtime.sendMessage({ action: 'clear_data' });
    await refreshStatus();
    elements.searchInput.value = '';
    elements.searchInput.disabled = true;
    elements.clearSearchBtn.classList.remove('visible');
    showEmptyState();
  } catch (e) {
    console.error('[Zhihu Search Popup] Clear data error:', e);
  }
}

// ============================================================
// 进度轮询
// ============================================================
function startPolling() {
  if (pollingInterval) return;

  pollingInterval = setInterval(async () => {
    const state = await getBackgroundStatus();

    if (!state) return;

    const { status, currentProgress } = state;

    if (status === 'syncing') {
      updateProgress(currentProgress);
    } else {
      stopPolling();
      await refreshStatus();

      // 同步完成后自动启用搜索
      if (status === 'ready') {
        elements.searchInput.disabled = false;
        elements.searchInput.focus();
      }
    }
  }, 500);
}

function stopPolling() {
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
}

function updateProgress(progress) {
  if (!progress) return;

  const { current, total } = progress;
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;

  elements.progressContainer.style.display = 'block';
  elements.progressFill.style.width = `${pct}%`;
  elements.progressPercent.textContent = `${pct}%`;
  elements.progressDetail.textContent = `${current} / ${total}`;
}

// ============================================================
// UI状态管理
// ============================================================
function setUIState(status) {
  switch (status) {
    case 'syncing':
      elements.syncBtnText.textContent = 'Stop';
      elements.syncBtn.classList.add('syncing');
      elements.syncBtn.classList.remove('btn-primary');
      elements.syncBtn.classList.add('btn-danger');
      elements.clearBtn.disabled = true;
      elements.progressContainer.style.display = 'block';
      elements.emptyState.style.display = 'none';
      elements.noResults.style.display = 'none';
      elements.searchingIndicator.style.display = 'none';
      elements.statusText.innerHTML = '<span class="status-dot syncing"></span> Syncing...';
      break;

    case 'ready':
      elements.syncBtnText.textContent = 'Resync';
      elements.syncBtn.classList.remove('syncing', 'btn-danger');
      elements.syncBtn.classList.add('btn-primary');
      elements.clearBtn.disabled = false;
      elements.progressContainer.style.display = 'none';
      break;

    case 'idle':
      elements.syncBtnText.textContent = 'Start Sync';
      elements.syncBtn.classList.remove('syncing', 'btn-danger');
      elements.syncBtn.classList.add('btn-primary');
      elements.clearBtn.disabled = true;
      elements.progressContainer.style.display = 'none';
      break;
  }
}

async function refreshStatus() {
  try {
    const result = await chrome.runtime.sendMessage({ action: 'get_status' });

    if (!result || !result.success) {
      setUIState('idle');
      elements.statusText.innerHTML = '<span class="status-dot idle"></span> Not synced yet';
      elements.footerStats.textContent = '';
      return;
    }

    const state = result.data;
    const { status, totalArticles, lastSyncTime, errors } = state;

    // 更新状态文字
    if (status === 'syncing') {
      setUIState('syncing');
      updateProgress(state.currentProgress);
    } else if (status === 'ready' && totalArticles > 0) {
      setUIState('ready');
      elements.searchInput.disabled = false;

      let statusHtml = `<span class="status-dot ready"></span> Synced: <strong>${totalArticles}</strong> articles`;
      if (lastSyncTime) {
        const date = new Date(lastSyncTime);
        const timeStr = formatRelativeTime(date);
        statusHtml += ` · Last sync: ${timeStr}`;
      }
      if (errors && errors.length > 0) {
        statusHtml += ` · ⚠️ ${errors.length} errors`;
      }
      elements.statusText.innerHTML = statusHtml;
    } else {
      setUIState('idle');
      elements.searchInput.disabled = true;
      elements.statusText.innerHTML = '<span class="status-dot idle"></span> Not synced yet';
    }

    // 更新 footer
    if (totalArticles > 0) {
      elements.footerStats.textContent = `${totalArticles} articles indexed`;
    } else {
      elements.footerStats.textContent = 'No data yet';
    }

    // 如果数据为空且不在同步中，显示空状态
    if (totalArticles === 0 && status !== 'syncing') {
      showEmptyState();
    }

  } catch (e) {
    console.error('[Zhihu Search Popup] Refresh status error:', e);
    setUIState('idle');
  }
}

// ============================================================
// 结果渲染
// ============================================================
function renderResults(results, total, query) {
  // 隐藏空状态/没有结果/搜索中
  elements.emptyState.style.display = 'none';
  elements.noResults.style.display = 'none';
  elements.searchingIndicator.style.display = 'none';

  // 显示结果头部
  elements.resultsHeader.style.display = 'block';
  elements.resultsCount.textContent = `Results (${total}):`;

  // 渲染列表
  elements.resultsList.innerHTML = '';

  for (const item of results) {
    const el = createResultItem(item, query);
    elements.resultsList.appendChild(el);
  }
}

function createResultItem(item, query) {
  const div = document.createElement('div');
  div.className = 'result-item';

  // 类型标签
  const typeLabel = item.type === 'answer' ? 'Answer' :
                    item.type === 'article' ? 'Article' :
                    item.type === 'pin' ? 'Pin' : item.type;

  // 格式化时间
  const timeStr = item.votedAt ? formatRelativeTime(new Date(item.votedAt)) : '';

  // 高亮标题
  const titleHtml = highlightText(item.title || 'Untitled', query);

  // 高亮摘要
  const snippetHtml = highlightText(item.snippet || '', query);

  div.innerHTML = `
    <div class="result-title">${titleHtml}</div>
    <div class="result-meta">
      <span class="type-badge">${typeLabel}</span>
      ${item.author ? `<span>${escapeHtml(item.author)}</span>` : ''}
      ${timeStr ? `<span>${timeStr}</span>` : ''}
    </div>
    ${snippetHtml ? `<div class="result-snippet">${snippetHtml}</div>` : ''}
  `;

  // 点击打开知乎原文
  div.addEventListener('click', () => {
    let url = item.url;
    // 兜底：如果url为空，从type和id构造
    if (!url) {
      const rawId = item.id ? item.id.replace(/^(answer_|article_)/, '') : '';
      url = `https://www.zhihu.com/${item.type}/${rawId}`;
    }
    // 确保是绝对URL
    if (!url.startsWith('http')) {
      url = `https://www.zhihu.com${url}`;
    }
    // api.zhihu.com 的API地址转换为 www.zhihu.com
    if (url.includes('api.zhihu.com')) {
      url = url.replace('api.zhihu.com', 'www.zhihu.com');
      url = url.replace('/answers/', '/answer/');
    }
    chrome.tabs.create({ url }).catch(err => {
      console.error('[Zhihu Search] Failed to open tab:', err);
    });
  });

  return div;
}

function showEmptyState() {
  elements.resultsList.innerHTML = '';
  elements.emptyState.style.display = 'flex';
  elements.noResults.style.display = 'none';
  elements.searchingIndicator.style.display = 'none';
  elements.resultsHeader.style.display = 'none';
}

function showNoResults(query, errorMsg) {
  elements.resultsList.innerHTML = '';
  elements.emptyState.style.display = 'none';
  elements.noResults.style.display = 'flex';
  elements.searchingIndicator.style.display = 'none';
  elements.resultsHeader.style.display = 'none';

  elements.noResultsDesc.textContent = errorMsg
    ? `Error searching "${query}": ${errorMsg}`
    : `No articles found containing "${query}"`;
}

function showSearching() {
  elements.emptyState.style.display = 'none';
  elements.noResults.style.display = 'none';
  elements.searchingIndicator.style.display = 'flex';
  elements.resultsHeader.style.display = 'none';
}

function showError(message) {
  elements.statusText.innerHTML = `<span style="color: var(--danger);">❌ ${escapeHtml(message)}</span>`;
}

// ============================================================
// 工具函数
// ============================================================
function highlightText(text, query) {
  if (!text || !query) return escapeHtml(text);

  // 构建正则：将query中的字符作为独立的匹配单元
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');

  return escapeHtml(text).replace(
    new RegExp(`(${escaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
    '<span class="highlight">$1</span>'
  );
}

function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatRelativeTime(date) {
  const now = new Date();
  const diff = now - date;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 30) {
    return date.toLocaleDateString('zh-CN');
  } else if (days > 0) {
    return `${days}d ago`;
  } else if (hours > 0) {
    return `${hours}h ago`;
  } else if (minutes > 0) {
    return `${minutes}m ago`;
  } else {
    return 'just now';
  }
}

async function getBackgroundStatus() {
  try {
    const result = await chrome.runtime.sendMessage({ action: 'get_status' });
    return result && result.success ? result.data : null;
  } catch (e) {
    console.error('[Zhihu Search Popup] getBackgroundStatus error:', e);
    return null;
  }
}
