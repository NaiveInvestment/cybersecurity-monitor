import assert from "node:assert/strict";
import test from "node:test";
import { createQuoteRelay } from "../src/public-relay.mjs";

test("the public warning feed reads current allowlisted rows and fails closed when unavailable", async () => {
  const checkedAt = "2026-12-14T07:38:00.019Z";
  const officialClose = { date: "2026-12-14", close: 31300, dayChange: 3.3 };
  let input = { checkedAt, officialDate: "2026-12-14", private: "excluded",
    stocks: { "456010": { officialClose, private: "excluded" }, local: { officialClose } } };
  const server = createQuoteRelay({
    getPayload: () => null,
    ids: ["456010", "local"],
    getMarketWarnings: async () => {
      if (!input) throw new Error("not available");
      return input;
    },
    marketWarningIds: ["456010"],
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/market-warnings.json";
  try {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), "https://naiveinvestment.github.io");
    assert.deepEqual(await response.json(), {
      checkedAt, officialDate: "2026-12-14", stocks: { "456010": { officialClose } },
    });
    assert.equal((await fetch(url, { method: "POST" })).status, 404);
    input = { ...input, checkedAt: "2026-12-14T07:39:00Z" };
    assert.equal((await (await fetch(url)).json()).checkedAt, input.checkedAt);
    input = null;
    assert.equal((await fetch(url)).status, 503);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
