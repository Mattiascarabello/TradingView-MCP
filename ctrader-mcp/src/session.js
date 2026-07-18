// High-level cTrader session: manages the connection lifecycle, the two-stage
// auth flow (application auth + account auth), symbol resolution/caching, and
// exposes semantic operations used by the MCP tools.

import { CTraderClient } from './client.js';
import { PT } from './protocol.js';
import {
  priceFromRelative,
  pipsToRelative,
  distanceToRelative,
  volumeLotsToCents,
  volumeCentsToLots,
  volumeCentsToUnits,
  moneyFromRaw,
  trendbarToOHLC,
  pipSize,
  roundToDigits,
} from './scaling.js';

export class CTraderSession {
  constructor(cfg) {
    this.cfg = cfg;
    this.client = null;
    this.appAuthorized = false;
    this.accountId = cfg.accountId || null;
    this.accountAuthorized = false;
    this.accounts = [];
    this.symbolsById = new Map(); // id(string) -> light symbol
    this.symbolsByName = new Map(); // upper name -> light symbol
    this.fullSymbolCache = new Map(); // id(string) -> full symbol
    this.symbolsLoaded = false;
  }

  status() {
    return {
      environment: this.cfg.environment,
      endpoint: `${this.cfg.host}:${this.cfg.port}`,
      connected: Boolean(this.client && this.client.isConnected()),
      applicationAuthorized: this.appAuthorized,
      accountAuthorized: this.accountAuthorized,
      accountId: this.accountId,
      symbolsLoaded: this.symbolsLoaded,
      symbolCount: this.symbolsById.size,
    };
  }

  // --- Connection & auth ---------------------------------------------------

  async ensureConnected() {
    if (!this.client) {
      this.client = await CTraderClient.create(this.cfg);
      this.client.on('close', () => {
        this.appAuthorized = false;
        this.accountAuthorized = false;
        this.symbolsLoaded = false;
      });
    }
    if (!this.client.isConnected()) {
      await this.client.connect();
    }
    if (!this.appAuthorized) {
      await this.client.request(PT.APPLICATION_AUTH_REQ, {
        clientId: this.cfg.clientId,
        clientSecret: this.cfg.clientSecret,
      });
      this.appAuthorized = true;
    }
  }

  async listAccounts() {
    await this.ensureConnected();
    const res = await this.client.request(PT.GET_ACCOUNTS_BY_ACCESS_TOKEN_REQ, {
      accessToken: this.cfg.accessToken,
    });
    this.accounts = (res.message.ctidTraderAccount || []).map((a) => ({
      ctidTraderAccountId: String(a.ctidTraderAccountId),
      isLive: Boolean(a.isLive),
      traderLogin: a.traderLogin ? String(a.traderLogin) : undefined,
      broker: a.brokerTitleShort,
    }));
    return { permissionScope: res.message.permissionScope, accounts: this.accounts };
  }

  async ensureAccount() {
    await this.ensureConnected();
    if (this.accountAuthorized && this.accountId) return;
    if (!this.accountId) {
      const { accounts } = await this.listAccounts();
      // Prefer an account matching the configured environment.
      const wantLive = this.cfg.environment === 'live';
      const match = accounts.find((a) => a.isLive === wantLive) || accounts[0];
      if (!match) throw new Error('No trading accounts available for this access token');
      this.accountId = match.ctidTraderAccountId;
    }
    await this.selectAccount(this.accountId);
  }

  async selectAccount(accountId) {
    await this.ensureConnected();
    await this.client.request(PT.ACCOUNT_AUTH_REQ, {
      ctidTraderAccountId: String(accountId),
      accessToken: this.cfg.accessToken,
    });
    this.accountId = String(accountId);
    this.accountAuthorized = true;
    // Symbol table is account-scoped; invalidate on account switch.
    this.symbolsLoaded = false;
    this.symbolsById.clear();
    this.symbolsByName.clear();
    this.fullSymbolCache.clear();
    return this.accountId;
  }

  // --- Symbols -------------------------------------------------------------

  async loadSymbols(force = false) {
    await this.ensureAccount();
    if (this.symbolsLoaded && !force) return;
    const res = await this.client.request(PT.SYMBOLS_LIST_REQ, {
      ctidTraderAccountId: this.accountId,
      includeArchivedSymbols: false,
    });
    this.symbolsById.clear();
    this.symbolsByName.clear();
    for (const s of res.message.symbol || []) {
      const light = {
        symbolId: String(s.symbolId),
        symbolName: s.symbolName,
        enabled: s.enabled !== false,
        description: s.description,
        categoryId: s.symbolCategoryId ? String(s.symbolCategoryId) : undefined,
      };
      this.symbolsById.set(light.symbolId, light);
      if (light.symbolName) this.symbolsByName.set(light.symbolName.toUpperCase(), light);
    }
    this.symbolsLoaded = true;
  }

  async resolveSymbol(nameOrId) {
    await this.loadSymbols();
    const key = String(nameOrId).trim();
    if (this.symbolsById.has(key)) return this.symbolsById.get(key);
    const upper = key.toUpperCase();
    if (this.symbolsByName.has(upper)) return this.symbolsByName.get(upper);
    // Try normalising common separators (EURUSD vs EUR/USD).
    const noSep = upper.replace(/[\s/_-]/g, '');
    for (const [name, sym] of this.symbolsByName) {
      if (name.replace(/[\s/_-]/g, '') === noSep) return sym;
    }
    throw new Error(`Symbol not found: "${nameOrId}"`);
  }

  async getFullSymbol(symbolId) {
    await this.ensureAccount();
    const key = String(symbolId);
    if (this.fullSymbolCache.has(key)) return this.fullSymbolCache.get(key);
    const res = await this.client.request(PT.SYMBOL_BY_ID_REQ, {
      ctidTraderAccountId: this.accountId,
      symbolId: [key],
    });
    const sym = (res.message.symbol || [])[0];
    if (!sym) throw new Error(`Symbol details not found for id ${symbolId}`);
    this.fullSymbolCache.set(key, sym);
    return sym;
  }

  async listSymbols(filter, limit = 100) {
    await this.loadSymbols();
    let items = [...this.symbolsById.values()];
    if (filter) {
      const f = String(filter).toUpperCase();
      items = items.filter(
        (s) =>
          (s.symbolName && s.symbolName.toUpperCase().includes(f)) ||
          (s.description && s.description.toUpperCase().includes(f)),
      );
    }
    items.sort((a, b) => (a.symbolName || '').localeCompare(b.symbolName || ''));
    return { total: items.length, symbols: items.slice(0, limit) };
  }

  // --- Account data --------------------------------------------------------

  async getAccount() {
    await this.ensureAccount();
    const res = await this.client.request(PT.TRADER_REQ, { ctidTraderAccountId: this.accountId });
    const t = res.message.trader;
    const md = t.moneyDigits ?? 2;
    return {
      ctidTraderAccountId: String(t.ctidTraderAccountId),
      balance: moneyFromRaw(t.balance, md),
      leverageInCents: t.leverageInCents,
      leverage: t.leverageInCents ? t.leverageInCents / 100 : undefined,
      depositAssetId: t.depositAssetId ? String(t.depositAssetId) : undefined,
      accountType: t.accountType,
      accessRights: t.accessRights,
      brokerName: t.brokerName,
      traderLogin: t.traderLogin ? String(t.traderLogin) : undefined,
      isLimitedRisk: t.isLimitedRisk,
      moneyDigits: md,
    };
  }

  async getPositionsAndOrders() {
    await this.ensureAccount();
    const res = await this.client.request(PT.RECONCILE_REQ, {
      ctidTraderAccountId: this.accountId,
      returnProtectionOrders: false,
    });
    const positions = await Promise.all(
      (res.message.position || []).map((p) => this._formatPosition(p)),
    );
    const orders = await Promise.all((res.message.order || []).map((o) => this._formatOrder(o)));
    return { positions, orders };
  }

  async _formatPosition(p) {
    const td = p.tradeData || {};
    const sym = this.symbolsById.get(String(td.symbolId));
    let lotSize = null;
    try {
      lotSize = Number((await this.getFullSymbol(td.symbolId)).lotSize);
    } catch {
      /* leave null */
    }
    const md = p.moneyDigits ?? 2;
    return {
      positionId: String(p.positionId),
      symbolId: String(td.symbolId),
      symbol: sym?.symbolName,
      side: td.tradeSide,
      status: p.positionStatus,
      volumeLots: lotSize ? volumeCentsToLots(td.volume, lotSize) : undefined,
      volumeUnits: volumeCentsToUnits(td.volume),
      entryPrice: p.price,
      stopLoss: p.stopLoss,
      takeProfit: p.takeProfit,
      trailingStopLoss: p.trailingStopLoss || false,
      swap: moneyFromRaw(p.swap, md),
      commission: moneyFromRaw(p.commission, md),
      usedMargin: p.usedMargin ? moneyFromRaw(p.usedMargin, md) : undefined,
      openTimestamp: td.openTimestamp ? Number(td.openTimestamp) : undefined,
      label: td.label,
      comment: td.comment,
    };
  }

  async _formatOrder(o) {
    const td = o.tradeData || {};
    const sym = this.symbolsById.get(String(td.symbolId));
    let lotSize = null;
    try {
      lotSize = Number((await this.getFullSymbol(td.symbolId)).lotSize);
    } catch {
      /* leave null */
    }
    return {
      orderId: String(o.orderId),
      symbolId: String(td.symbolId),
      symbol: sym?.symbolName,
      side: td.tradeSide,
      orderType: o.orderType,
      status: o.orderStatus,
      volumeLots: lotSize ? volumeCentsToLots(td.volume, lotSize) : undefined,
      volumeUnits: volumeCentsToUnits(td.volume),
      limitPrice: o.limitPrice,
      stopPrice: o.stopPrice,
      stopLoss: o.stopLoss,
      takeProfit: o.takeProfit,
      timeInForce: o.timeInForce,
      expirationTimestamp: o.expirationTimestamp ? Number(o.expirationTimestamp) : undefined,
      positionId: o.positionId ? String(o.positionId) : undefined,
    };
  }

  async getDeals({ fromTimestamp, toTimestamp, maxRows } = {}) {
    await this.ensureAccount();
    const now = Date.now();
    const from = fromTimestamp ?? now - 7 * 24 * 60 * 60 * 1000;
    const to = toTimestamp ?? now;
    const res = await this.client.request(PT.DEAL_LIST_REQ, {
      ctidTraderAccountId: this.accountId,
      fromTimestamp: String(from),
      toTimestamp: String(to),
      maxRows: maxRows ?? 100,
    });
    const deals = (res.message.deal || []).map((d) => {
      const sym = this.symbolsById.get(String(d.symbolId));
      const md = d.moneyDigits ?? 2;
      return {
        dealId: String(d.dealId),
        orderId: String(d.orderId),
        positionId: String(d.positionId),
        symbolId: String(d.symbolId),
        symbol: sym?.symbolName,
        side: d.tradeSide,
        status: d.dealStatus,
        volumeUnits: volumeCentsToUnits(d.filledVolume ?? d.volume),
        executionPrice: d.executionPrice,
        commission: moneyFromRaw(d.commission, md),
        executionTimestamp: d.executionTimestamp ? Number(d.executionTimestamp) : undefined,
        grossProfit: d.closePositionDetail
          ? moneyFromRaw(d.closePositionDetail.grossProfit, d.closePositionDetail.moneyDigits ?? 2)
          : undefined,
      };
    });
    return { deals, hasMore: Boolean(res.message.hasMore) };
  }

  // --- Market data ---------------------------------------------------------

  async getTrendbars({ symbol, period = 'M5', count = 100, fromTimestamp, toTimestamp }) {
    const sym = await this.resolveSymbol(symbol);
    const to = toTimestamp ?? Date.now();
    const payload = {
      ctidTraderAccountId: this.accountId,
      symbolId: sym.symbolId,
      period,
      count,
      toTimestamp: String(to),
    };
    if (fromTimestamp) payload.fromTimestamp = String(fromTimestamp);
    const res = await this.client.request(PT.GET_TRENDBARS_REQ, payload);
    const bars = (res.message.trendbar || []).map(trendbarToOHLC);
    return { symbol: sym.symbolName, symbolId: sym.symbolId, period, bars, hasMore: Boolean(res.message.hasMore) };
  }

  // Subscribe to spots and resolve with the first spot event for the symbol.
  async getQuote(symbol, { timeoutMs = 5000 } = {}) {
    const sym = await this.resolveSymbol(symbol);
    const full = await this.getFullSymbol(sym.symbolId).catch(() => null);
    const digits = full ? full.digits : 5;
    const symbolId = sym.symbolId;

    return new Promise((resolve, reject) => {
      let done = false;
      const onSpot = (msg) => {
        if (String(msg.symbolId) !== symbolId) return;
        if (msg.bid == null && msg.ask == null) return;
        finish({
          symbol: sym.symbolName,
          symbolId,
          bid: msg.bid != null ? roundToDigits(priceFromRelative(msg.bid), digits) : undefined,
          ask: msg.ask != null ? roundToDigits(priceFromRelative(msg.ask), digits) : undefined,
          timestamp: msg.timestamp ? Number(msg.timestamp) : Date.now(),
        });
      };
      const finish = (result, err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.client.removeListener('ProtoOASpotEvent', onSpot);
        // Best-effort unsubscribe.
        this.client.request(PT.UNSUBSCRIBE_SPOTS_REQ, {
          ctidTraderAccountId: this.accountId,
          symbolId: [symbolId],
        }).catch(() => {});
        if (err) reject(err);
        else resolve(result);
      };
      const timer = setTimeout(
        () => finish(null, new Error(`Timed out waiting for a quote on ${sym.symbolName}`)),
        timeoutMs,
      );
      if (timer.unref) timer.unref();

      this.client.on('ProtoOASpotEvent', onSpot);
      this.ensureAccount()
        .then(() =>
          this.client.request(PT.SUBSCRIBE_SPOTS_REQ, {
            ctidTraderAccountId: this.accountId,
            symbolId: [symbolId],
          }),
        )
        .catch((err) => finish(null, err));
    });
  }

  // --- Trading -------------------------------------------------------------

  async _volumeForSymbol(sym, lots, volumeUnits) {
    const full = await this.getFullSymbol(sym.symbolId);
    const lotSize = Number(full.lotSize);
    if (lots != null) return { volumeCents: volumeLotsToCents(lots, lotSize), full };
    if (volumeUnits != null) return { volumeCents: Math.round(volumeUnits * 100), full };
    throw new Error('Specify either "lots" or "volumeUnits"');
  }

  async placeMarketOrder({ symbol, side, lots, volumeUnits, stopLossPips, takeProfitPips, label, comment, trailingStopLoss }) {
    const sym = await this.resolveSymbol(symbol);
    const { volumeCents, full } = await this._volumeForSymbol(sym, lots, volumeUnits);
    const payload = {
      ctidTraderAccountId: this.accountId,
      symbolId: sym.symbolId,
      orderType: 'MARKET',
      tradeSide: side.toUpperCase(),
      volume: String(volumeCents),
    };
    // Market orders require *relative* SL/TP (absolute is unsupported).
    if (stopLossPips != null) payload.relativeStopLoss = String(pipsToRelative(stopLossPips, full.pipPosition));
    if (takeProfitPips != null) payload.relativeTakeProfit = String(pipsToRelative(takeProfitPips, full.pipPosition));
    if (trailingStopLoss) payload.trailingStopLoss = true;
    if (label) payload.label = label;
    if (comment) payload.comment = comment;

    const res = await this.client.request(PT.NEW_ORDER_REQ, payload);
    return this._summariseExecution(res.message);
  }

  async placePendingOrder({ symbol, side, orderType, lots, volumeUnits, limitPrice, stopPrice, stopLoss, takeProfit, expirationTimestamp, label, comment }) {
    const sym = await this.resolveSymbol(symbol);
    const { volumeCents } = await this._volumeForSymbol(sym, lots, volumeUnits);
    const type = orderType.toUpperCase();
    if (!['LIMIT', 'STOP', 'STOP_LIMIT'].includes(type)) {
      throw new Error('placePendingOrder orderType must be LIMIT, STOP, or STOP_LIMIT');
    }
    const payload = {
      ctidTraderAccountId: this.accountId,
      symbolId: sym.symbolId,
      orderType: type,
      tradeSide: side.toUpperCase(),
      volume: String(volumeCents),
    };
    if (limitPrice != null) payload.limitPrice = Number(limitPrice);
    if (stopPrice != null) payload.stopPrice = Number(stopPrice);
    if (stopLoss != null) payload.stopLoss = Number(stopLoss);
    if (takeProfit != null) payload.takeProfit = Number(takeProfit);
    if (expirationTimestamp != null) {
      payload.timeInForce = 'GOOD_TILL_DATE';
      payload.expirationTimestamp = String(expirationTimestamp);
    }
    if (label) payload.label = label;
    if (comment) payload.comment = comment;

    const res = await this.client.request(PT.NEW_ORDER_REQ, payload);
    return this._summariseExecution(res.message);
  }

  async modifyPosition({ positionId, stopLoss, takeProfit, trailingStopLoss }) {
    await this.ensureAccount();
    const payload = { ctidTraderAccountId: this.accountId, positionId: String(positionId) };
    if (stopLoss != null) payload.stopLoss = Number(stopLoss);
    if (takeProfit != null) payload.takeProfit = Number(takeProfit);
    if (trailingStopLoss != null) payload.trailingStopLoss = Boolean(trailingStopLoss);
    const res = await this.client.request(PT.AMEND_POSITION_SLTP_REQ, payload);
    return this._summariseExecution(res.message);
  }

  async closePosition({ positionId, lots, volumeUnits }) {
    await this.ensureAccount();
    // Determine volume to close: full position unless a partial amount is given.
    let volumeCents;
    if (lots != null || volumeUnits != null) {
      const { positions } = await this.getPositionsAndOrders();
      const pos = positions.find((p) => p.positionId === String(positionId));
      if (!pos) throw new Error(`Position ${positionId} not found`);
      const sym = await this.resolveSymbol(pos.symbolId);
      const { volumeCents: vc } = await this._volumeForSymbol(sym, lots, volumeUnits);
      volumeCents = vc;
    } else {
      volumeCents = await this._fullPositionVolumeCents(positionId);
    }
    const res = await this.client.request(PT.CLOSE_POSITION_REQ, {
      ctidTraderAccountId: this.accountId,
      positionId: String(positionId),
      volume: String(volumeCents),
    });
    return this._summariseExecution(res.message);
  }

  async _fullPositionVolumeCents(positionId) {
    const res = await this.client.request(PT.RECONCILE_REQ, {
      ctidTraderAccountId: this.accountId,
      returnProtectionOrders: false,
    });
    const pos = (res.message.position || []).find((p) => String(p.positionId) === String(positionId));
    if (!pos) throw new Error(`Position ${positionId} not found`);
    return String(pos.tradeData.volume);
  }

  async cancelOrder({ orderId }) {
    await this.ensureAccount();
    const res = await this.client.request(PT.CANCEL_ORDER_REQ, {
      ctidTraderAccountId: this.accountId,
      orderId: String(orderId),
    });
    return this._summariseExecution(res.message);
  }

  async amendOrder({ orderId, lots, volumeUnits, limitPrice, stopPrice, stopLoss, takeProfit, expirationTimestamp }) {
    await this.ensureAccount();
    const payload = { ctidTraderAccountId: this.accountId, orderId: String(orderId) };
    if (lots != null || volumeUnits != null) {
      // Resolve the order's symbol to convert lots correctly.
      const { orders } = await this.getPositionsAndOrders();
      const ord = orders.find((o) => o.orderId === String(orderId));
      if (!ord) throw new Error(`Order ${orderId} not found`);
      const sym = await this.resolveSymbol(ord.symbolId);
      const { volumeCents } = await this._volumeForSymbol(sym, lots, volumeUnits);
      payload.volume = String(volumeCents);
    }
    if (limitPrice != null) payload.limitPrice = Number(limitPrice);
    if (stopPrice != null) payload.stopPrice = Number(stopPrice);
    if (stopLoss != null) payload.stopLoss = Number(stopLoss);
    if (takeProfit != null) payload.takeProfit = Number(takeProfit);
    if (expirationTimestamp != null) payload.expirationTimestamp = String(expirationTimestamp);
    const res = await this.client.request(PT.AMEND_ORDER_REQ, payload);
    return this._summariseExecution(res.message);
  }

  _summariseExecution(msg) {
    const out = { executionType: msg.executionType };
    if (msg.errorCode) out.errorCode = msg.errorCode;
    if (msg.order) {
      out.order = {
        orderId: String(msg.order.orderId),
        status: msg.order.orderStatus,
        type: msg.order.orderType,
        executionPrice: msg.order.executionPrice,
      };
    }
    if (msg.position) {
      out.position = {
        positionId: String(msg.position.positionId),
        status: msg.position.positionStatus,
        entryPrice: msg.position.price,
        stopLoss: msg.position.stopLoss,
        takeProfit: msg.position.takeProfit,
      };
    }
    if (msg.deal) {
      out.deal = {
        dealId: String(msg.deal.dealId),
        status: msg.deal.dealStatus,
        executionPrice: msg.deal.executionPrice,
        volumeUnits: volumeCentsToUnits(msg.deal.filledVolume ?? msg.deal.volume),
      };
    }
    return out;
  }

  close() {
    if (this.client) this.client.close();
  }
}
