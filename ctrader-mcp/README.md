# cTrader MCP

An [MCP](https://modelcontextprotocol.io) server for the **cTrader Open API**. It connects to cTrader over the native Protocol Buffers / TLS interface and exposes market data, account information, and **full trade execution** as MCP tools — so an AI agent can read your account and place, modify, and close orders on a cTrader (demo or live) account.

```
MCP client ⇄ HTTP (Streamable) ⇄ ctrader-mcp ⇄ TLS+protobuf ⇄ cTrader Open API (demo/live)
```

> ⚠️ **This can place real trades.** By default it targets the **demo** environment. Point it at `live` only when you understand the risk, and use `CTRADER_READ_ONLY=1` if you want market data without any order execution.

## Features

- **Native Open API** — protobuf messages over a length-prefixed TLS socket, with the official Spotware `.proto` definitions, heartbeats, and request/response correlation.
- **Full trading** — market and pending (limit/stop/stop-limit) orders, SL/TP, position modify/close (full or partial), order cancel/amend.
- **Market data** — symbol list/details, live quotes, historical OHLCV trend bars.
- **Account data** — balance/leverage, open positions, pending orders, deal history.
- **Correct units** — prices, pips, lots/volume, and money are converted to human-friendly values using each symbol's digits, pip position, lot size, and `moneyDigits`.
- **Streamable HTTP transport** — serves on `http://127.0.0.1:9876/mcp` by default.

## Prerequisites

1. **A cTrader account** (demo is free) with a broker that supports the Open API.
2. **An Open API application.** Create one at <https://openapi.ctrader.com/> → *Applications*. You get a **Client ID** and **Client Secret**, and you configure a **redirect URI**.
3. **An access token** with the `trading` scope (see below).

## Setup

```bash
cd ctrader-mcp
npm install
cp .env.example .env      # then fill in your credentials
```

### Get an access token

The Open API uses OAuth2. Run the helper:

```bash
CTRADER_CLIENT_ID=xxx CTRADER_CLIENT_SECRET=yyy npm run token
```

It prints an authorization URL — open it, sign in, approve the `trading` scope, then copy the `code` from the redirect URL back into the prompt. It exchanges the code and prints your `CTRADER_ACCESS_TOKEN`. Put that in `.env`.

### Configure `.env`

| Variable | Required | Default | Description |
|---|---|---|---|
| `CTRADER_CLIENT_ID` | ✅ | — | Open API application Client ID |
| `CTRADER_CLIENT_SECRET` | ✅ | — | Open API application Client Secret |
| `CTRADER_ACCESS_TOKEN` | ✅ | — | OAuth2 access token (`trading` scope) |
| `CTRADER_ACCOUNT_ID` | | first match | `ctidTraderAccountId` to auto-select |
| `CTRADER_ENV` | | `demo` | `demo` or `live` |
| `CTRADER_READ_ONLY` | | `0` | `1` disables all order-executing tools |
| `CTRADER_MCP_HOST` / `CTRADER_MCP_PORT` / `CTRADER_MCP_PATH` | | `127.0.0.1` / `9876` / `/mcp` | HTTP bind for the MCP endpoint |
| `CTRADER_HOST` / `CTRADER_PORT` | | per-env | Override the cTrader endpoint |
| `CTRADER_CONNECT_TIMEOUT_MS` / `CTRADER_REQUEST_TIMEOUT_MS` / `CTRADER_HEARTBEAT_MS` | | 15000 / 15000 / 10000 | Timeouts |

> **Network note:** the Open API endpoint is a raw TLS/TCP socket on port **5035** (`demo.ctraderapi.com` / `live.ctraderapi.com`). The host running this server must be allowed to make outbound TCP connections on that port.

## Run

```bash
npm start
# [ctrader-mcp] listening on http://127.0.0.1:9876/mcp (env=demo, endpoint=demo.ctraderapi.com:5035)
```

Health check: `curl http://127.0.0.1:9876/health`

### Connect an MCP client

```json
{
  "mcpServers": {
    "ctrader": {
      "type": "http",
      "url": "http://127.0.0.1:9876/mcp/"
    }
  }
}
```

## Tools

| Tool | Purpose |
|---|---|
| `ctrader_status` | Connection / auth / selected-account state (no credentials needed) |
| `ctrader_list_accounts` | Accounts authorised for the access token |
| `ctrader_select_account` | Authorise & select a `ctidTraderAccountId` |
| `ctrader_get_account` | Balance, leverage, currency, account type, access rights |
| `ctrader_get_positions` | Open positions + pending orders |
| `ctrader_get_deals` | Executed deals (fills) in a time window |
| `ctrader_list_symbols` | Tradable symbols (filterable) |
| `ctrader_get_symbol` | Full symbol details (digits, pip position, volume limits, lot size) |
| `ctrader_get_quote` | Latest bid/ask (brief spot subscription) |
| `ctrader_get_trendbars` | Historical OHLCV bars |
| `ctrader_place_market_order` | Market BUY/SELL, optional SL/TP in **pips** |
| `ctrader_place_pending_order` | LIMIT / STOP / STOP_LIMIT, SL/TP as **absolute prices** |
| `ctrader_modify_position` | Amend a position's SL/TP (absolute prices) |
| `ctrader_close_position` | Close fully or partially (`lots` / `volumeUnits`) |
| `ctrader_cancel_order` | Cancel a pending order |
| `ctrader_amend_order` | Amend a pending order (volume, prices, SL/TP, expiry) |

### Units & conventions

- **Volume** — pass `lots` (converted via the symbol's lot size) or `volumeUnits` (base-asset units).
- **Market-order SL/TP** — given in **pips** (`stopLossPips` / `takeProfitPips`). The Open API does not accept absolute SL/TP on market orders, so these are sent as *relative* distances.
- **Pending-order & modify SL/TP** — given as **absolute prices** (`stopLoss` / `takeProfit`).
- **Prices** returned by the server are already scaled to real values and rounded to the symbol's digits.

## Development

```bash
npm test          # unit tests: protocol encode/decode/framing + unit scaling
npm run test:smoke # boots the server and drives it with a real MCP client over HTTP
```

The protocol, framing, unit-conversion, and MCP transport layers are covered by offline tests. Live auth/trading requires real credentials and outbound access to port 5035.

## Project layout

```
proto/                 Official Spotware Open API .proto definitions
src/config.js          Env-driven configuration
src/protocol.js        protobufjs loader, payloadType map, ProtoMessage framing
src/client.js          TLS socket, request/response correlation, heartbeats, events
src/scaling.js         Pure price/pip/volume/money conversions
src/session.js         Auth flow, symbol cache, semantic operations
src/tools.js           MCP tool definitions (zod schemas)
src/server.js          Streamable HTTP MCP server
scripts/get-token.js   OAuth2 access-token helper
```

## Disclaimer

Not affiliated with or endorsed by Spotware Systems Ltd. "cTrader" is a trademark of its respective owner. Trading involves substantial risk of loss. Use at your own risk, test on a demo account first, and review every action an automated agent takes on your behalf.
