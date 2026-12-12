/**
 * 全站可调配置。
 * 这里不放置任何密钥；密钥只通过浏览器设置或服务端环境变量提供。
 */
window.SITE_CONFIG = {
  siteName: "复旦生活",
  tagline: "复旦大学公众号文章索引",
  ai: {
    // 服务端代理地址（本地 Python 服务 / Vercel Serverless 均使用这个路径）
    proxyPath: "/api/chat",
    healthPath: "/api/health",
    // 静态托管且没有 Serverless 时，浏览器直连的默认 OpenAI 兼容地址
    defaultEndpoint: "https://api.deepseek.com/chat/completions",
    defaultModel: "deepseek-chat",
    requestTimeoutMs: 60000,
  },
  dataPath: "data/articles.json",
};
