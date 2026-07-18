#!/usr/bin/env node
// cTrader MCP server — exposes cTrader Open API market data and trading over a
// Streamable HTTP MCP transport.

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import { loadConfig, hasCredentials } from './config.js';
import { CTraderSession } from './session.js';
import { registerTools } from './tools.js';

// Best-effort load of a local .env file (Node >= 20.12). Real env vars win.
try {
  process.loadEnvFile?.();
} catch {
  /* no .env present — fine */
}

const cfg = loadConfig();
// A single shared cTrader session (one upstream TLS connection) backs all MCP sessions.
const session = new CTraderSession(cfg);

function createMcpServer() {
  const server = new McpServer(
    { name: 'ctrader-mcp', version: '0.1.0' },
    {
      instructions:
        'cTrader Open API bridge. Start with ctrader_status; use ctrader_list_accounts / ctrader_select_account if no account is preselected. ' +
        'Market data: ctrader_list_symbols, ctrader_get_symbol, ctrader_get_quote, ctrader_get_trendbars. ' +
        'Account: ctrader_get_account, ctrader_get_positions, ctrader_get_deals. ' +
        'Trading: ctrader_place_market_order, ctrader_place_pending_order, ctrader_modify_position, ctrader_close_position, ctrader_cancel_order, ctrader_amend_order. ' +
        'Volumes accept lots or base-asset units; market-order SL/TP are in pips, pending-order SL/TP are absolute prices.',
    },
  );
  registerTools(server, session, cfg);
  return server;
}

// sessionId -> { transport, server }
const sessions = new Map();

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : undefined);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isMcpPath(pathname) {
  return pathname === cfg.mcpPath || pathname === `${cfg.mcpPath}/`;
}

function jsonError(res, status, message, id = null) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id }));
}

const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // Lightweight health endpoint.
  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', credentials: hasCredentials(cfg), ...session.status() }));
    return;
  }

  if (!isMcpPath(url.pathname)) {
    jsonError(res, 404, `Not found. MCP endpoint is ${cfg.mcpPath}`);
    return;
  }

  const sessionId = req.headers['mcp-session-id'];

  try {
    if (req.method === 'POST') {
      const body = await readBody(req);
      let entry = sessionId ? sessions.get(sessionId) : undefined;

      if (!entry && isInitializeRequest(body)) {
        // New session.
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => sessions.set(sid, entry),
        });
        const server = createMcpServer();
        entry = { transport, server };
        transport.onclose = () => {
          if (transport.sessionId) sessions.delete(transport.sessionId);
        };
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (!entry) {
        jsonError(res, 400, 'No valid session. Send an initialize request first.', body?.id ?? null);
        return;
      }
      await entry.transport.handleRequest(req, res, body);
      return;
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      const entry = sessionId ? sessions.get(sessionId) : undefined;
      if (!entry) {
        jsonError(res, 400, 'Unknown or missing session id');
        return;
      }
      await entry.transport.handleRequest(req, res);
      return;
    }

    jsonError(res, 405, `Method ${req.method} not allowed`);
  } catch (err) {
    if (!res.headersSent) jsonError(res, 500, `Internal error: ${err.message}`);
  }
});

httpServer.listen(cfg.mcpPort, cfg.mcpHost, () => {
  const base = `http://${cfg.mcpHost}:${cfg.mcpPort}${cfg.mcpPath}`;
  process.stderr.write(`[ctrader-mcp] listening on ${base} (env=${cfg.environment}, endpoint=${cfg.host}:${cfg.port})\n`);
  if (!hasCredentials(cfg)) {
    process.stderr.write('[ctrader-mcp] WARNING: credentials not set — data/trading tools will error until configured.\n');
  }
  if (cfg.readOnly) {
    process.stderr.write('[ctrader-mcp] read-only mode: order-executing tools are disabled.\n');
  }
});

function shutdown() {
  process.stderr.write('[ctrader-mcp] shutting down\n');
  session.close();
  for (const { transport } of sessions.values()) {
    try {
      transport.close?.();
    } catch {
      /* ignore */
    }
  }
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
