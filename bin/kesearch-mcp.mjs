#!/usr/bin/env node
import { createBridge, serve, tools } from '../src/bridge.mjs';

const version = '1.2.0';
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--version') return console.log(version);
  if (args.length === 1 && args[0] === '--help') {
    return console.log('kesearch-mcp [--check | --version]\nSet KEENRELAY_TOKEN in the client environment. Never pass a key as an argument.');
  }
  if (args.length && (args.length !== 1 || args[0] !== '--check')) {
    console.error('Unsupported option. Use --help.');
    process.exitCode = 2;
    return;
  }
  let dispatch;
  try { dispatch = createBridge(process.env.KEENRELAY_TOKEN); }
  catch {
    console.error('Set KEENRELAY_TOKEN to your personal KeSearch API key.');
    process.exitCode = 2;
    return;
  }
  try {
    if (!args.length) return await serve(process.stdin, process.stdout, dispatch);
    await check(dispatch);
  } finally {
    dispatch.close();
  }
}
async function check(dispatch) {
  const call = (id, method, params) => dispatch({ jsonrpc: '2.0', id, method, params });
  const init = await call(1, 'initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'kesearch-mcp', version }
  });
  if (!init.result?.serverInfo) throw new Error();
  const list = (await call(2, 'tools/list', {})).result?.tools ?? [];
  if (!tools.every(name => list.some(t => t.name === name))) throw new Error();
  const reply = (await call(3, 'tools/call', { name: 'get_billing', arguments: {} })).result;
  if (reply?.isError || !JSON.parse(reply.content[0].text).account?.balance) throw new Error();
  console.log('KeSearch MCP OK · ' + tools.join(', ') + ' · quota check passed');
}
main().catch(() => {
  console.error('KeSearch MCP failed. Check connectivity, API key and hosted tool availability.');
  process.exitCode = 1;
});
