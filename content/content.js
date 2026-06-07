// content/content.js — 知乎赞同文章抓取
// API: /api/v3/moments/{slug}/activities?limit=20&desktop=true (游标分页)

let isSyncing = false;
let stopRequested = false;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message).then(sendResponse);
  return true;
});

async function handleMessage(message) {
  switch (message.action) {
    case 'start_sync': return await startSync();
    case 'stop_sync': stopRequested = true; isSyncing = false; return { success: true };
    default: return { success: false, error: 'Unknown action' };
  }
}

// ============================================================
// 辅助
// ============================================================
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function reportToBackground(action, data) {
  try { return await chrome.runtime.sendMessage({ action, data }); }
  catch (e) { console.warn('[ZS] report err:', action); }
}

function sendProgress(current, total, msg) {
  reportToBackground('progress', { current, total, message: msg }).catch(() => {});
}

// ============================================================
// v3 API 抓取赞同列表
// ============================================================
async function fetchActivities(slug, limit = 20, offset = null) {
  let url = `/api/v3/moments/${slug}/activities?limit=${limit}&desktop=true`;
  if (offset) url += `&offset=${offset}`;

  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json', 'x-requested-with': 'fetch' }
  });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  return resp.json();
}

/**
 * 从 activity item 提取文章信息
 */
function extractArticle(item) {
  const target = item.target || item;
  const verb = item.verb || '';

  // 只处理赞同回答
  if (verb !== 'MEMBER_VOTEUP_ANSWER') return null;

  const id = 'answer_' + target.id;
  const title = target.question?.title || '无标题';
  // 确保URL是绝对路径且是web页面链接（知乎API可能返回相对路径或api.zhihu.com的API地址）
  let rawUrl = target.url
    || `/question/${target.question?.id}/answer/${target.id}`;
  // 如果URL不是http开头，补充域名
  if (!rawUrl.startsWith('http')) {
    rawUrl = `https://www.zhihu.com${rawUrl}`;
  }
  // api.zhihu.com 的API地址转换为 www.zhihu.com 的web页面
  if (rawUrl.includes('api.zhihu.com')) {
    rawUrl = rawUrl.replace('api.zhihu.com', 'www.zhihu.com');
    rawUrl = rawUrl.replace('/answers/', '/answer/');
  }
  const url = rawUrl;
  const content = target.content || target.excerpt || '';
  const author = target.author?.name || '';
  // action_time 是赞同时间
  const votedAt = item.action_time
    ? new Date(item.action_time * 1000).toISOString()
    : new Date().toISOString();

  return { id, title, url, type: 'answer', author, content, votedAt, syncedAt: new Date().toISOString() };
}

/**
 * 抓取所有赞同内容（游标分页）
 */
async function syncAllActivities(slug) {
  const articles = [];
  let cursor = null;
  let page = 0;
  const BATCH = 10;
  let batch = [];

  while (!stopRequested) {
    page++;
    const data = await fetchActivities(slug, 20, cursor);

    if (!data.data || !Array.isArray(data.data)) break;

    for (const item of data.data) {
      if (stopRequested) break;

      const article = extractArticle(item);
      if (!article) continue;

      articles.push(article);
      batch.push(article);

      // 每 BATCH 条发送一批给 background
      if (batch.length >= BATCH) {
        await reportToBackground('article_batch', { articles: [...batch] });
        batch = [];
      }

      sendProgress(articles.length, articles.length + 1, '抓取赞同 ' + articles.length + ' 篇...');
    }

    // 检查是否还有更多
    if (data.paging?.is_end || !data.paging?.next) break;

    // 从 next URL 提取 offset 游标
    const nextUrl = new URL(data.paging.next);
    cursor = nextUrl.searchParams.get('offset');
    if (!cursor) break;

    // 页间延迟
    await delay(200 + Math.random() * 200);
  }

  // 发送剩余批次
  if (batch.length > 0) {
    await reportToBackground('article_batch', { articles: batch });
  }

  return articles;
}

// ============================================================
// 主流程
// ============================================================
async function startSync() {
  if (isSyncing) return { success: false, error: '同步已在进行中' };
  isSyncing = true;
  stopRequested = false;

  try {
    // 获取用户信息
    sendProgress(0, 1, '获取用户信息...');
    const meResp = await fetch('/api/v4/me', {
      headers: { 'Accept': 'application/json', 'x-requested-with': 'fetch' }
    });
    if (!meResp.ok) throw new Error('请先登录知乎 (HTTP ' + meResp.status + ')');
    const me = await meResp.json();
    const slug = me.url_token || me.id;
    console.log('[ZS] User:', me.name, slug);

    // 抓取所有赞同内容
    const articles = await syncAllActivities(slug);

    // 去重
    const uniqueArticles = [];
    const seen = new Set();
    for (const a of articles) {
      if (!seen.has(a.id)) {
        seen.add(a.id);
        uniqueArticles.push(a);
      }
    }

    console.log('[ZS] Total unique articles:', uniqueArticles.length);

    await reportToBackground('sync_complete', {
      total: uniqueArticles.length,
      errors: [],
      stopped: stopRequested
    });

    sendProgress(uniqueArticles.length, uniqueArticles.length,
      stopRequested ? '已停止 (已抓取 ' + uniqueArticles.length + ' 篇)' : '同步完成！共 ' + uniqueArticles.length + ' 篇赞同文章');

    isSyncing = false;
    return { success: true, total: uniqueArticles.length };

  } catch (e) {
    console.error('[ZS] Sync error:', e);
    await reportToBackground('sync_error', { message: e.message });
    isSyncing = false;
    return { success: false, error: e.message };
  }
}

console.log('[Zhihu Search] Content script v4 (v3 API) loaded on', window.location.href);
