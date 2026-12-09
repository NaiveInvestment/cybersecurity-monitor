// 정적 사이트 조립: public/ → _site/, 큐레이션 카드 복사, 자산 URL에 내용 해시, 검색 차단, meta.json.
// 사용: node scripts/build-site.mjs [--out _site] [--live owner/repo]
// --live를 주거나 GITHUB_REPOSITORY가 있으면 브라우저가 live 브랜치를 폴링한다. 없으면 스냅샷만 보여 준다.
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, renameSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve, sep } from "node:path";
import { ROOT } from "../src/universe.mjs";
import { groupStories, topIssues } from "../public/lib/issues.js";
import { publishSearchableNews } from "../src/news-archive.mjs";
import { importNewsLibrary } from "../src/import-news-library.mjs";
import { refreshKosdaqMarket } from "../src/kosdaq-market.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const outDir = option("--out", join(ROOT, "_site"));
const liveRepo = option("--live", process.env.GITHUB_REPOSITORY || null);
const defaultTheme = option("--default-theme", "dark");
const localMode = !liveRepo && resolve(outDir) === join(ROOT, "_live");

const publicDir = join(ROOT, "public");
const localDir = join(ROOT, "local");
mkdirSync(join(outDir, "data"), { recursive: true });
cpSync(publicDir, outDir, { recursive: true });
execFileSync(process.platform === "win32" ? "python" : "python3", [join(ROOT, "scripts", "build-breach-coverage.py"), "--out", join(outDir, "data", "breach-coverage.json")], { stdio: "inherit" });
if (localMode && existsSync(localDir)) {
  cpSync(localDir, outDir, { recursive: true });
  const reportPaths = join(ROOT, "state", "position-library-paths.json");
  if (existsSync(reportPaths)) {
    const manifest = JSON.parse(readFileSync(reportPaths, "utf8"));
    const archive = resolve(manifest.archive);
    const reportDir = join(outDir, "reports");
    mkdirSync(reportDir, { recursive: true });
    for (const [hash, relative] of Object.entries(manifest.files)) {
      const source = resolve(archive, relative);
      if (!/^[0-9a-f]{64}$/.test(hash) || !source.startsWith(archive + sep) || !source.toLowerCase().endsWith(".pdf")) {
        throw new Error("Invalid local PDF catalog entry");
      }
      const target = join(reportDir, hash + ".pdf");
      if (!existsSync(target)) cpSync(source, target);
    }
  }
}
if (existsSync(join(ROOT, "data", "financials.json"))) cpSync(join(ROOT,"data","financials.json"),join(outDir,"data","financials.json"));

const quantumFinancials = JSON.parse(readFileSync(join(ROOT, "data", "quantum-financials.json"), "utf8"));
const financialPath = join(outDir, "data", "financials.json");
if (existsSync(financialPath)) {
  const annual = JSON.parse(readFileSync(financialPath, "utf8"));
  const latest = new Map(annual.stocks.map(stock => [stock.id, stock]));
  if (annual.workbookBaseDate >= quantumFinancials.workbookBaseDate) {
    if (quantumFinancials.stocks.every(stock => latest.has(stock.id))) quantumFinancials.workbookBaseDate = annual.workbookBaseDate;
    quantumFinancials.stocks = quantumFinancials.stocks.map(stock => latest.get(stock.id) || stock);
  }
}
writeFileSync(join(outDir, "data", "quantum-financials.json"), JSON.stringify(quantumFinancials));

// 큐레이션 카드: 스키마를 확인하고 날짜 내림차순으로 싣는다.
const cards = JSON.parse(readFileSync(join(ROOT, "data", "curated", "cards.json"), "utf8"));
const CATEGORIES = ["incident", "policy", "spending"];
for (const card of cards.cards) {
  const problems = [];
  if (!/^[a-z0-9-]+$/.test(card.id || "")) problems.push("id");
  if (!CATEGORIES.includes(card.category)) problems.push("category");
  if (!["KR", "GL"].includes(card.region)) problems.push("region");
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(card.date || "")) problems.push("date");
  if (!card.title || !card.claim || !card.status) problems.push("title/claim/status");
  if (!Array.isArray(card.facts) || !card.facts.length) problems.push("facts");
  if (!Array.isArray(card.sources) || !card.sources.length || card.sources.some((source) => !/^https?:\/\//.test(source.url))) problems.push("sources");
  if (problems.length) throw new Error(`cards.json: ${card.id || "(id 없음)"} 항목 오류: ${problems.join(", ")}`);
}
const ids = cards.cards.map((card) => card.id);
if (new Set(ids).size !== ids.length) throw new Error("cards.json: 중복 id");
cards.cards.sort((a, b) => b.date.localeCompare(a.date));
// 화면에 쓰는 필드만 싣는다. 검증 메모(note)는 저장소에만 둔다.
const published = cards.cards.map(({ note, verifiedOn, ...card }) => card);
writeFileSync(join(outDir, "data", "cards.json"), JSON.stringify({ updated: cards.updated, cards: published }));

for (const required of ["snapshot.json", "news.json", "incidents.json", "incident-events.json"]) {
  if (!existsSync(join(outDir, "data", required))) throw new Error(`data/${required}가 없다. build-data와 fetch-news를 먼저 실행할 것.`);
}

execFileSync(process.execPath,[join(ROOT,"scripts","build-incident-series.mjs"),join(outDir,"data")],{stdio:"inherit"});

// 첫 화면에 필요한 기사 묶음의 요약만 내려보낸다. 최신 기사가 72시간을 넘긴 묶음은 브라우저에서도 걸러 낸다.
const newsPath = join(outDir, "data", "news.json");
const news = await importNewsLibrary(JSON.parse(readFileSync(newsPath, "utf8")),
  option("--news-archive", join(ROOT,"state","news-archive")), liveRepo);
const headlines = news.items;
publishSearchableNews(option("--news-archive", join(ROOT, "state", "news-archive")), join(outDir, "data"), news);
const stories = groupStories(headlines);
const bannerIssues = topIssues(stories, { limit: stories.length })
  .filter((story) => story.sources >= 3)
  .map(({ id, lead, last, count, sources }) => ({
    id, title: lead.t, lang: lead.lang, tKo: lead.tKo, last, count, sources,
  }));
writeFileSync(join(outDir, "data", "issue-banner.json"), JSON.stringify(bannerIssues));
const kosdaqMarket = join(outDir, "data", "kosdaq-market.json");
if (liveRepo || existsSync(join(outDir, "data", "domestic-market.json"))) {
  await refreshKosdaqMarket(kosdaqMarket).catch(error => console.warn(`[kosdaq-market] ${error.message}`));
}
const sectorCaps = join(outDir, "data", "kosdaq-sector-caps.json");
const sectorAdditions = join(ROOT, "data", "kosdaq-sector-additions.json");
const { revision: sectorRevision } = JSON.parse(readFileSync(sectorAdditions, "utf8"));
cpSync(sectorAdditions, join(outDir, "data", "kosdaq-sector-additions.json"));
if (localMode) {
  const previous = existsSync(sectorCaps) ? JSON.parse(readFileSync(sectorCaps, "utf8")) : null;
  const url = "https://raw.githubusercontent.com/NaiveInvestment/cybersecurity-monitor/data/kosdaq-sector-caps.json";
  const remote = await fetch(url, { signal: AbortSignal.timeout(6000) }).then(response =>
    response.ok ? response.json() : null).catch(() => null);
  const matches = data => data?.revision === sectorRevision;
  let next = null;
  if (matches(remote) && remote.market === "KOSDAQ" && remote.unit === "원" && Array.isArray(remote.bars) &&
      remote.asOf && (!matches(previous) || !previous.asOf || (remote.asOf >= previous.asOf && (remote.bars.some(row => row.constituentsWon) || !previous.bars?.some(row => row.constituentsWon))))) {
    next = remote;
  } else if (!matches(previous)) {
    next = { market: "KOSDAQ", unit: "원", revision: sectorRevision, bars: [] };
  }
  if (next) {
    const staged = sectorCaps + "." + process.pid + ".tmp";
    writeFileSync(staged, JSON.stringify(next));
    renameSync(staged, sectorCaps);
  }
}
writeFileSync(join(outDir, "data", "meta.json"), JSON.stringify({
  kosdaqSectorCaps: liveRepo || existsSync(sectorCaps) ? "data/kosdaq-sector-caps.json" : undefined,
  kosdaqMarket: existsSync(kosdaqMarket) ? "data/kosdaq-market.json" : undefined,
  builtAt: new Date().toISOString(),
  stockScores: "data/stock-scores.json",
  securityAlerts: liveRepo ? `https://raw.githubusercontent.com/${liveRepo}/security-alerts/security-alerts.json` : undefined,
  domesticMarket: existsSync(join(outDir, "data", "domestic-market.json"))
    ? "data/domestic-market.json" : liveRepo
      ? `https://raw.githubusercontent.com/${liveRepo}/market-activity/domestic-market.json` : undefined,
  live: liveRepo ? { repo: liveRepo, branch: "live", file: "live.json", sector: true, relayConfig: `https://raw.githubusercontent.com/${liveRepo}/relay/relay.json` } : null,
}));
writeFileSync(join(outDir, "robots.txt"), "User-agent: *\nDisallow: /\n");
writeFileSync(join(outDir, ".nojekyll"), "");

// 자산 URL에 내용 해시를 붙여 배포 직후에도 옛 캐시가 남지 않게 한다. lib/은 app.js가 가져오므로 묶어서 한 해시를 쓴다.
const hashOf = (paths) => {
  const hash = createHash("sha256");
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest("hex").slice(0, 10);
};
const scripts = [...readdirSync(outDir).filter((name) => name.endsWith(".js")).map((name) => join(outDir, name)),
  ...readdirSync(join(outDir, "lib")).map((name) => join(outDir, "lib", name))].sort();
const versions = { css: hashOf(readdirSync(outDir).filter((name) => name.endsWith(".css"))
  .sort().map((name) => join(outDir, name))), js: hashOf(scripts) };
// 모든 스크립트(lib 폴더 포함)의 import 경로에도 같은 해시를 붙여 새 파일과 옛 캐시가 섞이지 않게 한다.
for (const path of scripts) {
  const source = readFileSync(path, "utf8");
  const rewritten = source.replace(/(from "\.\.?\/[\w./-]+\.js)(")/g, `$1?v=${versions.js}$2`);
  if (rewritten !== source) writeFileSync(path, rewritten);
}
// Both stock pages use the same table, dialogs, responsive columns and quote client.
const stockPage = readFileSync(join(outDir, "index.html"), "utf8");
const quantumPage = stockPage
  .replace("<title>사이버보안 모니터, 종목</title>", "<title>양자보안 종목 | 사이버보안 모니터</title>")
  .replace('<body class="app">', '<body class="app" data-universe="quantum">')
  .replace('href="index.html" aria-current="page"', 'href="index.html"')
  .replace(/  <section class="stock-overview"[\s\S]*?(?=  <section class="table-section")/, "")
  .replace(/      <div [^>]+id="view-switch">[\s\S]*?<\/div>/, '      <h2 class="quantum-heading">양자보안 종목</h2>')
  .replace(/<script type="module" src="sectors\.js"><\/script>\n/, "");
writeFileSync(join(outDir, "quantum.html"), quantumPage);
for (const name of readdirSync(outDir).filter((file) => file.endsWith(".html"))) {
  const path = join(outDir, name);
  let source = readFileSync(path, "utf8");
  const current = name === "quantum.html" ? ' aria-current="page"' : "";
  source = source.replace(/(<a href="index\.html"(?: aria-current="page")?>종목<\/a>)/,
      `$1\n    <a href="quantum.html"${current}>양자보안</a>`);
  if (!source.includes('src="security-alerts.js"') && source.includes("<nav")) {
    source = source.replace("</head>", '<link rel="stylesheet" href="security-alerts.css">\n</head>')
      .replace("</body>", '<script type="module" data-filings-only src="security-alerts.js"></script>\n</body>');
  }
  const hasLocalReports = localMode && name === "positions.html" && existsSync(join(localDir, "data", "position-library.json"));
  const html = (hasLocalReports ? source.replace('<body class="positions-page">', '<body class="positions-page" data-report-library>') : source)
    .replace(/(href="[\w-]+\.css)(")/g, `$1?v=${versions.css}$2`)
    .replace(/(src="[\w-]+\.js)(")/g, `$1?v=${versions.js}$2`)
    .replace('data-default-theme="dark"', `data-default-theme="${defaultTheme === "light" ? "light" : "dark"}"`);
  writeFileSync(path, html);
}
console.log(`site: ${outDir}, 카드 ${cards.cards.length}장, live ${liveRepo || "꺼짐"}`);
