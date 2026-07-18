// Configuration for the cTrader MCP server, sourced from environment variables.
//
// Required for a live connection:
//   CTRADER_CLIENT_ID       — Open API application Client ID
//   CTRADER_CLIENT_SECRET   — Open API application Client Secret
//   CTRADER_ACCESS_TOKEN    — OAuth2 access token with the "trading" scope
// Optional:
//   CTRADER_ACCOUNT_ID      — ctidTraderAccountId to auto-select on connect
//   CTRADER_ENV             — "demo" (default) or "live"
//   CTRADER_HOST            — override endpoint host
//   CTRADER_PORT            — override endpoint port (default 5035)
//   CTRADER_MCP_HOST        — HTTP bind host for the MCP server (default 127.0.0.1)
//   CTRADER_MCP_PORT        — HTTP port for the MCP server (default 9876)
//   CTRADER_MCP_PATH        — HTTP path for the MCP endpoint (default /mcp)

const ENDPOINTS = {
  demo: { host: 'demo.ctraderapi.com', port: 5035 },
  live: { host: 'live.ctraderapi.com', port: 5035 },
};

function bool(v, dflt) {
  if (v === undefined || v === '') return dflt;
  return /^(1|true|yes|on)$/i.test(v);
}

export function loadConfig(env = process.env) {
  const environment = (env.CTRADER_ENV || 'demo').toLowerCase() === 'live' ? 'live' : 'demo';
  const endpoint = ENDPOINTS[environment];

  return {
    environment,
    host: env.CTRADER_HOST || endpoint.host,
    port: Number(env.CTRADER_PORT || endpoint.port),
    clientId: env.CTRADER_CLIENT_ID || '',
    clientSecret: env.CTRADER_CLIENT_SECRET || '',
    accessToken: env.CTRADER_ACCESS_TOKEN || '',
    accountId: env.CTRADER_ACCOUNT_ID ? String(env.CTRADER_ACCOUNT_ID) : '',
    // MCP HTTP transport
    mcpHost: env.CTRADER_MCP_HOST || '127.0.0.1',
    mcpPort: Number(env.CTRADER_MCP_PORT || 9876),
    mcpPath: env.CTRADER_MCP_PATH || '/mcp',
    // Behaviour
    heartbeatMs: Number(env.CTRADER_HEARTBEAT_MS || 10000),
    connectTimeoutMs: Number(env.CTRADER_CONNECT_TIMEOUT_MS || 15000),
    requestTimeoutMs: Number(env.CTRADER_REQUEST_TIMEOUT_MS || 15000),
    autoReconnect: bool(env.CTRADER_AUTO_RECONNECT, true),
    // When true, order-executing tools are blocked (market data + reads only).
    readOnly: bool(env.CTRADER_READ_ONLY, false),
  };
}

export function hasCredentials(cfg) {
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.accessToken);
}
