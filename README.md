# 知乎赞同搜索 — 浏览器插件

抓取知乎用户所有**赞同**（点赞）过的文章/回答，支持中文全文搜索。

## 功能

- 🔄 **一键同步**：从知乎抓取你所有赞同过的文章和回答全文（v3 API，游标分页）
- 🔍 **全文搜索**：中文字符级搜索，实时显示（MiniSearch 引擎）
- 💡 **高亮显示**：搜索结果中匹配关键词高亮
- 🔗 **一键跳转**：点击搜索结果直接打开知乎原文

## 安装

### Edge 浏览器

1. 打开 `edge://extensions/`
2. 开启「**开发人员模式**」
3. 点击「**加载解压缩的扩展**」
4. 选择本项目文件夹

### Chrome 浏览器

1. 打开 `chrome://extensions/`
2. 开启「**开发者模式**」
3. 点击「**加载已解压的扩展程序**」
4. 选择本项目文件夹

## 使用

1. 在浏览器中打开 [zhihu.com](https://www.zhihu.com) 并登录
2. 点击工具栏插件图标 🔍
3. 点击「**开始同步**」— 首次同步会抓取所有历史赞同
4. 在搜索框输入中文关键词，实时搜索

## 原理

- 通过 `/api/v3/moments/{user}/activities?desktop=true` 获取赞同列表
- 通过 `/api/v4/answers/{id}?include=content` 获取全文
- 数据存储在浏览器本地 IndexedDB，不上传任何服务器

## 隐私

- 所有数据存储在本地浏览器
- 仅在 `zhihu.com` 域名下运行
- 不收集或上传任何用户数据

## 文件结构

```
├── manifest.json           # MV3 配置
├── icons/                  # 插件图标
├── popup/                  # 弹窗 UI
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── background/
│   └── background.js       # Service Worker (消息路由 + 数据管理)
├── content/
│   └── content.js          # 知乎数据抓取 (v3 moments API)
├── lib/
│   └── minisearch.min.js   # MiniSearch 全文搜索引擎
└── utils/
    ├── db.js               # IndexedDB 封装
    └── search-engine.js    # MiniSearch 索引 + 搜索
```

## License

MIT
