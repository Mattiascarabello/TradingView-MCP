import test from 'node:test';
import assert from 'node:assert/strict';
import { Protocol, FrameReader, PT } from '../src/protocol.js';

let protocol;
test.before(async () => {
  protocol = await Protocol.load();
});

test('payloadType maps to message names', () => {
  assert.equal(protocol.messageNameFor(PT.APPLICATION_AUTH_REQ), 'ProtoOAApplicationAuthReq');
  assert.equal(protocol.messageNameFor(PT.NEW_ORDER_REQ), 'ProtoOANewOrderReq');
  // Naming irregularity that motivates the explicit map:
  assert.equal(protocol.messageNameFor(PT.TRADER_UPDATE_EVENT), 'ProtoOATraderUpdatedEvent');
  assert.equal(protocol.messageNameFor(999999), null);
});

test('encode/decode round-trips an application auth request', () => {
  const frame = protocol.encodeFrame(PT.APPLICATION_AUTH_REQ, { clientId: 'cid', clientSecret: 'sec' }, 'abc');
  const body = new FrameReader().push(frame)[0];
  const dec = protocol.decodeBody(body);
  assert.equal(dec.payloadType, PT.APPLICATION_AUTH_REQ);
  assert.equal(dec.clientMsgId, 'abc');
  assert.equal(dec.typeName, 'ProtoOAApplicationAuthReq');
  assert.deepEqual(dec.message, { clientId: 'cid', clientSecret: 'sec' });
});

test('coerces enum names and preserves large int64 ids as strings', () => {
  const bigId = '9007199254740993'; // 2^53 + 1, unsafe as a JS number
  const frame = protocol.encodeFrame(
    PT.GET_TRENDBARS_REQ,
    { ctidTraderAccountId: bigId, symbolId: '1', period: 'M5', count: 10 },
    'x',
  );
  const dec = protocol.decodeBody(new FrameReader().push(frame)[0]);
  assert.equal(dec.message.ctidTraderAccountId, bigId);
  assert.equal(dec.message.period, 'M5');
  assert.equal(dec.message.count, 10);
});

test('coerces nested message enum (order type / side)', () => {
  const frame = protocol.encodeFrame(PT.NEW_ORDER_REQ, {
    ctidTraderAccountId: '1',
    symbolId: '1',
    orderType: 'MARKET',
    tradeSide: 'BUY',
    volume: '1000',
    relativeStopLoss: '200',
  }, 'o1');
  const dec = protocol.decodeBody(new FrameReader().push(frame)[0]);
  assert.equal(dec.message.orderType, 'MARKET');
  assert.equal(dec.message.tradeSide, 'BUY');
  assert.equal(dec.message.volume, '1000');
});

test('FrameReader reassembles across arbitrary chunk boundaries', () => {
  const f1 = protocol.encodeFrame(PT.HEARTBEAT_EVENT, {});
  const f2 = protocol.encodeFrame(PT.APPLICATION_AUTH_REQ, { clientId: 'a', clientSecret: 'b' }, 'm');
  const stream = Buffer.concat([f1, f2]);
  const reader = new FrameReader();
  const out = [];
  // Feed one byte at a time.
  for (let i = 0; i < stream.length; i++) {
    out.push(...reader.push(stream.subarray(i, i + 1)));
  }
  assert.equal(out.length, 2);
  assert.equal(protocol.decodeBody(out[0]).payloadType, PT.HEARTBEAT_EVENT);
  assert.equal(protocol.decodeBody(out[1]).typeName, 'ProtoOAApplicationAuthReq');
});

test('two frames in a single chunk both decode', () => {
  const f1 = protocol.encodeFrame(PT.VERSION_REQ, {});
  const f2 = protocol.encodeFrame(PT.VERSION_REQ, {});
  const frames = new FrameReader().push(Buffer.concat([f1, f2]));
  assert.equal(frames.length, 2);
});

test('heartbeat encodes to a minimal frame', () => {
  const hb = protocol.encodeFrame(PT.HEARTBEAT_EVENT, {});
  assert.equal(hb.readUInt32BE(0), hb.length - 4);
  assert.equal(protocol.decodeBody(hb.subarray(4)).payloadType, PT.HEARTBEAT_EVENT);
});
