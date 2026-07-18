// Low-level cTrader Open API client: a TLS socket speaking the length-prefixed
// ProtoMessage protocol, with request/response correlation, heartbeats, and an
// event stream for unsolicited server messages (spot events, executions, etc.).

import tls from 'node:tls';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Protocol, FrameReader, PT } from './protocol.js';

// Payload types that carry an application-level error and should reject a
// pending request that shares their clientMsgId.
const ERROR_PAYLOAD_TYPES = new Set([PT.ERROR_RES, PT.OA_ERROR_RES, PT.ORDER_ERROR_EVENT]);

export class CTraderClient extends EventEmitter {
  constructor(cfg, protocol) {
    super();
    this.cfg = cfg;
    this.protocol = protocol;
    this.socket = null;
    this.reader = new FrameReader();
    this.pending = new Map(); // clientMsgId -> { resolve, reject, timer }
    this.heartbeatTimer = null;
    this.connected = false;
    this.connecting = null;
  }

  static async create(cfg) {
    const protocol = await Protocol.load();
    return new CTraderClient(cfg, protocol);
  }

  isConnected() {
    return this.connected;
  }

  connect() {
    if (this.connected) return Promise.resolve();
    if (this.connecting) return this.connecting;

    this.connecting = new Promise((resolve, reject) => {
      const timeoutMs = this.cfg.connectTimeoutMs || 15000;
      const connectTimer = setTimeout(() => {
        if (!this.connected) {
          this.connecting = null;
          try {
            socket.destroy();
          } catch {
            /* ignore */
          }
          reject(new Error(`Timed out connecting to ${this.cfg.host}:${this.cfg.port} after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      if (connectTimer.unref) connectTimer.unref();

      const socket = tls.connect(
        { host: this.cfg.host, port: this.cfg.port, servername: this.cfg.host },
        () => {
          clearTimeout(connectTimer);
          this.connected = true;
          this.connecting = null;
          this._startHeartbeat();
          this.emit('connected');
          resolve();
        },
      );
      socket.setKeepAlive(true, 10000);

      socket.on('data', (chunk) => this._onData(chunk));
      socket.on('error', (err) => {
        clearTimeout(connectTimer);
        this.emit('error', err);
        if (!this.connected) {
          this.connecting = null;
          reject(err);
        }
      });
      socket.on('close', () => this._onClose());

      this.socket = socket;
    });
    return this.connecting;
  }

  _onData(chunk) {
    let frames;
    try {
      frames = this.reader.push(chunk);
    } catch (err) {
      this.emit('error', err);
      return;
    }
    for (const body of frames) {
      let decoded;
      try {
        decoded = this.protocol.decodeBody(body);
      } catch (err) {
        this.emit('error', new Error(`Failed to decode frame: ${err.message}`));
        continue;
      }
      this._dispatch(decoded);
    }
  }

  _dispatch(decoded) {
    const { payloadType, clientMsgId, message, typeName } = decoded;

    if (payloadType === PT.HEARTBEAT_EVENT) return; // server heartbeat, ignore

    // Correlate with a pending request by clientMsgId.
    if (clientMsgId && this.pending.has(clientMsgId)) {
      const entry = this.pending.get(clientMsgId);
      if (ERROR_PAYLOAD_TYPES.has(payloadType)) {
        this.pending.delete(clientMsgId);
        clearTimeout(entry.timer);
        entry.reject(makeApiError(message, typeName));
        return;
      }
      this.pending.delete(clientMsgId);
      clearTimeout(entry.timer);
      entry.resolve(decoded);
      return;
    }

    // Unsolicited server message → surface as a typed event.
    this.emit('message', decoded);
    if (typeName) this.emit(typeName, message, decoded);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.connected && this.socket) {
        try {
          this.socket.write(this.protocol.encodeFrame(PT.HEARTBEAT_EVENT, {}));
        } catch {
          /* ignore heartbeat write failures; close handler will react */
        }
      }
    }, this.cfg.heartbeatMs);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _onClose() {
    this.connected = false;
    this._stopHeartbeat();
    const err = new Error('Connection closed');
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
    this.emit('close');
  }

  // Send a request and await the correlated response. Returns the decoded
  // response ({ payloadType, message, typeName, clientMsgId }).
  request(payloadType, payload = {}) {
    if (!this.connected) return Promise.reject(new Error('Not connected'));
    const clientMsgId = randomUUID();
    let frame;
    try {
      frame = this.protocol.encodeFrame(payloadType, payload, clientMsgId);
    } catch (err) {
      return Promise.reject(err);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(clientMsgId);
        reject(new Error(`Request timed out after ${this.cfg.requestTimeoutMs}ms (payloadType ${payloadType})`));
      }, this.cfg.requestTimeoutMs);
      if (timer.unref) timer.unref();

      this.pending.set(clientMsgId, { resolve, reject, timer });
      this.socket.write(frame, (err) => {
        if (err) {
          this.pending.delete(clientMsgId);
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  // Fire-and-forget send (no correlation).
  send(payloadType, payload = {}) {
    if (!this.connected) throw new Error('Not connected');
    this.socket.write(this.protocol.encodeFrame(payloadType, payload));
  }

  close() {
    this._stopHeartbeat();
    if (this.socket) {
      try {
        this.socket.end();
        this.socket.destroy();
      } catch {
        /* ignore */
      }
    }
    this.connected = false;
  }
}

function makeApiError(message, typeName) {
  const code = message?.errorCode || 'UNKNOWN_ERROR';
  const desc = message?.description || '';
  const err = new Error(`cTrader API error [${code}]${desc ? `: ${desc}` : ''}`);
  err.errorCode = code;
  err.description = desc;
  err.source = typeName;
  return err;
}
