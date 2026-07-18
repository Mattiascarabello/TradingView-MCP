// Protocol layer for the cTrader Open API.
//
// Responsibilities:
//   - Load the official Spotware .proto definitions via protobufjs.
//   - Map between numeric payloadType values and message type names.
//   - Encode an inner message into the ProtoMessage envelope + length-prefixed frame.
//   - Decode a length-prefixed frame back into { payloadType, clientMsgId, message }.

import protobuf from 'protobufjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTO_DIR = join(__dirname, '..', 'proto');

// Numeric payload type constants (from ProtoPayloadType and ProtoOAPayloadType).
export const PT = {
  PROTO_MESSAGE: 5,
  ERROR_RES: 50,
  HEARTBEAT_EVENT: 51,

  APPLICATION_AUTH_REQ: 2100,
  APPLICATION_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
  VERSION_REQ: 2104,
  VERSION_RES: 2105,
  NEW_ORDER_REQ: 2106,
  TRAILING_SL_CHANGED_EVENT: 2107,
  CANCEL_ORDER_REQ: 2108,
  AMEND_ORDER_REQ: 2109,
  AMEND_POSITION_SLTP_REQ: 2110,
  CLOSE_POSITION_REQ: 2111,
  ASSET_LIST_REQ: 2112,
  ASSET_LIST_RES: 2113,
  SYMBOLS_LIST_REQ: 2114,
  SYMBOLS_LIST_RES: 2115,
  SYMBOL_BY_ID_REQ: 2116,
  SYMBOL_BY_ID_RES: 2117,
  TRADER_REQ: 2121,
  TRADER_RES: 2122,
  TRADER_UPDATE_EVENT: 2123,
  RECONCILE_REQ: 2124,
  RECONCILE_RES: 2125,
  EXECUTION_EVENT: 2126,
  SUBSCRIBE_SPOTS_REQ: 2127,
  SUBSCRIBE_SPOTS_RES: 2128,
  UNSUBSCRIBE_SPOTS_REQ: 2129,
  UNSUBSCRIBE_SPOTS_RES: 2130,
  SPOT_EVENT: 2131,
  ORDER_ERROR_EVENT: 2132,
  DEAL_LIST_REQ: 2133,
  DEAL_LIST_RES: 2134,
  GET_TRENDBARS_REQ: 2137,
  GET_TRENDBARS_RES: 2138,
  EXPECTED_MARGIN_REQ: 2139,
  EXPECTED_MARGIN_RES: 2140,
  MARGIN_CHANGED_EVENT: 2141,
  OA_ERROR_RES: 2142,
  ACCOUNTS_TOKEN_INVALIDATED_EVENT: 2147,
  CLIENT_DISCONNECT_EVENT: 2148,
  GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ: 2149,
  GET_ACCOUNTS_BY_ACCESS_TOKEN_RES: 2150,
  ASSET_CLASS_LIST_REQ: 2153,
  ASSET_CLASS_LIST_RES: 2154,
  SYMBOL_CATEGORY_REQ: 2160,
  SYMBOL_CATEGORY_RES: 2161,
  ACCOUNT_LOGOUT_REQ: 2162,
  ACCOUNT_LOGOUT_RES: 2163,
  ACCOUNT_DISCONNECT_EVENT: 2164,
  REFRESH_TOKEN_REQ: 2173,
  REFRESH_TOKEN_RES: 2174,
  ORDER_LIST_REQ: 2175,
  ORDER_LIST_RES: 2176,
  GET_POSITION_UNREALIZED_PNL_REQ: 2187,
  GET_POSITION_UNREALIZED_PNL_RES: 2188,
};

// Explicit map from payloadType number -> protobuf message type name.
// Explicit (rather than derived) because a few enum names do not map cleanly to
// their message type names (e.g. TRADER_UPDATE_EVENT -> ProtoOATraderUpdatedEvent).
const PAYLOAD_TYPE_TO_MESSAGE = {
  [PT.ERROR_RES]: 'ProtoErrorRes',
  [PT.HEARTBEAT_EVENT]: 'ProtoHeartbeatEvent',
  [PT.APPLICATION_AUTH_REQ]: 'ProtoOAApplicationAuthReq',
  [PT.APPLICATION_AUTH_RES]: 'ProtoOAApplicationAuthRes',
  [PT.ACCOUNT_AUTH_REQ]: 'ProtoOAAccountAuthReq',
  [PT.ACCOUNT_AUTH_RES]: 'ProtoOAAccountAuthRes',
  [PT.VERSION_REQ]: 'ProtoOAVersionReq',
  [PT.VERSION_RES]: 'ProtoOAVersionRes',
  [PT.NEW_ORDER_REQ]: 'ProtoOANewOrderReq',
  [PT.TRAILING_SL_CHANGED_EVENT]: 'ProtoOATrailingSLChangedEvent',
  [PT.CANCEL_ORDER_REQ]: 'ProtoOACancelOrderReq',
  [PT.AMEND_ORDER_REQ]: 'ProtoOAAmendOrderReq',
  [PT.AMEND_POSITION_SLTP_REQ]: 'ProtoOAAmendPositionSLTPReq',
  [PT.CLOSE_POSITION_REQ]: 'ProtoOAClosePositionReq',
  [PT.ASSET_LIST_REQ]: 'ProtoOAAssetListReq',
  [PT.ASSET_LIST_RES]: 'ProtoOAAssetListRes',
  [PT.SYMBOLS_LIST_REQ]: 'ProtoOASymbolsListReq',
  [PT.SYMBOLS_LIST_RES]: 'ProtoOASymbolsListRes',
  [PT.SYMBOL_BY_ID_REQ]: 'ProtoOASymbolByIdReq',
  [PT.SYMBOL_BY_ID_RES]: 'ProtoOASymbolByIdRes',
  [PT.TRADER_REQ]: 'ProtoOATraderReq',
  [PT.TRADER_RES]: 'ProtoOATraderRes',
  [PT.TRADER_UPDATE_EVENT]: 'ProtoOATraderUpdatedEvent',
  [PT.RECONCILE_REQ]: 'ProtoOAReconcileReq',
  [PT.RECONCILE_RES]: 'ProtoOAReconcileRes',
  [PT.EXECUTION_EVENT]: 'ProtoOAExecutionEvent',
  [PT.SUBSCRIBE_SPOTS_REQ]: 'ProtoOASubscribeSpotsReq',
  [PT.SUBSCRIBE_SPOTS_RES]: 'ProtoOASubscribeSpotsRes',
  [PT.UNSUBSCRIBE_SPOTS_REQ]: 'ProtoOAUnsubscribeSpotsReq',
  [PT.UNSUBSCRIBE_SPOTS_RES]: 'ProtoOAUnsubscribeSpotsRes',
  [PT.SPOT_EVENT]: 'ProtoOASpotEvent',
  [PT.ORDER_ERROR_EVENT]: 'ProtoOAOrderErrorEvent',
  [PT.DEAL_LIST_REQ]: 'ProtoOADealListReq',
  [PT.DEAL_LIST_RES]: 'ProtoOADealListRes',
  [PT.GET_TRENDBARS_REQ]: 'ProtoOAGetTrendbarsReq',
  [PT.GET_TRENDBARS_RES]: 'ProtoOAGetTrendbarsRes',
  [PT.EXPECTED_MARGIN_REQ]: 'ProtoOAExpectedMarginReq',
  [PT.EXPECTED_MARGIN_RES]: 'ProtoOAExpectedMarginRes',
  [PT.MARGIN_CHANGED_EVENT]: 'ProtoOAMarginChangedEvent',
  [PT.OA_ERROR_RES]: 'ProtoOAErrorRes',
  [PT.ACCOUNTS_TOKEN_INVALIDATED_EVENT]: 'ProtoOAAccountsTokenInvalidatedEvent',
  [PT.CLIENT_DISCONNECT_EVENT]: 'ProtoOAClientDisconnectEvent',
  [PT.GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ]: 'ProtoOAGetAccountListByAccessTokenReq',
  [PT.GET_ACCOUNTS_BY_ACCESS_TOKEN_RES]: 'ProtoOAGetAccountListByAccessTokenRes',
  [PT.ASSET_CLASS_LIST_REQ]: 'ProtoOAAssetClassListReq',
  [PT.ASSET_CLASS_LIST_RES]: 'ProtoOAAssetClassListRes',
  [PT.SYMBOL_CATEGORY_REQ]: 'ProtoOASymbolCategoryListReq',
  [PT.SYMBOL_CATEGORY_RES]: 'ProtoOASymbolCategoryListRes',
  [PT.ACCOUNT_LOGOUT_REQ]: 'ProtoOAAccountLogoutReq',
  [PT.ACCOUNT_LOGOUT_RES]: 'ProtoOAAccountLogoutRes',
  [PT.ACCOUNT_DISCONNECT_EVENT]: 'ProtoOAAccountDisconnectEvent',
  [PT.REFRESH_TOKEN_REQ]: 'ProtoOARefreshTokenReq',
  [PT.REFRESH_TOKEN_RES]: 'ProtoOARefreshTokenRes',
  [PT.ORDER_LIST_REQ]: 'ProtoOAOrderListReq',
  [PT.ORDER_LIST_RES]: 'ProtoOAOrderListRes',
  [PT.GET_POSITION_UNREALIZED_PNL_REQ]: 'ProtoOAGetPositionUnrealizedPnLReq',
  [PT.GET_POSITION_UNREALIZED_PNL_RES]: 'ProtoOAGetPositionUnrealizedPnLRes',
};

const LONG_TYPES = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64']);
const Long = protobuf.util.Long;

// Recursively convert string values on 64-bit integer fields into Long, so that
// large IDs (orderId, positionId, dealId, ctidTraderAccountId) survive encoding
// without precision loss. protobufjs's verify() rejects plain strings for int64.
function coerce64(type, obj) {
  if (obj == null || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [...obj] : { ...obj };
  for (const field of type.fieldsArray) {
    const key = field.name;
    if (!(key in out) || out[key] == null) continue;
    const value = out[key];
    const convert = (v) => {
      if (LONG_TYPES.has(field.type)) {
        if (typeof v === 'string' && v !== '') {
          return Long ? Long.fromString(v, field.type[0] === 'u') : Number(v);
        }
        return v;
      }
      // Enum field: accept the symbolic name and convert to its numeric value.
      if (field.resolvedType && field.resolvedType.values) {
        if (typeof v === 'string' && v in field.resolvedType.values) {
          return field.resolvedType.values[v];
        }
        return v;
      }
      // Nested message: recurse.
      if (field.resolvedType && field.resolvedType.fieldsArray) {
        return coerce64(field.resolvedType, v);
      }
      return v;
    };
    out[key] = field.repeated && Array.isArray(value) ? value.map(convert) : convert(value);
  }
  return out;
}

export class Protocol {
  constructor(root) {
    this.root = root;
    this.ProtoMessage = root.lookupType('ProtoMessage');
    this._typeCache = new Map();
  }

  static async load() {
    const root = await protobuf.load([
      join(PROTO_DIR, 'OpenApiCommonMessages.proto'),
      join(PROTO_DIR, 'OpenApiCommonModelMessages.proto'),
      join(PROTO_DIR, 'OpenApiMessages.proto'),
      join(PROTO_DIR, 'OpenApiModelMessages.proto'),
    ]);
    return new Protocol(root);
  }

  lookup(typeName) {
    if (!this._typeCache.has(typeName)) {
      this._typeCache.set(typeName, this.root.lookupType(typeName));
    }
    return this._typeCache.get(typeName);
  }

  messageNameFor(payloadType) {
    return PAYLOAD_TYPE_TO_MESSAGE[payloadType] || null;
  }

  // Encode an inner message (given its payloadType) into a length-prefixed frame.
  encodeFrame(payloadType, payloadObj = {}, clientMsgId) {
    const typeName = this.messageNameFor(payloadType);
    if (!typeName) throw new Error(`Unknown payloadType for encoding: ${payloadType}`);
    const InnerType = this.lookup(typeName);
    payloadObj = coerce64(InnerType, payloadObj);
    const err = InnerType.verify(payloadObj);
    if (err) throw new Error(`Invalid ${typeName}: ${err}`);
    const inner = InnerType.encode(InnerType.create(payloadObj)).finish();

    const envelope = this.ProtoMessage.create({
      payloadType,
      payload: inner,
      clientMsgId,
    });
    const body = this.ProtoMessage.encode(envelope).finish();

    const frame = Buffer.allocUnsafe(4 + body.length);
    frame.writeUInt32BE(body.length, 0);
    Buffer.from(body).copy(frame, 4);
    return frame;
  }

  // Decode a ProtoMessage body (without the 4-byte length prefix) into a rich object.
  decodeBody(body) {
    const envelope = this.ProtoMessage.decode(body);
    const payloadType = envelope.payloadType;
    const clientMsgId = envelope.clientMsgId || undefined;
    const typeName = this.messageNameFor(payloadType);

    let message = null;
    if (typeName && envelope.payload && envelope.payload.length >= 0) {
      const InnerType = this.lookup(typeName);
      const decoded = InnerType.decode(envelope.payload);
      message = InnerType.toObject(decoded, {
        longs: String,
        enums: String,
        bytes: String,
        defaults: false,
        arrays: true,
        objects: true,
      });
    }
    return { payloadType, clientMsgId, typeName, message };
  }
}

// A stateful framer that accepts arbitrary chunks from a socket and yields
// complete ProtoMessage bodies (length-prefix stripped).
export class FrameReader {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const frames = [];
    while (this.buffer.length >= 4) {
      const len = this.buffer.readUInt32BE(0);
      if (this.buffer.length < 4 + len) break;
      frames.push(this.buffer.subarray(4, 4 + len));
      this.buffer = this.buffer.subarray(4 + len);
    }
    return frames;
  }
}
