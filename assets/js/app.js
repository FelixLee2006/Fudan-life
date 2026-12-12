/**
 * 页面入口：加载唯一一份 articles.json，构建唯一一个检索层，
 * 再渲染「公众号首页 / 公众号文章页 / 全站搜索页」三种视图。
 */
import {
  createLibrary,
  escapeHtml,
  formatDate,
  formatMonthDay,
  highlight,
  relativeDate,
} from "./search.js";
import { createAIAssistant } from "./ai.js";

const app = document.getElementById("main");
const searchInput = document.getElementById("globalSearch");
const searchShell = document.getElementById("searchShell");
const searchPanel = document.getElementById("searchPanel");
const searchClear = document.getElementById("searchClear");
const searchScope = document.getElementById("searchScope");
const searchSubmit = document.getElementById("searchSubmit");
const header = document.getElementById("siteHeader");
const menuToggle = document.getElementById("menuToggle");
const mobileNav = document.getElementById("mobileNav");
const footerUpdated = document.getElementById("footerUpdated");

const ICONS = {
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" stroke-linecap="round"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

let library = null;
let assistant = null;
let homeTag = "全部";
const accountTagState = new Map();
let searchTimer = null;

/* ---------------- 通用渲染片段 ---------------- */

function avatarHTML(account, extraClass = "") {
  const shortName = account.id === "fudan-official"
    ? "复"
    : String(account.name || "复").replace(/^复旦大学/, "").replace(/^复旦/, "");
  const initial = [...shortName][0] || "复";
  const image = account.avatar
    ? `<img src="${escapeHtml(account.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
    : "";
  return `<span class="avatar ${extraClass}" aria-hidden="true"><span>${escapeHtml(initial)}</span>${image}</span>`;
}

function dateParts(dateString) {
  const date = new Date(`${dateString}T00:00:00+08:00`);
  if (Number.isNaN(date.getTime())) {
    return { main: "—", sub: dateString || "日期未知" };
  }
  const relative = relativeDate(dateString);
  return {
    main: `${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`,
    // 超过一年的文章 relativeDate 会退化为“2025.04.19”，此时不再重复年份。
    sub: relative.includes(".") ? `${date.getFullYear()}` : `${date.getFullYear()} · ${relative}`,
  };
}

function articleLink(article, text, className = "", ariaLabel = "") {
  return `<a${className ? ` class="${className}"` : ""} href="${escapeHtml(article.link)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" title="在微信中阅读原文"${ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : ""}>${text}</a>`;
}

function tagsHTML(tags = [], className = "") {
  return tags
    .map((tag) => `<span class="tag ${className}">${escapeHtml(tag)}</span>`)
    .join("");
}

function articleRow(article, query = "", options = {}) {
  const { showAccount = false } = options;
  const title = query ? highlight(article.title, query) : escapeHtml(article.title);
  const summary = article.summary
    ? (query ? highlight(article.summary, query) : escapeHtml(article.summary))
    : "这篇推送没有提供摘要，点击标题前往微信阅读。";
  const date = dateParts(article.date);
  const accountLine = showAccount
    ? `<a class="article-account" href="#/account/${encodeURIComponent(article.accountId)}">
         <span class="account-dot" aria-hidden="true"></span>${escapeHtml(article.accountName)}
       </a>`
    : "";

  return `
    <article class="article-row">
      <div class="article-date">
        <strong>${escapeHtml(date.main)}</strong>
        <span>${escapeHtml(date.sub)}</span>
      </div>
      <div class="article-main">
        ${accountLine}
        <h3 class="article-title">
          ${articleLink(article, `${title}<span class="external-mark">${ICONS.external}</span>`)}
        </h3>
        <p class="article-summary">${summary}</p>
        <div class="article-bottom">
          <div class="article-tags">${tagsHTML((article.tags || []).slice(0, 4))}</div>
        </div>
      </div>
      ${articleLink(article, ICONS.external, "article-open", `在微信中阅读《${article.title}》`)}
    </article>`;
}

function emptyState(title, description, icon = "卷") {
  return `
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">${escapeHtml(icon)}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(description)}</p>
    </div>`;
}

function notFound() {
  return `
    <div class="empty-state" style="padding-top:90px">
      <div class="empty-icon" aria-hidden="true">空</div>
      <h3>页面不存在</h3>
      <p>公众号 id 可能有误，或该公众号尚未收录。</p>
      <p style="margin-top:16px"><a class="button primary" href="#/">回到首页</a></p>
    </div>`;
}

/* ---------------- 首页 ---------------- */

function renderHome() {
  const accounts = homeTag === "全部"
    ? library.accounts
    : library.accounts.filter((account) => account.tagList.includes(homeTag));
  const articleCount = accounts.reduce((sum, item) => sum + item.articleCount, 0);

  document.title = "复旦生活 · 公众号文章索引";

  app.innerHTML = `
    <section class="home-view">
      <div class="panel-bar">
        <h1 class="panel-title">公众号</h1>
        <span class="panel-count">${accounts.length} 个 · ${articleCount} 篇</span>
      </div>

      <div class="filter-bar" role="group" aria-label="按标签筛选公众号">
        <button class="chip ${homeTag === "全部" ? "active" : ""}" type="button" data-home-tag="全部">全部</button>
        ${library.topTags.slice(0, 9).map(({ tag, count }) => `
          <button class="chip ${homeTag === tag ? "active" : ""}" type="button" data-home-tag="${escapeHtml(tag)}">
            ${escapeHtml(tag)}<span class="chip-count">${count}</span>
          </button>`).join("")}
      </div>

      ${accounts.length
        ? `<div class="account-grid">${accounts.map((account, index) => accountCard(account, index)).join("")}</div>`
        : emptyState("没有匹配的公众号", "换一个标签试试。", "签")}
    </section>`;

  bindHomeEvents();
}

function accountCard(account, index) {
  const recent = account.recentArticles.slice(0, 2);
  return `
    <a class="account-card" href="#/account/${encodeURIComponent(account.id)}" style="--i:${index}" aria-label="进入 ${escapeHtml(account.name)} 的文章列表">
      <div class="account-top">
        ${avatarHTML(account)}
        <div class="account-info">
          <h3>${escapeHtml(account.name)}</h3>
        </div>
        <span class="card-badge ${account.rssSource === "manual" ? "manual" : ""}">${account.rssSource === "wechat2rss" ? "RSS" : account.rssSource === "manual" ? "手动" : "已收录"}</span>
      </div>
      <div class="account-meta">
        <strong>${account.articleCount}</strong><span>篇文章</span>
        <span class="dot" aria-hidden="true"></span>
        <span>${escapeHtml(relativeDate(account.latestDate))}更新</span>
      </div>
      <div class="account-recent">
        ${recent.length ? recent.map((article) => `
          <div class="recent-item">
            <span class="recent-dot" aria-hidden="true"></span>
            <span class="recent-title">${escapeHtml(article.title)}</span>
            <time>${escapeHtml(formatMonthDay(article.date))}</time>
          </div>`).join("") : '<p class="recent-item">暂无文章</p>'}
      </div>
      <div class="card-footer">
        <div class="card-tags">${tagsHTML(account.tagList.slice(0, 3))}</div>
        <span class="card-arrow" aria-hidden="true">${ICONS.arrow}</span>
      </div>
    </a>`;
}

function bindHomeEvents() {
  app.querySelectorAll("[data-home-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      homeTag = button.dataset.homeTag;
      renderHome();
    });
  });
}

/* ---------------- 公众号详情 ---------------- */

function renderAccount(accountId) {
  const account = library.accounts.find((item) => item.id === accountId);
  if (!account) {
    app.innerHTML = notFound();
    return;
  }

  const tagCounts = new Map();
  for (const article of account.articles) {
    for (const tag of article.tags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }
  const tags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
  const activeTag = accountTagState.get(account.id) || "全部";
  const articles = activeTag === "全部"
    ? account.articles
    : account.articles.filter((article) => (article.tags || []).includes(activeTag));
  const sourceLabel = account.rssSource === "wechat2rss"
    ? "wechat2rss 公开 RSS"
    : account.rssSource === "rsshub"
      ? "RSSHub"
      : account.rssSource === "manual"
        ? "手动录入"
        : "本地配置";

  document.title = `${account.name} · 复旦生活`;

  app.innerHTML = `
    <div class="detail-page">
      <nav class="breadcrumb" aria-label="面包屑">
        <a href="#/">首页</a>${ICONS.chevron}<span>${escapeHtml(account.name)}</span>
      </nav>

      <section class="account-hero" aria-labelledby="accountTitle">
        <div class="account-hero-main">
          ${avatarHTML(account, "large")}
          <div class="account-hero-copy">
            <h1 id="accountTitle">${escapeHtml(account.name)}</h1>
            <p class="account-hero-desc">${escapeHtml(account.description || "暂无简介。")}</p>
            <div class="account-hero-tags">${tagsHTML(account.tagList.slice(0, 6))}</div>
            ${account.feedUrl
              ? `<a class="feed-source" href="${escapeHtml(account.feedUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}${escapeHtml(sourceLabel)}</a>`
              : `<span class="feed-source">${escapeHtml(sourceLabel)}</span>`}
          </div>
        </div>
        <div class="account-hero-stats">
          <div class="account-hero-stat"><strong>${account.articleCount}</strong><span>篇文章</span></div>
          <div class="account-hero-stat"><strong>${account.latestDate ? formatMonthDay(account.latestDate).replace("月", "/").replace("日", "") : "—"}</strong><span>最近更新</span></div>
          <div class="account-hero-stat"><strong>${tags.length}</strong><span>个标签</span></div>
        </div>
      </section>

      <div class="article-toolbar">
        <div class="article-toolbar-title">
          <h2>文章列表</h2>
          <span>${articles.length} 篇</span>
        </div>
        <div class="article-filters" role="group" aria-label="按标签筛选文章">
          <button class="chip ${activeTag === "全部" ? "active" : ""}" type="button" data-account-tag="全部">全部</button>
          ${tags.slice(0, 8).map(([tag, count]) => `
            <button class="chip ${activeTag === tag ? "active" : ""}" type="button" data-account-tag="${escapeHtml(tag)}">
              ${escapeHtml(tag)}<span class="chip-count">${count}</span>
            </button>`).join("")}
        </div>
      </div>

      <div class="article-list">
        ${articles.length
          ? articles.map((article) => articleRow(article)).join("")
          : emptyState("暂无文章", "换一个标签试试。", "文")}
      </div>
    </div>`;

  app.querySelectorAll("[data-account-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      accountTagState.set(account.id, button.dataset.accountTag);
      renderAccount(account.id);
    });
  });
}

/* ---------------- 全站搜索页 ---------------- */

function renderSearchPage(params) {
  const query = (params.get("q") || "").trim();
  const scope = params.get("scope") || "all";
  const account = scope !== "all" ? library.accounts.find((item) => item.id === scope) : null;
  const effectiveScope = account ? account.id : "all";
  const scopeLabel = account ? account.name : "全站";
  const results = query ? library.search(query, { accountId: effectiveScope, limit: 500 }) : [];
  const latest = library.articles.slice(0, 12);

  document.title = query ? `搜索：${query} · 复旦生活` : "全站搜索 · 复旦生活";

  app.innerHTML = `
    <div class="search-page">
      <header class="search-page-head">
        <h1>${query ? `“<mark>${escapeHtml(query)}</mark>”` : "搜索"}</h1>
        <div class="search-page-meta">
          ${query
            ? `<span>${results.length} 篇</span><span>${escapeHtml(scopeLabel)}</span>`
            : "<span>输入关键词开始搜索</span>"}
        </div>
        <div class="search-scope-tabs" role="group" aria-label="切换搜索范围">
          <a class="chip ${effectiveScope === "all" ? "active" : ""}" href="#/search?${query ? `q=${encodeURIComponent(query)}&` : ""}scope=all">全站</a>
          ${library.accounts.map((item) => `
            <a class="chip ${effectiveScope === item.id ? "active" : ""}" href="#/search?${query ? `q=${encodeURIComponent(query)}&` : ""}scope=${encodeURIComponent(item.id)}">
              ${escapeHtml(item.name)}
            </a>`).join("")}
        </div>
      </header>

      <div class="search-page-list">
        ${query
          ? (results.length
            ? results.map(({ article }) => articleRow(article, query, { showAccount: true })).join("")
            : `
              <div class="empty-state">
                <div class="empty-icon" aria-hidden="true">寻</div>
                <h3>没有找到</h3>
                <p>换个关键词，或切换搜索范围。</p>
                <div style="display:flex;flex-wrap:wrap;gap:5px;justify-content:center;margin-top:14px">
                  ${library.topTags.slice(0, 7).map(({ tag }) => `<a class="chip" href="#/search?q=${encodeURIComponent(tag)}&scope=all">${escapeHtml(tag)}</a>`).join("")}
                </div>
              </div>`)
          : `
            <div class="empty-state" style="padding-top:34px">
              <div class="empty-icon" aria-hidden="true">搜</div>
              <h3>搜索公众号文章</h3>
              <p>支持标题、摘要、公众号和标签。</p>
              <div style="display:flex;flex-wrap:wrap;gap:5px;justify-content:center;margin-top:14px">
                ${library.topTags.slice(0, 8).map(({ tag }) => `<a class="chip" href="#/search?q=${encodeURIComponent(tag)}&scope=all">${escapeHtml(tag)}</a>`).join("")}
              </div>
            </div>
            <div class="panel-bar" style="margin-top:8px">
              <h2 class="panel-title">最近更新</h2>
              <span class="panel-count">${latest.length} 篇</span>
            </div>
            ${latest.map((article) => articleRow(article, "", { showAccount: true })).join("")}`}
      </div>
    </div>`;

  syncScopeTo(effectiveScope);
}

/* ---------------- 顶部即时搜索 ---------------- */

function currentScope() {
  return searchScope.value || "all";
}

function scopeLabel(scope = currentScope()) {
  if (scope === "all") return "全站";
  return library.accounts.find((account) => account.id === scope)?.name || "全站";
}

function populateScopeOptions() {
  const previous = searchScope.value;
  searchScope.innerHTML = [
    '<option value="all">全站</option>',
    ...library.accounts.map((account) => `<option value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`),
  ].join("");
  if ([...searchScope.options].some((option) => option.value === previous)) {
    searchScope.value = previous;
  }
}

function syncScopeTo(scope) {
  searchScope.value = scope;
  if (searchScope.value !== scope) searchScope.value = "all";
  assistant?.refreshScope();
}

function showSearchPanel() {
  const query = searchInput.value.trim();
  searchShell.classList.toggle("has-value", Boolean(query));
  searchClear.hidden = !query;
  searchInput.setAttribute("aria-expanded", String(Boolean(query)));

  if (!query) {
    hideSearchPanel();
    return;
  }

  const scope = currentScope();
  const results = library.search(query, { accountId: scope, limit: 500 });
  const top = results.slice(0, 6);
  const accountMatches = scope === "all" ? library.searchAccounts(query).slice(0, 2) : [];

  const accountRows = accountMatches.map((account) => `
    <a class="search-account-row" href="#/account/${encodeURIComponent(account.id)}">
      ${avatarHTML(account)}
      <span><strong>${highlight(account.name, query)}</strong><br><small>${account.articleCount} 篇文章 · 进入公众号</small></span>
    </a>`).join("");

  const hitRows = top.map(({ article }) => `
    <a class="search-hit" href="${escapeHtml(article.link)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">
      <span class="search-hit-icon" aria-hidden="true">${escapeHtml([...article.accountName][0] || "文")}</span>
      <span class="search-hit-main">
        <span class="search-hit-title">${highlight(article.title, query)}</span>
        <span class="search-hit-meta">${escapeHtml(article.accountName)} · ${escapeHtml(formatDate(article.date))}${article.tags?.length ? ` · ${escapeHtml(article.tags.slice(0, 2).join(" / "))}` : ""}</span>
      </span>
      <span class="search-hit-arrow" aria-hidden="true">${ICONS.external}</span>
    </a>`).join("");

  searchPanel.innerHTML = `
    <div class="search-panel-head">
      <span>在 <strong>${escapeHtml(scopeLabel(scope))}</strong> 中找到 <strong>${results.length}</strong> 篇</span>
      <span>即时搜索</span>
    </div>
    ${accountRows ? `<div class="search-panel-list">${accountRows}</div>` : ""}
    ${top.length
      ? `<div class="search-panel-list">${hitRows}</div>`
      : `<div class="search-empty"><strong>没有找到</strong><p>试试更短的关键词，或切换搜索范围。</p></div>`}
    ${results.length > top.length
      ? `<div class="search-panel-foot"><span>仅展示前 ${top.length} 篇</span><button type="button" data-search-all>查看全部 ${results.length} 条结果</button></div>`
      : `<div class="search-panel-foot"><span>点击标题跳转微信原文</span><button type="button" data-search-all>进入搜索页</button></div>`}`;

  searchPanel.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
}

function hideSearchPanel() {
  searchPanel.hidden = true;
  searchInput.setAttribute("aria-expanded", "false");
}

function goSearchPage() {
  const query = searchInput.value.trim();
  if (!query) return;
  const scope = currentScope();
  hideSearchPanel();
  location.hash = `#/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(scope)}`;
}

function setupSearch() {
  searchInput.addEventListener("input", () => {
    searchShell.classList.toggle("has-value", Boolean(searchInput.value.trim()));
    searchClear.hidden = !searchInput.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(showSearchPanel, 55);
  });

  searchInput.addEventListener("focus", () => {
    if (searchInput.value.trim()) showSearchPanel();
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      goSearchPage();
    } else if (event.key === "Escape") {
      hideSearchPanel();
      searchInput.blur();
    }
  });

  searchClear.addEventListener("click", () => {
    searchInput.value = "";
    searchShell.classList.remove("has-value");
    searchClear.hidden = true;
    hideSearchPanel();
    searchInput.focus();
  });

  searchSubmit.addEventListener("click", goSearchPage);

  searchScope.addEventListener("change", () => {
    assistant?.refreshScope();
    if (searchInput.value.trim()) showSearchPanel();
    const route = parseRoute();
    if (route.name === "search") {
      const query = new URLSearchParams(location.hash.split("?")[1] || "").get("q") || "";
      location.hash = `#/search?q=${encodeURIComponent(query)}&scope=${encodeURIComponent(currentScope())}`;
    }
  });

  searchPanel.addEventListener("click", (event) => {
    if (event.target.closest("[data-search-all]")) {
      goSearchPage();
      return;
    }
    if (event.target.closest("a")) hideSearchPanel();
  });

  document.addEventListener("click", (event) => {
    if (!searchShell.contains(event.target)) hideSearchPanel();
  });

  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable;
    if ((event.key === "/" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
}

/* ---------------- 路由 ---------------- */

function parseRoute() {
  const raw = (location.hash || "#/").replace(/^#/, "");
  const [pathPart, queryPart] = raw.split("?");
  const path = pathPart || "/";
  const params = new URLSearchParams(queryPart || "");
  if (path === "/" || path === "") return { name: "home", params };
  if (path.startsWith("/account/")) {
    return { name: "account", id: decodeURIComponent(path.slice("/account/".length)), params };
  }
  if (path === "/search") return { name: "search", params };
  return { name: "notfound", params };
}

function renderRoute(options = {}) {
  const route = parseRoute();
  hideSearchPanel();
  menuToggle.setAttribute("aria-expanded", "false");
  mobileNav.hidden = true;

  if (route.name === "home") {
    syncScopeTo("all");
    renderHome();
    document.querySelectorAll("[data-nav]").forEach((link) => link.classList.toggle("active", link.dataset.nav === "home"));
  } else if (route.name === "account") {
    syncScopeTo(route.id);
    renderAccount(route.id);
  } else if (route.name === "search") {
    renderSearchPage(route.params);
  } else {
    app.innerHTML = notFound();
  }

  if (!options.preserveScroll) window.scrollTo({ top: 0, behavior: "auto" });
}

/* ---------------- 启动 ---------------- */

function renderFatalError(error) {
  const isFile = location.protocol === "file:";
  app.innerHTML = `
    <div class="error-state">
      <div class="empty-icon" aria-hidden="true">!</div>
      <h3>文章数据没有加载成功</h3>
      <p>${escapeHtml(error.message || String(error))}</p>
      ${isFile ? `
        <p style="margin-top:16px">你正在直接双击打开 HTML。浏览器会阻止它读取本地 JSON，请改用本地服务启动：</p>
        <p><code>双击 一键启动.bat</code>，然后在浏览器打开 <code>http://127.0.0.1:5173</code></p>
      ` : `
        <p style="margin-top:16px">请确认 <code>data/articles.json</code> 存在，并且是通过本地服务器打开，而不是 <code>file://</code>。</p>
      `}
      <p style="margin-top:20px"><button class="button primary" type="button" onclick="location.reload()">重新加载</button></p>
    </div>`;
  footerUpdated.textContent = "数据未加载";
}

async function loadData() {
  const response = await fetch(`${window.SITE_CONFIG.dataPath}?v=${Date.now()}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`读取 ${window.SITE_CONFIG.dataPath} 失败（HTTP ${response.status}）`);
  return response.json();
}

async function boot() {
  try {
    const rawData = await loadData();
    library = createLibrary(rawData);
    populateScopeOptions();
    setupSearch();

    assistant = createAIAssistant(library, {
      getScope: currentScope,
      getScopeLabel: () => scopeLabel(),
    });

    const updated = library.meta.updatedAt ? new Date(library.meta.updatedAt) : null;
    footerUpdated.textContent = updated && !Number.isNaN(updated.getTime())
      ? `数据更新于 ${new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(updated)}`
      : "数据已加载";

    window.addEventListener("hashchange", () => renderRoute());
    renderRoute();

    window.addEventListener("scroll", () => {
      header.classList.toggle("scrolled", window.scrollY > 8);
    }, { passive: true });

    menuToggle.addEventListener("click", () => {
      const next = mobileNav.hidden;
      mobileNav.hidden = !next;
      menuToggle.setAttribute("aria-expanded", String(next));
    });
    mobileNav.addEventListener("click", () => {
      mobileNav.hidden = true;
      menuToggle.setAttribute("aria-expanded", "false");
    });
  } catch (error) {
    console.error(error);
    renderFatalError(error);
  }
}

boot();
