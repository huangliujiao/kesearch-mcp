import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { once } from 'node:events';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { createBridge } from '../src/bridge.mjs';
import { createTransport } from '../src/transport.mjs';

const fake = 'kr_' + 'SYNTHETIC'.repeat(4);
const msg = id => ({ jsonrpc:'2.0', id, method:'tools/call',
  params:{name:'get_billing',arguments:{}} });

async function fixture(t, respond) {
  const original=process.env.NODE_USE_ENV_PROXY;
  delete process.env.NODE_USE_ENV_PROXY;
  t.after(()=>{ if (original!==undefined) process.env.NODE_USE_ENV_PROXY=original; });
  const requests = [], sockets = [];
  const server = http.createServer(async (req,res) => {
    const bytes = [];
    for await (const chunk of req) bytes.push(chunk);
    const body = JSON.parse(Buffer.concat(bytes).toString());
    requests.push({body, headers:req.headers});
    res.setHeader('Content-Type','application/json');
    const text = JSON.stringify({jsonrpc:'2.0',id:body.id,result:{ok:true}});
    if (respond) respond(body.id, res, text);
    else res.end(text);
  });
  server.keepAliveTimeout = 25_000;
  server.on('connection', s=>sockets.push(s));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  // Use the production HTTP agent and a synthetic key; replace only the dial.
  t.mock.method(https.Agent.prototype,'createConnection',function() {
    return net.connect({host:'127.0.0.1',port});
  });
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('No external network')});
  const bridge=createBridge(fake);
  t.after(()=>{bridge.close();server.closeAllConnections();server.close()});
  return {bridge,sockets,requests};
}

test('pool is scoped to one bridge, survives an idle gap, no heartbeats, closes on exit',{timeout:15000},async t=>{
  const {bridge,sockets,requests}=await fixture(t);
  assert.ok((await bridge(msg(1))).result.ok);
  await delay(6100);
  assert.equal(requests.length,1);
  assert.ok((await bridge(msg(2))).result.ok);
  assert.equal(sockets.length,1);
  assert.equal(requests.length,2);
  for (const request of requests) assert.equal(request.headers.authorization,'Bearer '+fake);
  const other=createBridge(fake);
  try {
    assert.ok((await other(msg(3))).result.ok);
    assert.equal(sockets.length,2);
  } finally {other.close()}
  const closed=once(sockets[0],'close');
  bridge.close();
  await closed;
});

test('identity, gzip and brotli are decoded, bad encodings fail closed',async t=>{
  const {bridge,requests}=await fixture(t,(id,res,body)=>{
    const enc=['identity','gzip','br','unsupported','gzip'][id];
    res.setHeader('Content-Encoding',enc);
    res.end(id===1?gzipSync(body):id===2?brotliCompressSync(body):body);
  });
  for(const id of [0,1,2]) assert.equal((await bridge(msg(id))).result.ok,true);
  for(const id of [3,4]) assert.equal((await bridge(msg(id))).error.code,-32000);
  assert.equal(requests.length,5);
});

test('does not follow redirects, retry a lost response or expose the remote error',async t=>{
  const {bridge,requests}=await fixture(t,(id,res,body)=>{
    if(id===1) {res.writeHead(307,{Location:'/do-not-follow'});res.end(fake)}
    if(id===2) {res.writeHead(401);res.end(fake)}
    if(id===3) res.destroy();
    if(id===4) res.end(body);
  });
  for(const id of [1,2,3]){
    const r=await bridge(msg(id));
    assert.equal(r.error.code,-32000);
    if(id===2) assert.match(r.error.message,/401/);
    assert.ok(!JSON.stringify(r).includes(fake));
  }
  assert.ok((await bridge(msg(4))).result.ok);
  assert.deepEqual(requests.map(r=>r.body.id),[1,2,3,4]);
  const tx=createTransport();
  try { assert.throws(()=>tx.post('https://example.org/',{}), /endpoint/); }
  finally { tx.close(); }
});

test('cancelling a request leaves a concurrent call intact',{timeout:5000},async t=>{
  let notify;
  const ready=new Promise(resolve=>{notify=resolve});
  const {bridge,requests}=await fixture(t,(id,res,body)=>{
    if(id===1) notify();
    else res.end(body);
  });
  const pending=bridge(msg(1));
  await ready;
  const second=bridge(msg(2));
  await bridge({jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:1}});
  assert.equal(await pending,undefined);
  assert.ok((await second).result.ok);
  assert.equal(requests.length,2);
});

test('honors Node proxy mode and still pins the destination and rejects redirects',async t=>{
  const original=process.env.NODE_USE_ENV_PROXY;
  process.env.NODE_USE_ENV_PROXY='1';
  t.after(()=>{
    if(original===undefined) delete process.env.NODE_USE_ENV_PROXY;
    else process.env.NODE_USE_ENV_PROXY=original;
  });
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://search.closeapi.shop/mcp');
    assert.equal(options.redirect,'error');
    return Response.json({jsonrpc:'2.0',id:1,result:{}});
  });
  const transport=createTransport();
  assert.throws(()=>transport.post('https://example.org/',{}), /endpoint/);
  const run=createBridge(fake);
  assert.deepEqual((await run(msg(1))).result,{});
  assert.equal(mock.mock.callCount(),1);
  run.close();
});
