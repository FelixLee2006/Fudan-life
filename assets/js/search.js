/**
 * 全站唯一的「文章数据 + 检索层」。
 * 顶部即时搜索、公众号内搜索、AI 助手的本地 RAG 检索，全部调用这里。
 * 不在其他文件里重复构建文章索引。
 */

/** HTML 转义，所有文章标题/摘要进入 innerHTML 前必须经过这里。 */
export function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/** 统一大小写、全角半角与空白，便于中英文混搜。 */
export function normalizeText(value = "") {
  return String(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 把一句自然语言拆成检索词。
 * 例：「有没有关于志愿者的推送」→ ["志愿者", "志愿", "愿者"]
 * 中文长词额外生成 bigram，提升「志愿服务」这类近似表达的召回率。
 */
export function extractTerms(query = "") {
  let text = normalizeText(query);
  const stopPhrases = [
    "有没有", "有哪些", "有什么", "在哪里", "是什么", "为什么", "怎么样",
    "帮我找", "帮我", "请问", "麻烦", "关于", "相关", "推荐一些", "推荐",
    "一下", "一些", "文章", "推送", "公众号", "最近", "想看", "想找", "找找",
    "可以", "有没有", "哪些", "什么", "怎么", "如何", "吗", "呢", "吧", "呀", "啊",
  ];
  for (const phrase of stopPhrases) {
    text = text.replaceAll(phrase, " ");
  }

  const terms = [];
  const seen = new Set();
  const add = (term, weight) => {
    const clean = term.trim();
    if (!clean || clean.length > 24 || seen.has(clean)) return;
    seen.add(clean);
    terms.push({ text: clean, weight });
  };

  const chunks = text
    .replace(/[，。！？、；：,.!?;:"“”‘’（）()\[\]【】<>《》/\\|@#$%^&*_+=~`]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  for (const chunk of chunks) {
    const cjkRuns = chunk.match(/[\u3400-\u9fff]+/g) || [];
    const latinRuns = chunk.match(/[a-z0-9][a-z0-9.+#-]*/g) || [];

    for (const run of cjkRuns) {
      add(run, 1);
      if (run.length >= 3) {
        for (let i = 0; i < run.length - 1; i += 1) {
          add(run.slice(i, i + 2), 0.28);
        }
      }
    }
    for (const run of latinRuns) add(run, 1);
  }

  // 极短且没有实际含义的检索词丢弃；单字中文保留（如「猫」）。
  return terms.filter((term) => term.text.length > 1 || /[\u3400-\u9fff]/.test(term.text));
}

function termHits(haystack, term) {
  if (!haystack || !term) return 0;
  let count = 0;
  let index = haystack.indexOf(term);
  while (index !== -1 && count < 4) {
    count += 1;
    index = haystack.indexOf(term, index + term.length);
  }
  return count;
}

function recencyScore(dateString) {
  const time = new Date(`${dateString}T00:00:00+08:00`).getTime();
  if (!Number.isFinite(time)) return 0;
  const days = Math.max(0, (Date.now() - time) / 86400000);
  return Math.max(0, 1.2 - days / 900);
}

function stripTags(html = "") {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** 仅用于展示的日期格式。 */
export function formatDate(dateString) {
  if (!dateString) return "日期未知";
  const date = new Date(`${dateString}T00:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return dateString;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date).replaceAll("/", ".");
}

export function formatMonthDay(dateString) {
  if (!dateString) return "";
  const date = new Date(`${dateString}T00:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return dateString;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function relativeDate(dateString) {
  if (!dateString) return "";
  const date = new Date(`${dateString}T00:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.floor((Date.now() - date.getTime()) / 86400000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 7) return `${days} 天前`;
  if (days < 30) return `${Math.floor(days / 7)} 周前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return formatDate(dateString);
}

/** 在已转义的 HTML 文本上标注命中词。 */
export function highlight(text, query) {
  const safe = escapeHtml(text);
  const terms = extractTerms(query)
    .filter((term) => term.weight >= 0.28)
    .map((term) => term.text)
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);
  if (!terms.length) return safe;
  const pattern = terms
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  try {
    return safe.replace(new RegExp(`(${pattern})`, "gi"), "<mark>$1</mark>");
  } catch {
    return safe;
  }
}

/**
 * 创建文章库。一次加载、一次建索引，搜索与 AI 共用同一个实例。
 */
export function createLibrary(rawData) {
  if (!rawData || !Array.isArray(rawData.accounts)) {
    throw new Error("articles.json 格式不正确：缺少 accounts 数组");
  }

  const isSafeWechatLink = (link) => {
    try {
      const url = new URL(String(link));
      return (url.protocol === "https:" || url.protocol === "http:") && url.hostname === "mp.weixin.qq.com";
    } catch {
      return false;
    }
  };

  const accounts = rawData.accounts
    .filter((account) => Array.isArray(account.articles))
    .map((account) => {
      const articles = account.articles
        .filter((article) => article && article.title && isSafeWechatLink(article.link))
        .map((article) => {
          const searchable = {
            title: normalizeText(article.title),
            summary: normalizeText(article.summary || ""),
            tags: normalizeText((article.tags || []).join(" ")),
            account: normalizeText(account.name),
            all: normalizeText(
              [article.title, article.summary, (article.tags || []).join(" "), account.name].join(" "),
            ),
          };
          return Object.freeze({
            ...article,
            accountId: account.id,
            accountName: account.name,
            accountTags: account.tags || [],
            _search: searchable,
          });
        })
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));

      return Object.freeze({ ...account, articles });
    })
    .filter((account) => account.enabled !== false);

  const articles = accounts.flatMap((account) => account.articles);
  const allTags = new Map();
  for (const article of articles) {
    for (const tag of article.tags || []) {
      allTags.set(tag, (allTags.get(tag) || 0) + 1);
    }
  }

  const accountTags = (account) => {
    const counts = new Map();
    for (const tag of account.tags || []) counts.set(tag, (counts.get(tag) || 0) + 2);
    for (const article of account.articles) {
      for (const tag of article.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  };

  const accountsWithStats = accounts.map((account) => ({
    ...account,
    articleCount: account.articles.length,
    latestDate: account.articles[0]?.date || "",
    recentArticles: account.articles.slice(0, 3),
    tagList: accountTags(account),
  }));

  const getAccount = (id) => accountsWithStats.find((account) => account.id === id) || null;

  /**
   * 核心检索函数。
   * @param {string} query 自然语言或关键词
   * @param {{accountId?: string, limit?: number}} options
   * @returns {{article: object, score: number, matched: string[]}[]}
   */
  function search(query, options = {}) {
    const { accountId = "all", limit = 80 } = options;
    const normalizedQuery = normalizeText(query);
    if (!normalizedQuery) return [];

    const terms = extractTerms(query);
    const pool = accountId && accountId !== "all"
      ? (getAccount(accountId)?.articles || [])
      : articles;

    const results = [];
    for (const article of pool) {
      const haystack = article._search;
      let score = 0;
      const matched = [];

      if (haystack.title.includes(normalizedQuery)) {
        score += 22;
        matched.push("标题");
      }
      if (haystack.summary.includes(normalizedQuery)) {
        score += 8;
        matched.push("摘要");
      }
      if (haystack.tags.includes(normalizedQuery)) {
        score += 12;
        matched.push("标签");
      }
      if (haystack.account.includes(normalizedQuery)) {
        score += 10;
        matched.push("公众号");
      }

      let termScore = 0;
      for (const term of terms) {
        const titleHits = termHits(haystack.title, term.text);
        const tagHits = termHits(haystack.tags, term.text);
        const accountHits = termHits(haystack.account, term.text);
        const summaryHits = termHits(haystack.summary, term.text);
        const weight = term.weight;
        termScore += titleHits * 7 * weight;
        termScore += tagHits * 5 * weight;
        termScore += accountHits * 4 * weight;
        termScore += summaryHits * 1.7 * weight;
        if ((titleHits || tagHits || accountHits || summaryHits) && !matched.includes(term.text)) {
          matched.push(term.text);
        }
      }

      // 只有一个 bigram 命中时降权，避免召回过多无关文章。
      if (terms.length && !terms.some((term) => term.weight >= 1 && matched.includes(term.text))) {
        termScore *= 0.55;
      }

      score += termScore;
      if (score <= 0) continue;
      score += recencyScore(article.date);
      results.push({ article, score, matched: matched.slice(0, 6) });
    }

    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return String(b.article.date).localeCompare(String(a.article.date));
    });
    return results.slice(0, limit);
  }

  function searchAccounts(query) {
    const q = normalizeText(query);
    if (!q) return [];
    return accountsWithStats.filter((account) => {
      const text = normalizeText([account.name, account.description, (account.tags || []).join(" ")].join(" "));
      return text.includes(q);
    });
  }

  const latestDate = articles.reduce(
    (latest, article) => (String(article.date) > latest ? String(article.date) : latest),
    "",
  );

  const topTags = [...allTags.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([tag, count]) => ({ tag, count }));

  return {
    raw: rawData,
    meta: rawData.meta || {},
    accounts: accountsWithStats,
    articles,
    latestDate,
    topTags,
    getAccount,
    search,
    searchAccounts,
    accountTags,
    tagStats: [...allTags.entries()].sort((a, b) => b[1] - a[1]),
    stripTags,
  };
}
