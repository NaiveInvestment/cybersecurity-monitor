import { esc, fmtKst, loadJson } from "../common.js";

export async function readRecentNews(meta) {
  try {
    const local = Boolean(meta.live?.url);
    const url = new URL("news-recent.json", local ? location.href : meta.securityAlerts);
    if (!local) url.searchParams.set("slot", Math.floor(Date.now() / 30000));
    const response = await fetch(url, { cache: local ? "no-cache" : "no-store", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const feed = await response.json();
      if (Array.isArray(feed.items)) return { feed, bundled: false };
    }
  } catch { /* Use the published edition while the feed is unavailable. */ }
  return { feed: await loadJson("data/news.json"), bundled: true };
}

export function renderTopNews(panel, articles) {
  const list = panel.querySelector("ol");
  const seen = new Set();
  const rows = [];
  for (const article of articles) {
    if (!article.title || !/^https?:\/\//i.test(article.url) || !Number.isFinite(Date.parse(article.publishedAt)) || seen.has(article.url)) continue;
    seen.add(article.url);
    const date = fmtKst(article.publishedAt);
    rows.push('<li><time datetime="' + esc(article.publishedAt) + '">' + date + '</time><a href="' + esc(article.url) +
      '" target="_blank" rel="noopener noreferrer">' + esc(article.title) + '</a><span class="headline-source">' + esc(article.source || "") + '</span></li>');
    if (rows.length === 3) break;
  }
  const html = rows.join("") || "<li>표시할 기사가 없습니다.</li>";
  if (list._markup !== html) {
    const focused = list.contains(document.activeElement) ? document.activeElement.href : null;
    list.innerHTML = list._markup = html;
    if (focused) Array.from(list.querySelectorAll("a")).find(a => a.href === focused)?.focus({preventScroll:true});
  }
}

const quantumSecurity = /양자\s*(?:보안|암호|내성|키|난수)|(?:탈|포스트)\s*양자|퀀텀\s*세이프|\b(?:PQC|QKD|QRNG|ML-KEM|ML-DSA)\b|post[- ]quantum|quantum.{0,16}(?:secur|crypt|key distribution|safe|resistan|threat)/i;

export function startStockHeadlines(meta, quantum) {
  const panel = document.getElementById("stock-headlines");
  if (quantum) panel.querySelector("h2").textContent = "최신 양자보안 뉴스";
  let loading = false, displayed = false, lastLiveDate = -Infinity;
  async function update() {
    if (loading || document.hidden) return;
    loading = true;
    try {
      const {feed, bundled} = await readRecentNews(meta);
      const articles = feed.items.filter(item => !quantum || quantumSecurity.test((item.t || "") + " " + (item.tKo || "")))
        .map(item => ({title:item.tKo || item.t, url:item.u, source:item.s, publishedAt:item.d}))
        .filter(a => Number.isFinite(Date.parse(a.publishedAt)))
        .sort((a,b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
      const newest = Date.parse(articles[0]?.publishedAt) || 0;
      if (!bundled || newest >= lastLiveDate) {
        renderTopNews(panel, articles);
        displayed = true;
        if (!bundled) lastLiveDate = newest;
      }
    } catch {
      if (!displayed) panel.querySelector("ol").textContent = "뉴스를 다시 확인하는 중입니다.";
    } finally { loading = false; }
  }
  void update();
  setInterval(update, 30000);
  document.addEventListener("visibilitychange", update);
}
