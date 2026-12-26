// One stdio connection per client. Credentials never come from tool arguments.
import { once } from 'node:events';
import { createTransport, endpoint } from './transport.mjs';

export { endpoint };
export const tools = Object.freeze(['search_web_pages', 'fetch_page_content', 'get_billing', 'batch_search']);
const maxRequest = 160_000;
const maxResponse = 32 * 1024 * 1024;
const validId = value => typeof value === 'string' || Number.isSafeInteger(value);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function readResponse(response) {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    await response.body?.cancel();
    throw new Error('Invalid content type');
  }
  let bytes = 0;
  const parts = [];
  for await (const part of response.body) {
    bytes += part.length;
    if (bytes > maxResponse) throw new Error('Response too large');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts, bytes).toString('utf8'));
}

export function createBridge(token, request) {
  if (!/^kr_[A-Za-z0-9_-]{20,280}$/.test(token ?? '')) throw new Error('Missing KeSearch API key');
  const transport = request ? { post:request } : createTransport();
  const pending = new Map();
  let protocol;
  async function dispatch(message) {
    const id = validId(message?.id) ? message.id : null;
    if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return failure(id, -32600, 'Invalid JSON-RPC request');
    }
    const { method, params } = message;
    if (id === null) {
      if ('id' in message || !method.startsWith('notifications/')) return failure(null, -32600, 'Invalid id');
      if (method === 'notifications/cancelled') pending.get(params?.requestId)?.abort();
      // KeSearch is stateless. It does not require initialized acknowledgments or progress notifications.
      return;
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (!['initialize','tools/list','tools/call'].includes(method)) return failure(id, -32601, 'Method not found');
    if (method === 'tools/call' && !tools.includes(params?.name)) return failure(id, -32602, 'Unknown tool');
    if (pending.has(id)) return failure(id, -32600, 'Duplicate request id');
    if (pending.size >= 64) return failure(id, -32000, 'Too many requests in flight');
    const body = JSON.stringify(message);
    if (Buffer.byteLength(body) > maxRequest) return failure(id, -32602, 'Request too large');
    const abort = new AbortController();
    pending.set(id, abort);
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + token
      };
      if (protocol) headers['MCP-Protocol-Version'] = protocol;
      // One request only. A timeout does not imply that the server did not bill a search.
      const res = await transport.post(endpoint, {
        method: 'POST', redirect: 'error', headers, body,
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)])
      });
      if (!res.ok) {
        await res.body?.cancel();
        const hint = res.status === 401 ? 'Check KEENRELAY_TOKEN.' :
          res.status === 429 ? 'Rate limit reached.' : 'Check the service status.';
        return failure(id, -32000, 'KeSearch HTTP ' + res.status + '. ' + hint);
      }
      const reply = await readResponse(res);
      if (reply?.jsonrpc !== '2.0' || reply.id !== id || object(reply.result) === object(reply.error)) {
        return failure(id, -32603, 'Invalid response from KeSearch');
      }
      if (method === 'initialize' && /^\d{4}-\d{2}-\d{2}$/.test(reply.result?.protocolVersion)) {
        protocol = reply.result.protocolVersion;
      }
      if (method === 'tools/list' && Array.isArray(reply.result?.tools)) {
        reply.result.tools = reply.result.tools.filter(tool => tools.includes(tool?.name));
      }
      return reply;
    } catch {
      if (!abort.signal.aborted) return failure(id, -32000, 'KeSearch request failed. Check connectivity before retrying.');
    } finally {
      pending.delete(id);
    }
  }
  dispatch.close = () => transport.close?.();
  return dispatch;
}

export async function serve(input, output, dispatch) {
  const tasks = new Set();
  let writes = Promise.resolve();
  const write = value => {
    if (!value) return;
    writes = writes.then(async () => {
      if (!output.write(JSON.stringify(value) + '\n')) await once(output, 'drain');
    });
    return writes;
  };
  let line = '', overflow = false;
  input.setEncoding('utf8');
  for await (const chunk of input) {
    const lines = chunk.split('\n');
    for (const [index, part] of lines.entries()) {
      if (!overflow) {
        if (line.length + part.length > maxRequest) overflow = true;
        else line += part;
      }
      if (index === lines.length - 1) break;
      const raw = line, oversized = overflow;
      line = '';
      overflow = false;
      if (oversized || Buffer.byteLength(raw) > maxRequest) {
        await write(failure(null, -32600, 'Request too large'));
        continue;
      }
      if (!raw.trim()) continue;
      let value;
      try { value = JSON.parse(raw); }
      catch { await write(failure(null, -32700, 'Invalid JSON')); continue; }
      const task = dispatch(value).then(write);
      tasks.add(task);
      task.then(() => tasks.delete(task), () => tasks.delete(task));
      if (tasks.size >= 128) await Promise.race(tasks);
    }
  }
  await Promise.all(tasks);
  await writes;
}
