import assert from "node:assert/strict";
import test from "node:test";
import { marketTransitionNotices } from "../src/warning-transitions.mjs";
import { resolveMarketWarningNotices, noticeWindow } from "../src/market-warning-notices.mjs";
import { KIND_WARNINGS } from "../src/market-warnings.mjs";

const date = "2026-12-15", now = Date.parse(date + "T06:30:00Z");
const stock = (code, name) => ({ id: code, code, name });
const companies = [stock("042510", "라온시큐어"), stock("488280", "에스투더블유")];
const item = (i, level, reason) => ({
  ...companies[i], code: companies[i].code.slice(0, 5), level, reason,
  announced: "2026-12-14", effective: date, released: null,
});
const official = { attention: { rows: [item(1, "attention", "투자경고 지정예고")] },
  warning: { rows: [item(0, "warning", null)] }, danger: { rows: [] } };
const transitions = {
  "042510": { haltChecked: true, halted: false, haltPreview: { date, baseDate: "2026-12-11",
    possibleHaltDate: "2026-12-16", source: "https://kind.krx.co.kr/external/2026/12/14/001141/20261214002956/70835.htm" } },
  "488280": { warningPreview: { effective: date, until: "2026-12-29", rules: [{ days: 15, percent: 100, multiple: 3 }],
    source: "https://kind.krx.co.kr/external/2026/12/14/001143/20261214002958/70805.htm" } },
};
const backup = { date, checkedAt: new Date(now - 20000).toISOString(), source: KIND_WARNINGS,
  window: noticeWindow(date), official, transitions };
const unavailable = async () => new Response(null, { status: 403 });
const read = (data, request = unavailable) => marketTransitionNotices(official, companies, date, request, data);

test("disclosure outage restores the corresponding halt and warning notices from the validated edition", async () => {
  const resolved = await resolveMarketWarningNotices(date, now, unavailable, backup);
  assert.deepEqual(await read(resolved.transitionBackup), transitions);
  assert.deepEqual(await read(null), {});
  const expired = await resolveMarketWarningNotices(date, now + 5 * 3600000, unavailable, backup);
  assert.equal(expired.transitionBackup, undefined);
  assert.deepEqual(await read({ ...backup, date: "2026-12-14" }), {});
});

test("mismatched or invalid notices cannot contribute a price condition", async () => {
  const wrong = structuredClone(backup);
  wrong.official.warning.rows[0].effective = "2026-12-14";
  wrong.transitions["488280"].warningPreview.source = "https://example.org/";
  assert.deepEqual(await read(wrong), {});
  const invalid = structuredClone(backup);
  invalid.transitions["042510"].haltPreview.baseDate = date;
  invalid.transitions["488280"].warningPreview.rules = [null];
  assert.deepEqual(await read(invalid), {});
});

test("a successfully checked current halt wins over an earlier preview", async () => {
  const request = async () => new Response(`<tbody><a onclick="openDisclsViewer('20261215000123',1)">매매거래정지</a></tbody>`);
  const data = await read(backup, request);
  assert.equal(data["042510"].halted, true);
  assert.equal(data["042510"].haltPreview, undefined);
  assert.equal(data["488280"].warningPreview, undefined);
});
