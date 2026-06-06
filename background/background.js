// background/background.js — Service Worker
// 职责：消息中枢 + IndexedDB管理 + MiniSearch索引管理 + 爬取状态机

// ============================================================
// 导入依赖 (通过 importScripts in service worker)
// ============================================================
try {
  importScripts('../utils/db.js', '../lib/minisearch.min.js', '../utils/search-engine.js');
} catch (e) {
  console.error('Failed to import dependencies:', e);
}

// ============================================================
// 状态管理
// ============================================================
const SYNC_STATE_KEY = 'sync_state';

async function getSyncState() {
  const result = await chrome.storage.local.get(SYNC_STATE_KEY);
  return result[SYNC_STATE_KEY] || {
    status: 'idle',        // idle | syncing | ready
    totalArticles: 0,
    lastSyncTime: null,
    currentProgress: { current: 0, total: 0 },
    errors: []
  };
}

async function setSyncState(updates) {
  const current = await getSyncState();
  const merged = { ...current, ...updates };
  await chrome.storage.local.set({ [SYNC_STATE_KEY]: merged });
  return merged;
}

// ============================================================
// 初始化
// ============================================================
async function initialize() {
  console.log('[Zhihu Search] Background service worker started');

  // 初始化 MiniSearch
  initSearchEngine();

  // 尝试从 IndexedDB 重建索引
  try {
    const count = await rebuildIndex();
    console.log(`[Zhihu Search] Index rebuilt with ${count} articles`);
    if (count > 0) {
      await setSyncState({ status: 'ready', totalArticles: count });
    }
  } catch (e) {
    console.warn('[Zhihu Search] Index rebuild failed (may be first run):', e.message);
  }
}

// 启动时初始化
initialize();

// ============================================================
// Content Script 消息处理
// ============================================================

/**
 * 查找知乎标签页中激活的 content script 并发送消息
 */
async function sendToContentScript(message) {
  try {
    // 查找所有知乎标签页
    const tabs = await chrome.tabs.query({ url: ['https://www.zhihu.com/*', 'https://zhihu.com/*'] });

    if (tabs.length === 0) {
      // 自动打开知乎标签页
      try {
        const newTab = await chrome.tabs.create({ url: 'https://www.zhihu.com', active: false });
        // 等待页面加载
        await new Promise(resolve => setTimeout(resolve, 5000));
        const response = await chrome.tabs.sendMessage(newTab.id, message);
        // 静默关闭临时标签页（如果不需要展示）
        return response;
      } catch (e2) {
        return { success: false, error: '未找到知乎标签页。请先在浏览器中打开 zhihu.com 并登录。' };
      }
    }

    // 优先使用活跃标签页
    const activeTab = tabs.find(t => t.active) || tabs[0];

    const response = await chrome.tabs.sendMessage(activeTab.id, message);
    return response;
  } catch (e) {
    return { success: false, error: `发送消息失败: ${e.message}. 请确保知乎页面已完全加载。` };
  }
}

// ============================================================
// 消息路由
// ============================================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse);
  return true; // keep channel open for async response
});

async function handleMessage(message, sender) {
  const { action, data } = message;

  switch (action) {
    // --- Popup → Background ---
    case 'get_status':
      return await handleGetStatus();

    case 'start_sync':
      return await handleStartSync();

    case 'stop_sync':
      return await handleStopSync();

    case 'search':
      return await handleSearch(data.query);

    case 'clear_data':
      return await handleClearData();

    // --- Content Script → Background ---
    case 'article_data':
      return await handleArticleData(data);

    case 'article_batch':
      return await handleArticleBatch(data.articles);

    case 'progress':
      return await handleProgress(data);

    case 'sync_complete':
      return await handleSyncComplete(data);

    case 'sync_error':
      return await handleSyncError(data);

    default:
      return { success: false, error: `Unknown action: ${action}` };
  }
}

// ============================================================
// 消息处理函数
// ============================================================

async function handleGetStatus() {
  const state = await getSyncState();
  const count = await getArticleCount();
  const indexedCount = getIndexedCount();

  return {
    success: true,
    data: {
      ...state,
      totalArticles: count,
      indexedCount: indexedCount
    }
  };
}

async function handleStartSync() {
  const state = await getSyncState();

  if (state.status === 'syncing') {
    return { success: false, error: '同步正在进行中，请等待完成' };
  }

  // 更新状态
  await setSyncState({
    status: 'syncing',
    currentProgress: { current: 0, total: 0 },
    errors: []
  });

  // 通知 content script 开始爬取
  const result = await sendToContentScript({ action: 'start_sync' });

  if (!result || !result.success) {
    await setSyncState({
      status: 'idle',
      errors: [result?.error || '启动同步失败']
    });
  }

  return result || { success: false, error: '启动同步失败' };
}

async function handleStopSync() {
  await setSyncState({ status: 'idle' });
  await sendToContentScript({ action: 'stop_sync' });
  return { success: true };
}

async function handleSearch(query) {
  if (!query || !query.trim()) {
    return { success: true, data: [] };
  }

  const results = search(query, 50);
  const state = await getSyncState();

  // 为每个结果生成匹配片段 (snippet)
  const enriched = [];
  for (const r of results) {
    // 从 IndexedDB 获取全文以生成片段
    const article = await getArticle(r.id);
    const snippet = article
      ? generateSnippet(article.content, query, 150)
      : '';

    enriched.push({
      ...r,
      snippet
    });
  }

  return {
    success: true,
    data: {
      results: enriched,
      total: results.length,
      query
    }
  };
}

async function handleClearData() {
  try {
    await clearAll();
    if (getSearchEngine()) {
      getSearchEngine().removeAll();
    }
    await setSyncState({
      status: 'idle',
      totalArticles: 0,
      lastSyncTime: null,
      currentProgress: { current: 0, total: 0 },
      errors: []
    });
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleArticleData(articleData) {
  try {
    await putArticle(articleData);
    addToIndex(articleData);
    return { success: true };
  } catch (e) {
    console.error('[Zhihu Search] Failed to store article:', e);
    return { success: false, error: e.message };
  }
}

async function handleArticleBatch(articles) {
  try {
    await putArticlesBatch(articles);
    addBatchToIndex(articles);
    return { success: true, count: articles.length };
  } catch (e) {
    console.error('[Zhihu Search] Failed to store batch:', e);
    return { success: false, error: e.message };
  }
}

async function handleProgress(progressData) {
  await setSyncState({
    currentProgress: {
      current: progressData.current,
      total: progressData.total
    }
  });
  return { success: true };
}

async function handleSyncComplete(summary) {
  const count = await getArticleCount();
  await setSyncState({
    status: 'ready',
    totalArticles: count,
    lastSyncTime: new Date().toISOString(),
    currentProgress: { current: count, total: count },
    errors: summary.errors || []
  });
  console.log(`[Zhihu Search] Sync complete: ${count} articles`);
  return { success: true, totalArticles: count };
}

async function handleSyncError(errorData) {
  const state = await getSyncState();
  const errors = [...(state.errors || []), errorData.message];
  await setSyncState({ status: 'ready', errors });
  return { success: true };
}
