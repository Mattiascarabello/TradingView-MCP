// Pure unit-conversion helpers for cTrader Open API values.
//
// cTrader wire conventions:
//   - Prices (spot bid/ask, trendbar low/deltas) are integers in 1/100000 of a
//     price unit. Real price = raw / 100000.
//   - Relative SL/TP distances are also in 1/100000 of a price unit.
//   - Volume is expressed in "cents" (0.01 of one unit of the base asset).
//     One lot = symbol.lotSize cents.
//   - Monetary values (balance, PnL, margin) use an exponent `moneyDigits`
//     (defaulting to 2 when absent): real value = raw / 10^moneyDigits.

export const PRICE_SCALE = 100000;

export function priceFromRelative(raw) {
  return Number(raw) / PRICE_SCALE;
}

export function priceToRelative(price) {
  return Math.round(Number(price) * PRICE_SCALE);
}

// A price *distance* (e.g. a stop-loss offset) expressed in price units → relative wire units.
export function distanceToRelative(distance) {
  return Math.round(Number(distance) * PRICE_SCALE);
}

// Pips → relative wire units, using the symbol's pipPosition (pip = 10^-pipPosition).
export function pipsToRelative(pips, pipPosition) {
  return Math.round(Number(pips) * Math.pow(10, PRICE_SCALE_DIGITS - pipPosition));
}

// Number of digits in PRICE_SCALE (100000 -> 5).
const PRICE_SCALE_DIGITS = 5;

// Pip size in real price units for a symbol.
export function pipSize(pipPosition) {
  return 1 / Math.pow(10, pipPosition);
}

export function volumeLotsToCents(lots, lotSize) {
  return Math.round(Number(lots) * Number(lotSize));
}

export function volumeCentsToLots(cents, lotSize) {
  if (!lotSize) return null;
  return Number(cents) / Number(lotSize);
}

// Volume in cents → units of the base asset.
export function volumeCentsToUnits(cents) {
  return Number(cents) / 100;
}

export function moneyFromRaw(raw, moneyDigits = 2) {
  return Number(raw) / Math.pow(10, moneyDigits ?? 2);
}

// Round a real price to the symbol's display digits.
export function roundToDigits(price, digits) {
  const f = Math.pow(10, digits);
  return Math.round(price * f) / f;
}

// Build an OHLCV bar from a ProtoOATrendbar (raw wire object with string longs).
export function trendbarToOHLC(tb) {
  const low = Number(tb.low || 0);
  const open = low + Number(tb.deltaOpen || 0);
  const close = low + Number(tb.deltaClose || 0);
  const high = low + Number(tb.deltaHigh || 0);
  return {
    timestamp: Number(tb.utcTimestampInMinutes || 0) * 60000,
    open: open / PRICE_SCALE,
    high: high / PRICE_SCALE,
    low: low / PRICE_SCALE,
    close: close / PRICE_SCALE,
    volume: Number(tb.volume || 0),
  };
}
