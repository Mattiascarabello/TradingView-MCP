// Registers all cTrader MCP tools on a McpServer instance.

import { z } from 'zod';
import { hasCredentials } from './config.js';

const TRENDBAR_PERIODS = [
  'M1', 'M2', 'M3', 'M4', 'M5', 'M10', 'M15', 'M30',
  'H1', 'H4', 'H12', 'D1', 'W1', 'MN1',
];

export function registerTools(server, session, cfg) {
  const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
  const fail = (err) => ({
    content: [{ type: 'text', text: JSON.stringify({ success: false, error: String(err?.message || err), errorCode: err?.errorCode }, null, 2) }],
    isError: true,
  });

  // Wrap a handler with credential + error guards.
  const handler = (fn, { trading = false } = {}) => async (args) => {
    try {
      if (!hasCredentials(cfg)) {
        throw new Error(
          'Missing credentials. Set CTRADER_CLIENT_ID, CTRADER_CLIENT_SECRET and CTRADER_ACCESS_TOKEN. Run `npm run token` to obtain an access token.',
        );
      }
      if (trading && cfg.readOnly) {
        throw new Error('Trading is disabled (CTRADER_READ_ONLY is set). Unset it to place or modify orders.');
      }
      const data = await fn(args || {});
      return ok({ success: true, ...data });
    } catch (err) {
      return fail(err);
    }
  };

  // --- Status & accounts ---------------------------------------------------

  server.registerTool(
    'ctrader_status',
    {
      title: 'Connection status',
      description: 'Report the cTrader connection, authentication, and selected-account state. Does not require credentials.',
      inputSchema: {},
    },
    async () => ok({ success: true, credentials: hasCredentials(cfg), readOnly: cfg.readOnly, ...session.status() }),
  );

  server.registerTool(
    'ctrader_list_accounts',
    {
      title: 'List trading accounts',
      description: 'List the trading accounts (ctidTraderAccountId) authorised for the configured access token.',
      inputSchema: {},
    },
    handler(async () => await session.listAccounts()),
  );

  server.registerTool(
    'ctrader_select_account',
    {
      title: 'Select trading account',
      description: 'Authorise and select a specific ctidTraderAccountId as the active account for subsequent calls.',
      inputSchema: { accountId: z.string().describe('ctidTraderAccountId to select') },
    },
    handler(async ({ accountId }) => ({ accountId: await session.selectAccount(accountId) })),
  );

  server.registerTool(
    'ctrader_get_account',
    {
      title: 'Get account summary',
      description: 'Get the active account balance, leverage, deposit currency, account type, and access rights.',
      inputSchema: {},
    },
    handler(async () => ({ account: await session.getAccount() })),
  );

  // --- Positions / orders / history ---------------------------------------

  server.registerTool(
    'ctrader_get_positions',
    {
      title: 'Get open positions & pending orders',
      description: 'Return current open positions and pending orders for the active account (reconcile).',
      inputSchema: {},
    },
    handler(async () => await session.getPositionsAndOrders()),
  );

  server.registerTool(
    'ctrader_get_deals',
    {
      title: 'Get historical deals',
      description: 'Return executed deals (fills) for the active account within a time window. Defaults to the last 7 days.',
      inputSchema: {
        fromTimestamp: z.number().int().optional().describe('Unix ms start (default: 7 days ago)'),
        toTimestamp: z.number().int().optional().describe('Unix ms end (default: now)'),
        maxRows: z.number().int().min(1).max(1000).optional().describe('Max deals to return (default 100)'),
      },
    },
    handler(async (a) => await session.getDeals(a)),
  );

  // --- Symbols & market data ----------------------------------------------

  server.registerTool(
    'ctrader_list_symbols',
    {
      title: 'List symbols',
      description: 'List tradable symbols for the active account. Use `filter` to match by name or description.',
      inputSchema: {
        filter: z.string().optional().describe('Case-insensitive substring to match symbol name/description'),
        limit: z.number().int().min(1).max(1000).optional().describe('Max symbols to return (default 100)'),
      },
    },
    handler(async ({ filter, limit }) => await session.listSymbols(filter, limit ?? 100)),
  );

  server.registerTool(
    'ctrader_get_symbol',
    {
      title: 'Get symbol details',
      description: 'Get full details for a symbol (digits, pip position, min/max/step volume, lot size, trading mode, swaps).',
      inputSchema: { symbol: z.string().describe('Symbol name (e.g. "EURUSD") or symbolId') },
    },
    handler(async ({ symbol }) => {
      const light = await session.resolveSymbol(symbol);
      const full = await session.getFullSymbol(light.symbolId);
      return {
        symbol: light.symbolName,
        symbolId: light.symbolId,
        digits: full.digits,
        pipPosition: full.pipPosition,
        lotSize: full.lotSize ? String(full.lotSize) : undefined,
        minVolume: full.minVolume ? String(full.minVolume) : undefined,
        maxVolume: full.maxVolume ? String(full.maxVolume) : undefined,
        stepVolume: full.stepVolume ? String(full.stepVolume) : undefined,
        tradingMode: full.tradingMode,
        enableShortSelling: full.enableShortSelling,
        measurementUnits: full.measurementUnits,
      };
    }),
  );

  server.registerTool(
    'ctrader_get_quote',
    {
      title: 'Get live quote',
      description: 'Subscribe briefly to spot prices and return the latest bid/ask for a symbol.',
      inputSchema: {
        symbol: z.string().describe('Symbol name (e.g. "EURUSD") or symbolId'),
        timeoutMs: z.number().int().min(500).max(30000).optional().describe('Max wait for a tick (default 5000)'),
      },
    },
    handler(async ({ symbol, timeoutMs }) => ({ quote: await session.getQuote(symbol, { timeoutMs: timeoutMs ?? 5000 }) })),
  );

  server.registerTool(
    'ctrader_get_trendbars',
    {
      title: 'Get historical bars (OHLCV)',
      description: 'Fetch historical trend bars (OHLCV) for a symbol at a given period.',
      inputSchema: {
        symbol: z.string().describe('Symbol name (e.g. "EURUSD") or symbolId'),
        period: z.enum(TRENDBAR_PERIODS).optional().describe('Bar period (default M5)'),
        count: z.number().int().min(1).max(2000).optional().describe('Number of bars back from toTimestamp (default 100)'),
        fromTimestamp: z.number().int().optional().describe('Unix ms start (optional)'),
        toTimestamp: z.number().int().optional().describe('Unix ms end (default: now)'),
      },
    },
    handler(async (a) => await session.getTrendbars({ ...a, period: a.period ?? 'M5', count: a.count ?? 100 })),
  );

  // --- Trading -------------------------------------------------------------

  server.registerTool(
    'ctrader_place_market_order',
    {
      title: 'Place market order',
      description: 'Open a MARKET order (BUY/SELL). Volume via `lots` or `volumeUnits`. SL/TP for market orders are set in pips (relative).',
      inputSchema: {
        symbol: z.string().describe('Symbol name or symbolId'),
        side: z.enum(['BUY', 'SELL']).describe('Trade direction'),
        lots: z.number().positive().optional().describe('Volume in lots (uses symbol lot size)'),
        volumeUnits: z.number().positive().optional().describe('Volume in base-asset units (alternative to lots)'),
        stopLossPips: z.number().positive().optional().describe('Stop loss distance in pips'),
        takeProfitPips: z.number().positive().optional().describe('Take profit distance in pips'),
        trailingStopLoss: z.boolean().optional().describe('Make the stop loss trailing'),
        label: z.string().max(100).optional(),
        comment: z.string().max(512).optional(),
      },
    },
    handler(async (a) => ({ result: await session.placeMarketOrder(a) }), { trading: true }),
  );

  server.registerTool(
    'ctrader_place_pending_order',
    {
      title: 'Place pending order',
      description: 'Place a LIMIT, STOP, or STOP_LIMIT order. SL/TP are absolute prices. Set expirationTimestamp for GTD.',
      inputSchema: {
        symbol: z.string().describe('Symbol name or symbolId'),
        side: z.enum(['BUY', 'SELL']).describe('Trade direction'),
        orderType: z.enum(['LIMIT', 'STOP', 'STOP_LIMIT']).describe('Pending order type'),
        lots: z.number().positive().optional().describe('Volume in lots'),
        volumeUnits: z.number().positive().optional().describe('Volume in base-asset units'),
        limitPrice: z.number().positive().optional().describe('Limit price (LIMIT / STOP_LIMIT)'),
        stopPrice: z.number().positive().optional().describe('Stop price (STOP / STOP_LIMIT)'),
        stopLoss: z.number().positive().optional().describe('Absolute stop loss price'),
        takeProfit: z.number().positive().optional().describe('Absolute take profit price'),
        expirationTimestamp: z.number().int().optional().describe('Unix ms expiration (implies GTD)'),
        label: z.string().max(100).optional(),
        comment: z.string().max(512).optional(),
      },
    },
    handler(async (a) => ({ result: await session.placePendingOrder(a) }), { trading: true }),
  );

  server.registerTool(
    'ctrader_modify_position',
    {
      title: 'Modify position SL/TP',
      description: 'Amend the stop loss and/or take profit of an open position (absolute prices).',
      inputSchema: {
        positionId: z.string().describe('Position ID to modify'),
        stopLoss: z.number().positive().optional().describe('New absolute stop loss price'),
        takeProfit: z.number().positive().optional().describe('New absolute take profit price'),
        trailingStopLoss: z.boolean().optional().describe('Enable/disable trailing stop loss'),
      },
    },
    handler(async (a) => ({ result: await session.modifyPosition(a) }), { trading: true }),
  );

  server.registerTool(
    'ctrader_close_position',
    {
      title: 'Close position',
      description: 'Close a position fully, or partially by specifying `lots`/`volumeUnits`.',
      inputSchema: {
        positionId: z.string().describe('Position ID to close'),
        lots: z.number().positive().optional().describe('Partial close volume in lots (omit to close fully)'),
        volumeUnits: z.number().positive().optional().describe('Partial close volume in units (omit to close fully)'),
      },
    },
    handler(async (a) => ({ result: await session.closePosition(a) }), { trading: true }),
  );

  server.registerTool(
    'ctrader_cancel_order',
    {
      title: 'Cancel pending order',
      description: 'Cancel an existing pending order by orderId.',
      inputSchema: { orderId: z.string().describe('Order ID to cancel') },
    },
    handler(async (a) => ({ result: await session.cancelOrder(a) }), { trading: true }),
  );

  server.registerTool(
    'ctrader_amend_order',
    {
      title: 'Amend pending order',
      description: 'Amend a pending order (volume, prices, SL/TP, expiration).',
      inputSchema: {
        orderId: z.string().describe('Order ID to amend'),
        lots: z.number().positive().optional(),
        volumeUnits: z.number().positive().optional(),
        limitPrice: z.number().positive().optional(),
        stopPrice: z.number().positive().optional(),
        stopLoss: z.number().positive().optional(),
        takeProfit: z.number().positive().optional(),
        expirationTimestamp: z.number().int().optional(),
      },
    },
    handler(async (a) => ({ result: await session.amendOrder(a) }), { trading: true }),
  );
}
