const eastern = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/New_York", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function easternClock(time) {
  const parts = Object.fromEntries(eastern.formatToParts(time).map(part => [part.type, part.value]));
  return { day: parts.year + parts.month + parts.day, weekday: !["Sat", "Sun"].includes(parts.weekday),
    minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

// PREOPEN timestamps describe a provider status update, not a regular-session trade.
export function acceptUsQuote(previous, incoming) {
  const at = Date.parse(incoming.at);
  if (!Number.isFinite(at)) return false;
  const priorAt = Date.parse(previous?.at);
  if (!Number.isFinite(priorAt)) return true;
  if (incoming.st === "PREOPEN" && previous.st !== "PREOPEN") return false;
  if (at >= priorAt) return true;
  // A current premarket fill confirms that the older official close is its price basis.
  return previous.st === "PREOPEN" && incoming.st === "CLOSE" &&
    incoming.ext?.session === "pre" && Date.parse(incoming.ext.at) >= priorAt;
}

// Keep the latest actual fill across session and feed changes, with the regular close as its reference.
export function latestUsExtended(regular, candidates, now = Date.now()) {
  if (!regular || !(regular.p > 0)) return null;
  const regularAt = Date.parse(regular.at);
  if (!Number.isFinite(regularAt)) return null;
  let latest = regularAt;
  let selected = null;
  for (const quote of candidates) {
    if (!quote || !["pre", "post"].includes(quote.session) || !Number.isFinite(quote.p) || quote.p <= 0) continue;
    const traded = Date.parse(quote.at);
    if (!Number.isFinite(traded) || traded <= regularAt || traded < latest || traded > now + 5000) continue;
    selected = { p: quote.p, at: quote.at, session: quote.session, open: quote.open === true };
    latest = traded;
  }
  return selected;
}

export function isUsExtendedOpen(quote, now = Date.now()) {
  if (!quote?.open) return false;
  const clock = easternClock(now);
  if (!clock.weekday || clock.day !== easternClock(Date.parse(quote.at)).day) return false;
  // On an early close the provider can start the after-hours session at 13:00 ET.
  return quote.session === "pre" ? clock.minute >= 240 && clock.minute < 570 : clock.minute >= 780 && clock.minute < 1200;
}
