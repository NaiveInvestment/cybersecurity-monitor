export function stockDisplayName(stock) {
  return stock.kind === "GL" && stock.nameEn ? stock.nameEn : stock.name;
}

export function stockListing(stock) {
  return stock.market ? stock.market + ": " + stock.id : stock.id;
}

export function stockSearchTerms(stock) {
  const terms = [stock.name, stock.nameEn, stock.id, ...(stock.aliases || [])];
  if (stock.kind === "GL") terms.push(stockListing(stock));
  return terms.filter(Boolean);
}
