// utils/db.js — IndexedDB 封装
// Database: ZhihuUpvotes
// Object Store: articles (keyPath: id)

const DB_NAME = 'ZhihuUpvotes';
const DB_VERSION = 1;
const STORE_NAME = 'articles';

/**
 * 打开数据库连接
 */
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('url', 'url', { unique: true });
        store.createIndex('type', 'type', { unique: false });
        store.createIndex('syncedAt', 'syncedAt', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      resolve(event.target.result);
    };

    request.onerror = (event) => {
      reject(new Error(`IndexedDB open failed: ${event.target.error}`));
    };
  });
}

/**
 * 存入/更新一篇文章
 * @param {Object} article - { id, title, url, content, type, author, votedAt, syncedAt }
 */
async function putArticle(article) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.put(article);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      // 如果是唯一索引冲突 (url 重复), 忽略
      if (request.error && request.error.name === 'ConstraintError') {
        console.warn(`Duplicate article, skipping: ${article.url}`);
        resolve(null);
      } else {
        reject(request.error);
      }
    };
  });
}

/**
 * 批量存入文章
 * @param {Array<Object>} articles
 */
async function putArticlesBatch(articles) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    let completed = 0;
    let skipped = 0;

    tx.oncomplete = () => resolve({ completed, skipped });
    tx.onerror = (event) => reject(event.target.error);

    for (const article of articles) {
      const request = store.put(article);
      request.onsuccess = () => completed++;
      request.onerror = (event) => {
        if (event.target.error && event.target.error.name === 'ConstraintError') {
          skipped++;
        }
        // Don't stop the transaction on individual errors
        event.stopPropagation();
      };
    }
  });
}

/**
 * 获取所有文章
 * @returns {Promise<Array<Object>>}
 */
async function getAllArticles() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

/**
 * 获取文章总数
 * @returns {Promise<number>}
 */
async function getArticleCount() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.count();

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * 根据ID获取文章
 * @param {string} id
 */
async function getArticle(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(id);

    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

/**
 * 检查文章是否已存在（通过ID）
 * @param {string} id
 * @returns {Promise<boolean>}
 */
async function articleExists(id) {
  const article = await getArticle(id);
  return article !== null;
}

/**
 * 获取所有已有文章ID集合（用于增量同步判定）
 * @returns {Promise<Set<string>>}
 */
async function getExistingIds() {
  const articles = await getAllArticles();
  return new Set(articles.map(a => a.id));
}

/**
 * 清除所有数据
 */
async function clearAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.clear();

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// Export for service worker context
if (typeof self !== 'undefined') {
  self.DB_NAME = DB_NAME;
  self.DB_VERSION = DB_VERSION;
  self.STORE_NAME = STORE_NAME;
  self.openDB = openDB;
  self.putArticle = putArticle;
  self.putArticlesBatch = putArticlesBatch;
  self.getAllArticles = getAllArticles;
  self.getArticleCount = getArticleCount;
  self.getArticle = getArticle;
  self.articleExists = articleExists;
  self.getExistingIds = getExistingIds;
  self.clearAll = clearAll;
}
