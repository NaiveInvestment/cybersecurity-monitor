import { easternClock } from "../public/lib/us-session.js";
const KST_OFFSET_MS = 9 * 3600 * 1000;

// 한국 종목은 NXT 프리마켓부터 애프터마켓 마감까지 포함한다.
// 아시아 정규장(일본 종목, KRX 지수와 비교 종목)은 평일 08:55~15:40 KST.
const WINDOWS = {
  kr: { start: 8 * 60, end: 20 * 60 + 5 },
  asia: { start: 8 * 60 + 55, end: 15 * 60 + 40 },
};

function kstParts(date) {
  const shifted = new Date(date.getTime() + KST_OFFSET_MS);
  return { day: shifted.getUTCDay(), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

export function activeSessions(date = new Date()) {
  const { day, minutes } = kstParts(date);
  const weekday = day >= 1 && day <= 5;
  const kr = weekday && minutes >= WINDOWS.kr.start && minutes < WINDOWS.kr.end;
  const asia = weekday && minutes >= WINDOWS.asia.start && minutes < WINDOWS.asia.end;
  // The provider sends the US final close at 20:31 ET. Keep polling after the last trading session.
  const et = easternClock(date);
  return { kr, asia, us: et.weekday && et.minute >= 4 * 60 && et.minute < 20 * 60 + 40 };
}

// 다음 구간 시작까지 남은 분. 이미 구간 안이면 0.
export function minutesToNextSession(date = new Date()) {
  for (let step = 0; step <= 4 * 24 * 60; step += 5) {
    const sessions = activeSessions(new Date(date.getTime() + step * 60000));
    if (sessions.kr || sessions.asia || sessions.us) return step;
  }
  return Infinity;
}
