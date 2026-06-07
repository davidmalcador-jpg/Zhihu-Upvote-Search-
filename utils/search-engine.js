// utils/search-engine.js — MiniSearch 全文检索引擎封装
// 中文支持：按字符切分 + 英文按词切分

let searchEngine = null;

/**
 * 初始化搜索引擎
 */
function initSearchEngine() {
  searchEngine = new MiniSearch({
    fields: ['title', 'content'],
    storeFields: ['id', 'title', 'url', 'type', 'author', 'votedAt'],
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      combineWith: 'AND',
      boost: {
        title: 3,
        content: 1
      }
    },
    // 自定义分词：中文逐字 + 英文按词 + 数字保留
    tokenize: (string) => {
      if (!string) return [];
      // 匹配: 连续的中文字符(逐个拆分) | 连续的英文/数字 | 单个标点跳过
      const tokens = [];
      const cleaned = string.replace(/<[^>]+>/g, ' '); // 去掉HTML标签
      // 对每个中文字符单独处理，对英文/数字保持连续
      const segments = cleaned.match(/[一-鿿㐀-䶿]|[a-zA-Z0-9]+/g) || [];
      for (const seg of segments) {
        if (/[一-鿿㐀-䶿]/.test(seg)) {
          // 中文：逐字拆分
          tokens.push(...seg.split(''));
        } else {
          // 英文/数字：原样保留
          tokens.push(seg.toLowerCase());
        }
      }
      return tokens;
    }
  });

  return searchEngine;
}

/**
 * 重建索引（从 IndexedDB 中读取所有文章）
 */
async function rebuildIndex() {
  const articles = await getAllArticles();
  if (!searchEngine) {
    initSearchEngine();
  }
  searchEngine.removeAll();
  searchEngine.addAll(articles.map(a => ({
    id: a.id,
    title: a.title || '',
    content: a.content || '',
    url: normalizeUrl(a.url),
    type: a.type || '',
    author: a.author || '',
    votedAt: a.votedAt || ''
  })));
  return articles.length;
}

/**
 * 添加单篇文章到索引
 * @param {Object} article
 */
function addToIndex(article) {
  if (!searchEngine) {
    initSearchEngine();
  }
  try {
    searchEngine.add({
      id: article.id,
      title: article.title || '',
      content: article.content || '',
      url: normalizeUrl(article.url),
      type: article.type || '',
      author: article.author || '',
      votedAt: article.votedAt || ''
    });
  } catch (e) {
    console.warn(`Failed to add article to index: ${article.id}`, e);
  }
}

/**
 * 批量添加到索引
 * @param {Array<Object>} articles
 */
function addBatchToIndex(articles) {
  if (!searchEngine) {
    initSearchEngine();
  }
  const docs = articles.map(a => ({
    id: a.id,
    title: a.title || '',
    content: a.content || '',
    url: normalizeUrl(a.url),
    type: a.type || '',
    author: a.author || '',
    votedAt: a.votedAt || ''
  }));
  try {
    searchEngine.addAll(docs);
  } catch (e) {
    console.warn('Failed to batch add to index', e);
  }
}

/**
 * 执行搜索
 * @param {string} query
 * @param {number} topK - 返回结果数量上限
 * @returns {Array} 搜索结果，包含匹配信息
 */
function search(query, topK = 50) {
  if (!searchEngine) {
    initSearchEngine();
  }
  if (!query || !query.trim()) {
    return [];
  }
  const results = searchEngine.search(query.trim(), {
    prefix: true,
    fuzzy: 0.2,
  });

  // 截取topK
  const sliced = results.slice(0, topK);

  return sliced.map(r => ({
    id: r.id,
    title: r.title,
    url: r.url,
    type: r.type,
    author: r.author,
    votedAt: r.votedAt,
    score: r.score,
    matchTerms: Object.keys(r.match || {}),
    terms: r.terms || [],
    match: r.match || {}
  }));
}

/**
 * 生成匹配片段（用于搜索结果显示）
 * @param {string} content - 全文内容
 * @param {string} query - 搜索词
 * @param {number} maxLength - 片段最大长度
 * @returns {string} 带高亮标记的片段
 */
function generateSnippet(content, query, maxLength = 120) {
  if (!content || !query) return '';

  // 去除HTML标签
  const plainText = content.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const queryChars = query.trim().split('');

  // 查找第一个匹配字符的位置
  let matchIndex = -1;
  for (const ch of queryChars) {
    const idx = plainText.indexOf(ch);
    if (idx !== -1) {
      matchIndex = idx;
      break;
    }
  }

  if (matchIndex === -1) {
    // 没找到精确匹配，返回开头
    return plainText.substring(0, maxLength) + (plainText.length > maxLength ? '...' : '');
  }

  // 从匹配位置前后各取一半
  const half = Math.floor(maxLength / 2);
  let start = Math.max(0, matchIndex - half);
  let end = Math.min(plainText.length, matchIndex + half);

  // 调整到完整的字符边界
  if (start > 0) {
    // 尝试从空格或中文标点处开始
    const prefix = plainText.substring(Math.max(0, start - 10), start);
    const boundary = prefix.search(/[。，！？；、\s]/);
    if (boundary !== -1) {
      start = start - 10 + boundary + 1;
    }
  }

  const snippet = plainText.substring(start, end);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < plainText.length ? '...' : '';

  return prefix + snippet + suffix;
}

/**
 * 获取搜索引擎实例（用于直接操作）
 */
function getSearchEngine() {
  if (!searchEngine) {
    initSearchEngine();
  }
  return searchEngine;
}

/**
 * 获取已索引的文章数量
 */
function getIndexedCount() {
  if (!searchEngine) return 0;
  return searchEngine.documentCount;
}

/**
 * 规范化URL：确保是 www.zhihu.com 的绝对web页面地址
 */
function normalizeUrl(url) {
  if (!url) return '';
  let result = url;
  if (!result.startsWith('http')) {
    result = `https://www.zhihu.com${result}`;
  }
  if (result.includes('api.zhihu.com')) {
    result = result.replace('api.zhihu.com', 'www.zhihu.com');
    result = result.replace('/answers/', '/answer/');
  }
  return result;
}

// Export for service worker context
if (typeof self !== 'undefined') {
  self.initSearchEngine = initSearchEngine;
  self.rebuildIndex = rebuildIndex;
  self.addToIndex = addToIndex;
  self.addBatchToIndex = addBatchToIndex;
  self.search = search;
  self.generateSnippet = generateSnippet;
  self.normalizeUrl = normalizeUrl;
  self.getSearchEngine = getSearchEngine;
  self.getIndexedCount = getIndexedCount;
}
