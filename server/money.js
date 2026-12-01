// All money maths in whole cents and all weights in whole grams,
// so 0.1 + 0.2 style floating-point errors can never reach a receipt.

export const toCents = (rands) => Math.round(Number(rands) * 100);
export const toRands = (cents) => Math.round(cents) / 100;
export const toGrams = (kg) => Math.round(Number(kg) * 1000);

/**
 * Price one line. Prices are VAT-inclusive (as on the shelf).
 * weight items: quantity in kg, price per kg. unit items: quantity is a count.
 */
export function priceLine({ pricing_type, current_price, vat_rate }, quantity) {
  const priceCents = toCents(current_price);
  let lineCents;
  if (pricing_type === 'weight') {
    lineCents = Math.round((toGrams(quantity) * priceCents) / 1000);
  } else {
    lineCents = Math.round(Number(quantity)) * priceCents;
  }
  const rate = Number(vat_rate);
  const vatCents = Math.round((lineCents * rate) / (100 + rate));
  return { lineCents, vatCents };
}

export function priceSale(lines) {
  const total = lines.reduce((s, l) => s + l.lineCents, 0);
  const vat = lines.reduce((s, l) => s + l.vatCents, 0);
  return { totalCents: total, vatCents: vat, subtotalCents: total - vat };
}
