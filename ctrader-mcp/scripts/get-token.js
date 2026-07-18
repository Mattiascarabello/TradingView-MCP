#!/usr/bin/env node
// Interactive OAuth2 helper for obtaining a cTrader Open API access token.
//
// cTrader uses the standard OAuth2 authorization-code flow:
//   1. Open the authorization URL, log in, and approve the "trading" scope.
//   2. cTrader redirects to your redirect URI with `?code=...`.
//   3. Exchange that code (below) for an access_token + refresh_token.
//
// Usage:
//   CTRADER_CLIENT_ID=... CTRADER_CLIENT_SECRET=... node scripts/get-token.js
//   (optionally CTRADER_REDIRECT_URI=..., default http://localhost/)
//
// Docs: https://help.ctrader.com/open-api/account-authentication/

import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const AUTH_BASE = 'https://openapi.ctrader.com/apps/auth';
const TOKEN_BASE = 'https://openapi.ctrader.com/apps/token';

const clientId = process.env.CTRADER_CLIENT_ID;
const clientSecret = process.env.CTRADER_CLIENT_SECRET;
const redirectUri = process.env.CTRADER_REDIRECT_URI || 'http://localhost/';
const scope = process.env.CTRADER_SCOPE || 'trading';

if (!clientId || !clientSecret) {
  console.error('Set CTRADER_CLIENT_ID and CTRADER_CLIENT_SECRET in the environment first.');
  process.exit(1);
}

const authUrl = `${AUTH_BASE}?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(
  redirectUri,
)}&scope=${encodeURIComponent(scope)}`;

console.log('\n1) Open this URL in a browser, sign in, and approve access:\n');
console.log(`   ${authUrl}\n`);
console.log(`2) You will be redirected to ${redirectUri}?code=XXXX (the page may fail to load — that is fine).`);
console.log('   Copy the `code` query parameter from the address bar.\n');

const rl = readline.createInterface({ input: stdin, output: stdout });
const code = (await rl.question('Paste the authorization code: ')).trim();
rl.close();

if (!code) {
  console.error('No code provided.');
  process.exit(1);
}

const params = new URLSearchParams({
  grant_type: 'authorization_code',
  code,
  redirect_uri: redirectUri,
  client_id: clientId,
  client_secret: clientSecret,
});

const resp = await fetch(`${TOKEN_BASE}?${params.toString()}`, { method: 'POST' });
const text = await resp.text();
let data;
try {
  data = JSON.parse(text);
} catch {
  console.error(`Token endpoint returned non-JSON (HTTP ${resp.status}):\n${text}`);
  process.exit(1);
}

if (data.errorCode || data.error) {
  console.error('Token exchange failed:', JSON.stringify(data, null, 2));
  process.exit(1);
}

console.log('\n✅ Success! Add this to your environment:\n');
console.log(`   CTRADER_ACCESS_TOKEN=${data.accessToken || data.access_token}`);
if (data.refreshToken || data.refresh_token) {
  console.log(`   # refresh token (store securely): ${data.refreshToken || data.refresh_token}`);
}
if (data.expiresIn || data.expires_in) {
  console.log(`   # expires in ${data.expiresIn || data.expires_in} seconds`);
}
console.log('');
