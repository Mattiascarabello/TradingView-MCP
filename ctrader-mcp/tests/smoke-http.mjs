// Manual end-to-end smoke test: boots the MCP server as a child process and
// drives it with a real MCP client over Streamable HTTP.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const PORT = 9899;
const child = spawn(process.execPath, ['src/server.js'], {
  env: { ...process.env, CTRADER_MCP_PORT: String(PORT), CTRADER_READ_ONLY: '1' },
  stdio: ['ignore', 'inherit', 'inherit'],
});

let failed = false;
try {
  await sleep(700);
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`));
  const client = new Client({ name: 'smoke', version: '1.0.0' });
  await client.connect(transport);

  const tools = await client.listTools();
  console.log(`\nTOOLS (${tools.tools.length}):`);
  for (const t of tools.tools) console.log(`  - ${t.name}: ${t.title || ''}`);

  const expected = [
    'ctrader_status', 'ctrader_list_accounts', 'ctrader_select_account', 'ctrader_get_account',
    'ctrader_get_positions', 'ctrader_get_deals', 'ctrader_list_symbols', 'ctrader_get_symbol',
    'ctrader_get_quote', 'ctrader_get_trendbars', 'ctrader_place_market_order',
    'ctrader_place_pending_order', 'ctrader_modify_position', 'ctrader_close_position',
    'ctrader_cancel_order', 'ctrader_amend_order',
  ];
  const names = new Set(tools.tools.map((t) => t.name));
  const missing = expected.filter((n) => !names.has(n));
  if (missing.length) throw new Error(`Missing tools: ${missing.join(', ')}`);

  const status = await client.callTool({ name: 'ctrader_status', arguments: {} });
  console.log('\nctrader_status ->', status.content[0].text);

  // Trading tool must be blocked in read-only mode (still returns a structured error, not a crash).
  const blocked = await client.callTool({ name: 'ctrader_close_position', arguments: { positionId: '1' } });
  console.log('\nctrader_close_position (read-only) ->', blocked.content[0].text);
  if (!blocked.isError) throw new Error('Expected read-only trading tool to error');

  // A data tool without credentials should also return a structured error.
  const noCreds = await client.callTool({ name: 'ctrader_get_account', arguments: {} });
  console.log('\nctrader_get_account (no creds) ->', noCreds.content[0].text);
  if (!noCreds.isError) throw new Error('Expected missing-credentials error');

  await client.close();
  console.log('\nSMOKE TEST PASSED');
} catch (err) {
  failed = true;
  console.error('\nSMOKE TEST FAILED:', err);
} finally {
  child.kill('SIGTERM');
  await sleep(200);
  process.exit(failed ? 1 : 0);
}
