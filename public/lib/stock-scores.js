import { relayUrl } from "./relay.js";

// Browser preferences override the latest shared score until that preference is cleared.
const prefix = "csm.stock-score.";
const scores = new Map();
const initial = new Map();

export function readScore(id, fallback = initial.get(id)) {
  let value;
  try { value = localStorage.getItem(prefix + id); } catch { value = null; }
  if (value === null) return fallback;
  if (!value.trim()) return undefined;
  const score = Number(value);
  return Number.isFinite(score) ? score : fallback;
}

export const stockScore = id => scores.get(id);

export function bindScores(stocks, defaults, render, { editor, repo, relayConfig } = {}) {
  function setDefaults(next) {
    let changed = false;
    for (const { id } of stocks) {
      initial.set(id, Number.isFinite(next?.[id]) ? next[id] : undefined);
      const score = readScore(id);
      changed ||= score !== scores.get(id);
      scores.set(id, score);
    }
    return changed;
  }
  setDefaults(defaults);

  if (repo && !editor) {
    let relay;
    let receivedFromRelay = false;
    let lookupAt = -Infinity;
    let running = false;

    async function loadJson(url) {
      try {
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) });
        if (response.ok) return await response.json();
      } catch {
        // Keep the last scores available through intermittent connectivity.
      }
      return null;
    }

    function apply(next) {
      if (!next || Object.getPrototypeOf(next) !== Object.prototype || !Object.values(next).every(Number.isFinite)) {
        return false;
      }
      if (setDefaults(next)) render();
      return true;
    }

    async function refresh() {
      if (document.hidden || running) return;
      running = true;
      try {
        const now = Date.now();
        const version = Math.floor(now / 30000);
        if (relayConfig && now - lookupAt >= 60000) {
          lookupAt = now;
          const config = new URL(relayConfig);
          config.searchParams.set("t", Math.floor(now / 60000));
          relay = relayUrl((await loadJson(config))?.url) || relay;
        }
        if (relay && apply(await loadJson(new URL("/stock-scores.json", relay)))) {
          receivedFromRelay = true;
          return;
        }
        // A cached branch response can be older than a score already shown from the relay.
        if (!receivedFromRelay) {
          const url = "https://raw.githubusercontent.com/" + repo + "/stock-scores/stock-scores.json?v=" + version;
          apply(await loadJson(url));
        }
      } finally {
        running = false;
      }
    }
    void refresh();
    window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
  }

  const table = document.querySelector("#table-wrap");
  const dialog = document.querySelector("#score-dialog");
  const form = dialog.querySelector("form");
  const input = form.elements.score;
  const error = dialog.querySelector("[role=alert]");
  const submit = form.querySelector("[type=submit]");
  let editing;

  if (editor) {
    dialog.querySelector("label[for=stock-score-input]").textContent = "종목 점수";
    dialog.querySelector("#score-help").textContent =
      "저장하면 공개 종목의 점수도 자동으로 갱신됩니다. 점수를 지우려면 칸을 비우고 저장하세요.";
    dialog.addEventListener("cancel", event => {
      if (submit.disabled) event.preventDefault();
    });
  }

  table.addEventListener("click", event => {
    const button = event.target.closest("[data-edit-score]");
    if (!button) return;
    editing = button.dataset.editScore;
    dialog.querySelector("h2").textContent = button.getAttribute("aria-label");
    input.value = stockScore(editing) ?? "";
    error.textContent = "";
    dialog.showModal();
    input.focus();
    input.select();
  });
  dialog.querySelector("[data-cancel]").addEventListener("click", () => {
    if (!submit.disabled) dialog.close();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    const value = input.value === "" ? undefined : input.valueAsNumber;
    if (editor) {
      submit.disabled = true;
      error.textContent = "";
      try {
        const response = await fetch(editor, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: editing, score: value ?? null }),
        });
        if (!response.ok) throw new Error("Local score save failed");
        initial.set(editing, value);
        try { localStorage.removeItem(prefix + editing); } catch {}
      } catch {
        error.textContent = "점수를 저장할 수 없습니다. 로컬 모니터를 확인하고 다시 시도하세요.";
        return;
      } finally {
        submit.disabled = false;
      }
    } else {
      try {
        if (value === initial.get(editing)) localStorage.removeItem(prefix + editing);
        else localStorage.setItem(prefix + editing, value === undefined ? "" : String(value));
      } catch {
        error.textContent = "이 브라우저에서 저장할 수 없습니다. 브라우저의 사이트 저장 설정을 확인하세요.";
        return;
      }
    }
    scores.set(editing, value);
    render();
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    table.querySelector('[data-edit-score="' + CSS.escape(editing) + '"]')?.focus({ preventScroll: true });
  });
  window.addEventListener("storage", event => {
    if (event.key === null) {
      for (const id of scores.keys()) scores.set(id, readScore(id));
    } else {
      if (!event.key.startsWith(prefix)) return;
      const id = event.key.slice(prefix.length);
      if (!scores.has(id)) return;
      scores.set(id, readScore(id));
    }
    render();
  });
}
