// 해외 연결 탭을 실제 브라우저(Edge 또는 Chrome 헤드리스)로 열어 주요 조작을 검사한다.
// 사용: node scripts/links-check.mjs <사이트 폴더> [--shots <폴더>]
// 레이어 카드와 순위 띠, 추가한 해외 종목, 기간 전환, 종목 검색, 순위 클릭 이동, 실시간 시세 반영, 가로 넘침을 본다.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { join, normalize, extname } from "node:path";
import { tmpdir } from "node:os";

const args = process.argv.slice(2);
const root = normalize(args[0] || "_site");
const shotsDir = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium-browser",
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const links = JSON.parse(await readFile(join(root, "data", "links.json"), "utf8"));
const snapshot = JSON.parse(await readFile(join(root, "data", "snapshot.json"), "utf8"));
const positions = JSON.parse(await readFile(join(root, "data", "positions.json"), "utf8"));

const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const file = normalize(join(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname));
  try {
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const browserPath = BROWSERS.find((path) => existsSync(path));
if (!browserPath) { console.error("브라우저를 찾지 못함"); process.exit(1); }
const profile = mkdtempSync(join(tmpdir(), "csm-links-"));
const debugPort = 9800 + Math.floor(Math.random() * 150);
const browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });

async function connect() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = targets.find((target) => target.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* 아직 기동 중 */ }
    await sleep(200);
  }
  throw new Error("브라우저 디버깅 포트 연결 실패");
}

const socket = new WebSocket(await connect());
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let sequence = 0;
const pending = new Map();
const consoleErrors = [];
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  } else if (message.method === "Runtime.exceptionThrown") {
    consoleErrors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text);
  } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    consoleErrors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(" "));
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  sequence += 1;
  pending.set(sequence, { resolve, reject });
  socket.send(JSON.stringify({ id: sequence, method, params }));
});
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
};
async function open(path, { width = 1440, height = 1000 } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await send("Page.navigate", { url: `${base}/${path}` });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await sleep(150);
    const ready = await evaluate(`document.readyState === "complete" && document.querySelector("#links-groups .links-group") !== null`).catch(() => false);
    if (ready) return;
  }
  throw new Error(`${path}: 화면이 준비되지 않음`);
}
async function shot(name) {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(data, "base64"));
}
const typeSearch = (text) => evaluate(`(() => { const input = document.querySelector("#links-search"); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const visibleGroups = () => evaluate(`[...document.querySelectorAll("#links-groups .links-group")].map((card) => card.id.replace("links-", ""))`);
const overflow = () => evaluate("document.documentElement.scrollWidth > innerWidth + 1");

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };
const groupsWithOverseas = links.groups.filter((group) => Object.values(links.overseas).some((ids) => ids.includes(group.id))).length;
const groupsOf = (id) => {
  const role = positions.stocks.find((stock) => stock.id === id);
  const theme = Object.entries(links.domesticTheme).filter(([, items]) => items.some((item) => item.id === id)).map(([group]) => group);
  const overseas = links.overseas[id] || [];
  return new Set([...(role ? [role.role, ...(role.other || [])] : []), ...theme, ...overseas]);
};

await send("Runtime.enable");
await send("Page.enable");
try {
  await open("links.html");
  check((await visibleGroups()).length === links.groups.length, "레이어 카드 수 불일치");
  check(await evaluate("document.querySelectorAll('#links-rank-list button').length") === groupsWithOverseas, "순위 띠 항목 수 불일치");
  const tickers = await evaluate(`[...document.querySelectorAll(".links-code")].map((node) => node.textContent)`);
  for (const id of ["LAES", "BTQ", "ARQQ", "3788"]) check(tickers.includes(snapshot.stocks.find(s => s.id === id).market + ": " + id), `추가 해외 종목 없음: ${id}`);
  const quantum = await evaluate(`(() => { const card = document.querySelector("#links-quantum"); return card && [...card.querySelectorAll("section")].map((section) => section.querySelectorAll("tbody tr").length); })()`);
  const quantumDomestic = links.domesticTheme.quantum.filter((item) => snapshot.stocks.some((stock) => stock.id === item.id)).length;
  check(quantum?.[0] === 3 && quantum?.[1] === quantumDomestic, `양자보안 카드 행 수 ${JSON.stringify(quantum)}`);
  const themeRelated = links.domesticTheme.quantum.filter((item) => item.tier === "related" && snapshot.stocks.some((stock) => stock.id === item.id)).length;
  check(await evaluate(`(() => { const block = document.querySelector('#links-quantum details.links-related'); return block ? block.open && block.querySelectorAll("tbody tr").length : 0; })()`) === themeRelated,
    "양자보안 관련 종목이 처음부터 펼쳐져 있지 않음");
  const rankValues = await evaluate(`[...document.querySelectorAll("#links-rank-list .links-rank-ret")].map((node) => node.textContent)`);
  const numeric = rankValues.map((text) => Number(text.replace(/[+%,]/g, ""))).filter(Number.isFinite);
  check(numeric.every((value, index) => index === 0 || value <= numeric[index - 1]), `순위 띠가 높은 순이 아님: ${rankValues.join(" ")}`);
  check(!(await overflow()), "1440 가로 넘침");
  await shot("links-desktop");

  await evaluate(`document.querySelector('#links-period [data-period="1W"]').click()`);
  await sleep(200);
  check(await evaluate(`document.querySelector('#links-period [data-period="1W"]').getAttribute("aria-pressed")`) === "true", "1주 버튼 선택 표시 없음");
  check(await evaluate(`location.search.includes("p=1W") && document.querySelector(".links-cols h3 span").textContent.includes("1주")`), "1주 전환이 화면이나 주소에 반영되지 않음");
  await evaluate(`document.querySelector('#links-period [data-period="1D"]').click()`);

  await typeSearch("아이씨티케이");
  await sleep(200);
  const expected = [...groupsOf("456010")].sort();
  check(JSON.stringify((await visibleGroups()).sort()) === JSON.stringify(expected), `아이씨티케이 검색 레이어 ${JSON.stringify(await visibleGroups())}, 기대 ${JSON.stringify(expected)}`);
  check(await evaluate(`document.querySelectorAll("tr.is-match").length`) === expected.length, "검색한 종목 강조 수 불일치");
  check(await evaluate(`!document.querySelector("#links-filter").hidden`), "검색 안내 줄 없음");
  await typeSearch("sealsq");
  await sleep(200);
  check(JSON.stringify((await visibleGroups()).sort()) === JSON.stringify([...groupsOf("LAES")].sort()), "SEALSQ 검색 레이어 불일치");
  await shot("links-search");
  await evaluate(`document.querySelector("#links-filter [data-clear]").click()`);
  await sleep(200);
  check((await visibleGroups()).length === links.groups.length, "전체 보기로 돌아오지 않음");
  // 검색이 펼친 관련 종목은 검색을 지우면 원래 상태(접힘)로 돌아가야 한다.
  const relatedOnly = positions.stocks.find((stock) => (stock.other || []).includes("soc") && stock.role !== "soc");
  if (relatedOnly) {
    await typeSearch(relatedOnly.name);
    await sleep(300);
    check(await evaluate(`document.querySelector('#links-soc details.links-related')?.open === true`), "검색한 관련 종목의 칸이 펼쳐지지 않음");
    await typeSearch("");
    await sleep(300);
    check(await evaluate(`document.querySelector('#links-soc details.links-related')?.open === false`), "검색을 지운 뒤에도 관련 종목 칸이 펼쳐져 있음");
  }

  await evaluate("scrollTo(0, 0)");
  // 페이지 끝 카드는 더 올라올 수 없으므로 중간 순위를 눌러 그 카드가 화면 안으로 오는지 본다.
  const middleRank = await evaluate(`(() => { const buttons = document.querySelectorAll("#links-rank-list button"); const button = buttons[Math.floor(buttons.length / 2)]; button.click(); return button.dataset.jump; })()`);
  await sleep(1200);
  check(await evaluate(`(() => { const top = document.querySelector("#links-${middleRank}").getBoundingClientRect().top; return scrollY > 0 && top >= -2 && top < innerHeight - 120; })()`), "순위 클릭 후 해당 레이어로 이동하지 않음");

  await open("links.html", { width: 390, height: 844 });
  check(!(await overflow()), "390 가로 넘침");
  check(await evaluate(`(() => { const [a, b] = document.querySelectorAll("#links-rank-list li"); return a && b && b.offsetTop > a.offsetTop; })()`), "모바일 순위 띠가 한 열이 아님");
  await shot("links-mobile");

  // 실시간 시세: meta.live가 가리키는 주소의 시세가 화면에 반영되는지 본다.
  const target = snapshot.stocks.find((stock) => stock.id === "LAES");
  const row = [target.q.p, 55.5, target.q.cap, target.q.capKrw, target.q.tv, new Date().toISOString(), "OPEN"];
  const init = `(() => { const original = window.fetch.bind(window); window.fetch = async (input, options) => { const url = String(input);
    const json = (value) => Promise.resolve(new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (url.endsWith("data/meta.json")) return json({ live: { url: "live-test.json", interval: 500 } });
    if (url.includes("live-test.json")) return json({ asOf: new Date().toISOString(), q: { LAES: ${JSON.stringify(row)} } });
    return original(input, options); }; })();`;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: init });
  await open("links.html");
  await sleep(1500);
  check(await evaluate(`[...document.querySelectorAll("#links-quantum tr")].some((tr) => tr.querySelector(".links-code")?.textContent === "NASDAQ: LAES" && tr.querySelector(".links-ret").textContent === "+55.5%")`), "실시간 시세가 반영되지 않음");
  check(consoleErrors.length === 0, `콘솔 오류: ${consoleErrors.join(" | ")}`);
} catch (error) {
  failures.push(`실행 오류: ${error.message}`);
} finally {
  socket.close();
  browser.kill();
  server.close();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* 프로필 정리는 실패해도 무방 */ }
}

if (failures.length) {
  console.error(`links-check 실패 ${failures.length}건:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("links-check ok");
