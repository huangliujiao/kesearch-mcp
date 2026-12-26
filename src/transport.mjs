import { Agent, request } from 'node:https';
import { pipeline, Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip } from 'node:zlib';

export const endpoint = 'https://search.closeapi.shop/mcp';

// Private to one stdio process. Retain warm sockets across tool calls without
// sending MCP pings, keeping a process alive after EOF, or retrying a POST.
export function createTransport() {
  // Do not bypass the runtime's proxy configuration.
  const proxyMode = process.env.NODE_USE_ENV_PROXY === '1' ||
      process.execArgv.includes('--use-env-proxy') ||
      process.env.NODE_OPTIONS?.includes('--use-env-proxy');
  const agent = proxyMode ? null : new Agent({
    keepAlive: true, keepAliveMsecs: 60_000, timeout: 90_000,
    maxSockets: 64, maxFreeSockets: 4, scheduling: 'lifo'
  });
  function post(url, options) {
    if (url !== endpoint) throw new Error('Unexpected MCP endpoint');
    if (proxyMode) return fetch(endpoint, {...options, method:'POST', redirect:'error'});
    const { headers, body, signal } = options;
    return new Promise((resolve, reject) => {
      const req = request(endpoint, {
        agent, method: 'POST', signal, timeout: 120_000,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body), 'Accept-Encoding': 'br, gzip' }
      }, res => {
        const status = res.statusCode;
        const type = res.headers['content-type'] ?? '';
        // Never follow a redirect or relay a remote error body.
        if (status !== 200 || !type.toLowerCase().startsWith('application/json')) {
          res.destroy();
          if (status >= 400 && status <= 599) resolve(new Response(null, {status}));
          else reject(new Error('Unexpected MCP response'));
          return;
        }
        const coding = (res.headers['content-encoding'] ?? 'identity').toLowerCase();
        if (!['br', 'gzip', 'identity'].includes(coding)) {
          res.destroy();
          reject(new Error('Unsupported content encoding'));
          return;
        }
        const stream = coding === 'identity' ? res :
          pipeline(res, coding === 'br' ? createBrotliDecompress() : createGunzip(), () => {});
        // The bridge enforces its size limit on the decompressed stream.
        resolve(new Response(Readable.toWeb(stream), {headers: {'content-type':'application/json'}}));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  return { post, close: () => agent?.destroy() };
}
