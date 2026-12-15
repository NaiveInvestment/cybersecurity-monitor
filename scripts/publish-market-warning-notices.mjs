import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushOrphan } from "../src/git-orphan.mjs";
import { marketTransitionNotices } from "../src/warning-transitions.mjs";
import { addReleaseReviews } from "../src/kind-release-notices.mjs";
import { fetchKrxDailyCloses } from "../src/krx-daily-closes.mjs";
import { KIND_WARNINGS, marketDay } from "../src/market-warnings.mjs";
import { collectMarketWarningNotices, noticeBranch, noticeFile, noticeWindow } from "../src/market-warning-notices.mjs";
import { mapLimit } from "../src/naver.mjs";
import { loadTrackedUniverse, ROOT } from "../src/universe.mjs";

const now = Date.now();
const date = marketDay(now);
const { official, errors } = await collectMarketWarningNotices(date);
if (Object.keys(errors).length) throw new Error(`Incomplete KIND response: ${JSON.stringify(errors)}`);
const stocks = loadTrackedUniverse().stocks.filter(stock => stock.kind === "KR");
const [transitions, reviews, prices] = await Promise.all([
  marketTransitionNotices(official, stocks, date),
  addReleaseReviews(official, stocks, date),
  mapLimit(stocks, 6, stock => fetchKrxDailyCloses(stock.code)),
]);
const regularCloses = Object.fromEntries(stocks.flatMap((stock, index) => {
  const rows = prices[index].value;
  return rows?.length ? [[stock.id, rows.filter(row => row.date < date || marketDay(now) === row.date &&
    new Date(now + 9 * 3600000).toISOString().slice(11, 16) >= "15:40").slice(0, 36)]] : [];
}));
if (marketDay(Date.now()) !== date) throw new Error("KIND lookup crossed the KST date boundary");

const payload = JSON.stringify({
  date, checkedAt: new Date(now).toISOString(), source: KIND_WARNINGS,
  window: noticeWindow(date), official, regularCloses, transitions,
});
if (process.argv.includes("--dry-run")) {
  process.stdout.write(payload);
} else {
  publish();
}

function publish() {
  process.chdir(ROOT);
  const gitDir = execFileSync("git", ["rev-parse", "--git-dir"], { encoding: "utf8", windowsHide: true }).trim();
  if (gitDir !== ".git") throw new Error("Publish KIND notices from the primary checkout");
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: "NaiveInvestment", GIT_COMMITTER_NAME: "NaiveInvestment",
    GIT_AUTHOR_EMAIL: "NaiveInvestment@users.noreply.github.com",
    GIT_COMMITTER_EMAIL: "NaiveInvestment@users.noreply.github.com",
    GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never",
  });
  const staging = mkdtempSync(join(tmpdir(), "market-warning-notices-"));
  const path = join(staging, noticeFile);
  try {
    writeFileSync(path, payload);
    const commit = pushOrphan(noticeBranch, [{ path, name: noticeFile }], "Refresh public KRX market-warning notices");
    console.log(`Published three KIND lists: ${date}, ${commit.slice(0, 8)}, ${reviews} release reviews`);
  } finally {
    rmSync(path, { force: true });
    rmdirSync(staging);
  }
}
