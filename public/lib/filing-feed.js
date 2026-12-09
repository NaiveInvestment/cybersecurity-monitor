const local = ["127.0.0.1", "localhost"].includes(globalThis.location?.hostname);
const listeners = new Set();
const editions = new Map();
let started = false;
let loading = false;

async function refresh() {
  if (document.hidden || loading) return;
  loading = true;
  try {
    await Promise.all(["kr", "gl"].map(async region => {
      const branch = "company-filings-" + region;
      const file = branch + ".json";
      const url = new URL(local ? file : "https://raw.githubusercontent.com/NaiveInvestment/cybersecurity-monitor/" + branch + "/" + file, location.href);
      if (!local) url.searchParams.set("slot", String(Math.floor(Date.now() / 30000)));
      try {
        const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.alerts)) editions.set(region, data.alerts);
        }
      } catch { /* Keep the previous edition while this source reconnects. */ }
    }));
    const fresh = [...editions.values()].flat().filter(item => item?.kind === "filing" && item.important === true &&
      /^https:\/\//.test(item.url) && Date.now() - Date.parse(item.detectedAt) <= 45 * 60000)
      .sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
    for (const callback of listeners) callback(fresh);
  } finally { loading = false; }
}

export function watchFilings(callback) {
  listeners.add(callback);
  if (started) return;
  started = true;
  refresh();
  setInterval(refresh, local ? 10000 : 30000);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
}
