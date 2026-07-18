import test from 'node:test';
import assert from 'node:assert/strict';
import {
  priceFromRelative,
  priceToRelative,
  distanceToRelative,
  pipsToRelative,
  pipSize,
  volumeLotsToCents,
  volumeCentsToLots,
  volumeCentsToUnits,
  moneyFromRaw,
  roundToDigits,
  trendbarToOHLC,
} from '../src/scaling.js';

test('price relative conversions', () => {
  assert.equal(priceFromRelative(123000), 1.23);
  assert.equal(priceFromRelative('53423782'), 534.23782);
  assert.equal(priceToRelative(1.23), 123000);
  assert.equal(distanceToRelative(0.002), 200);
});

test('pips to relative uses pipPosition', () => {
  // EURUSD: digits 5, pipPosition 4 -> pip = 0.0001; 20 pips = 0.0020 = 200 relative units
  assert.equal(pipsToRelative(20, 4), 200);
  // JPY pairs: pipPosition 2 -> pip = 0.01; 15 pips = 0.15 = 15000 relative units
  assert.equal(pipsToRelative(15, 2), 15000);
  assert.equal(pipSize(4), 0.0001);
  assert.equal(pipSize(2), 0.01);
});

test('volume conversions', () => {
  // FX standard: 1 lot = 100,000 units = 10,000,000 cents
  const lotSize = 10000000;
  assert.equal(volumeLotsToCents(0.01, lotSize), 100000);
  assert.equal(volumeLotsToCents(1, lotSize), 10000000);
  assert.equal(volumeCentsToLots(10000000, lotSize), 1);
  assert.equal(volumeCentsToLots(100000, lotSize), 0.01);
  assert.equal(volumeCentsToUnits(100000), 1000);
  assert.equal(volumeCentsToLots(1000, 0), null);
});

test('money uses moneyDigits exponent', () => {
  assert.equal(moneyFromRaw(10053099944, 8), 100.53099944);
  assert.equal(moneyFromRaw(10000, 2), 100);
  assert.equal(moneyFromRaw('5000'), 50); // default 2 digits
});

test('roundToDigits', () => {
  assert.equal(roundToDigits(1.234567, 5), 1.23457);
  assert.equal(roundToDigits(1.2, 2), 1.2);
});

test('trendbar to OHLC reconstructs prices from deltas', () => {
  // low = 100000 (=1.0), deltaOpen=500 (open 1.005), deltaHigh=2000 (high 1.02), deltaClose=1500 (close 1.015)
  const bar = trendbarToOHLC({
    low: '100000',
    deltaOpen: '500',
    deltaHigh: '2000',
    deltaClose: '1500',
    volume: '42',
    utcTimestampInMinutes: 100,
  });
  assert.equal(bar.low, 1);
  assert.equal(bar.open, 1.005);
  assert.equal(bar.high, 1.02);
  assert.equal(bar.close, 1.015);
  assert.equal(bar.volume, 42);
  assert.equal(bar.timestamp, 100 * 60000);
});
