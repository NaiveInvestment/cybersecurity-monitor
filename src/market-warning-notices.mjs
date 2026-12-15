import { addDays, fetchKindWarnings, KIND_WARNINGS, marketDay } from "./market-warnings.mjs";

export const warningLevels = ["attention", "warning", "danger"];
export const noticeBranch = "market-warning-notices";
export const noticeFile = "notices.json";
export const noticeUrl = `https://raw.githubusercontent.com/NaiveInvestment/cybersecurity-monitor/${noticeBranch}/${noticeFile}`;

export function noticeWindow(date) {
  const until = addDays(date, 7);
  return { attention: addDays(date, -38), longFrom: addDays(until, -364), until };
}

export async function collectMarketWarningNotices(date, request = fetch) {
  const window = noticeWindow(date);
  const results = await Promise.allSettled(warningLevels.map(level =>
    fetchKindWarnings(level, level === "attention" ? window.attention : window.longFrom, window.until, request)));
  const official = {};
  const errors = {};
  for (const [index, level] of warningLevels.entries()) {
    const result = results[index];
    official[level] = result.status === "fulfilled" ? { rows: result.value } : null;
    if (!official[level]) errors[level] = result.reason.message;
  }
  return { official, errors };
}

function validBackup(backup, date, now) {
  const checkedAt = Date.parse(backup?.checkedAt);
  const age = now - checkedAt;
  if (!(age >= -60000 && age <= 4 * 3600000) || backup.date !== date ||
      marketDay(checkedAt) !== date || backup.source !== KIND_WARNINGS) return false;
  const window = noticeWindow(date);
  const day = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return Object.keys(window).every(key => backup.window?.[key] === window[key]) &&
    warningLevels.every(level => Array.isArray(backup.official?.[level]?.rows) &&
      backup.official[level].rows.every(row => row?.level === level && /^[\dA-Z]{5,6}$/.test(row.code) &&
        typeof row.name === "string" && row.name && day(row.effective) && day(row.announced) &&
        (row.released === null || day(row.released))));
}

export async function resolveMarketWarningNotices(date, now, request = fetch, checkedOutBackup = null) {
  const { official, errors } = await collectMarketWarningNotices(date, request);
  const missing = warningLevels.filter(level => errors[level]);
  const direct = { official, errors, officialCheckedAt: new Date(now).toISOString(), fallbackLevels: [] };
  const localBackup = validBackup(checkedOutBackup, date, now) ? checkedOutBackup : null;
  if (localBackup?.transitions) direct.transitionBackup = localBackup;
  if (localBackup?.regularCloses) direct.regularCloses = localBackup.regularCloses;
  if (!missing.length) return direct;

  const backup = localBackup ||
    await request(noticeUrl, { signal: AbortSignal.timeout(8000) })
      .then(res => res.ok ? res.json() : null).catch(() => null);
  if (!validBackup(backup, date, now)) return direct;
  for (const level of missing) {
    official[level] = backup.official[level];
    delete errors[level];
  }
  return { official, errors, officialCheckedAt: backup.checkedAt, fallbackLevels: missing,
    ...(backup.transitions ? { transitionBackup: backup } : {}),
    ...(backup.regularCloses ? { regularCloses: backup.regularCloses } : {}) };
}
