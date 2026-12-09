const aliases = { "삼성에스디에스": ["삼성SDS", "삼성 SDS", "Samsung SDS"], "LG씨엔에스": ["LG CNS","LGCNS","엘지씨엔에스"], "에스투더블유": ["S2W"], "안랩": ["AhnLab"], "아이씨티케이": ["ICTK"],
  "지니언스": ["Genians"], "아우토크립트": ["AUTOCRYPT"], "파수AI": ["파수에이아이", "Fasoo"] };

export function relatedNews(items, stocks) {
  const matchers = stocks.map(({ code, name }) => {
    const names = [name, ...(aliases[name] || [])];
    const expressions = names.map(label => {
      const safe = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(/^[a-z0-9]+$/i.test(label) ? "(?<![a-z0-9])" + safe + "(?![a-z0-9])" : safe, "i");
    });
    return { code, expressions };
  });
  const articles = new Map();
  for (const item of items) {
    if (!item.t || !/^https?:\/\//i.test(item.u) || !Number.isFinite(Date.parse(item.d))) continue;
    const codes = matchers.filter(({ code, expressions }) => item.k?.includes(code) ||
      expressions.some(re => re.test(item.t))).map(match => match.code);
    if (!codes.length) continue;
    const key = item.u;
    if (articles.has(key)) continue;
    articles.set(key, { title: item.t, url: key, source: item.s, publishedAt: item.d, codes });
  }
  return [...articles.values()].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}
