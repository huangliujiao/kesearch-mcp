import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { createBridge, endpoint, serve, tools } from '../src/bridge.mjs';

const fakeKey = 'kr_' + 'SYNTHETIC'.repeat(4);
const msg = (id, method, params = {}) => ({jsonrpc:'2.0', id, method, params});
const call = (name, args = {}, id = 1) => msg(id, 'tools/call', { name, arguments:args });
const reply = (id,result) => Response.json({jsonrpc:'2.0', id, result});

test('no arguments or fallback destination for credentials', () => {
  assert.throws(() => createBridge(''));
  assert.throws(() => createBridge('wrong'));
  const p = spawnSync(process.execPath, ['bin/kesearch-mcp.mjs', fakeKey], {encoding:'utf8',env:{}});
  assert.equal(p.status, 2);
  assert.equal(p.stdout, '');
  assert.ok(!p.stderr.includes(fakeKey));
});

test('initialization, upstream instructions and live tools are preserved', async () => {
  const run=createBridge(fakeKey,async (url,options) => {
    assert.equal(url,'https://search.closeapi.shop/mcp');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization, 'Bearer '+fakeKey);
    assert.ok(!options.body.includes(fakeKey));
    const {id,method}=JSON.parse(options.body);
    if(method==='initialize')return reply(id,{instructions:'official context',protocolVersion:'2025-06-18'});
    assert.equal(options.headers['MCP-Protocol-Version'],'2025-06-18');
    return reply(id,{tools:[...tools,'unknown'].map(name=>({name}))});
  });
  const init=await run(msg(0,'initialize'));
  assert.equal(init.result.instructions,'official context');
  assert.deepEqual((await run(msg('list','tools/list'))).result.tools.map(t=>t.name),tools);
  assert.deepEqual((await run(msg(2,'ping'))).result,{});
  assert.equal(await run({jsonrpc:'2.0',method:'notifications/initialized'}),undefined);
});

test('all four calls keep arguments, response metadata and ids', async () => {
  const calls=[];
  const run=createBridge(fakeKey,async (url,{body})=>{
    const m=JSON.parse(body);
    calls.push(m);
    return reply(m.id,{content:[{type:'text',text:'answer'}],_meta:{test:1}});
  });
  const messages=[
    call('search_web_pages',{query:'文档',objective:'Find primary sources. Prefer the manual.'}),
    call('fetch_page_content',{urls:['https://example.org'],session_id:'task1'}),
    call('get_billing'),
    call('batch_search',{queries:['a','b'],session_id:'task1'})
  ];
  for (const m of messages) assert.equal((await run(m)).result._meta.test,1);
  assert.deepEqual(calls,messages);
  assert.equal((await run(call('other'))).error.code,-32602);
  assert.equal(calls.length,4);
});

test('no request replays, no credential or upstream error body in diagnostics',async()=>{
  let count=0;
  const run=createBridge(fakeKey,async()=>{count++;return new Response(fakeKey,{status:429});});
  const result=await run(call('batch_search'));
  assert.match(result.error.message,/429/);
  assert.ok(!JSON.stringify(result).includes(fakeKey));
  assert.equal(count,1);
  const broken=createBridge(fakeKey,async()=>{throw Error(fakeKey);});
  assert.ok(!JSON.stringify(await broken(call('get_billing'))).includes(fakeKey));
  assert.equal((await createBridge(fakeKey,async()=>reply(123,{}))(call('get_billing'))).error.code,-32603);
});

test('duplicate and cancelled requests never cause extra work',async()=>{
  let count=0;
  const run=createBridge(fakeKey,async (_,opts)=>new Promise((resolve,reject)=>{
    count++;
    opts.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
  }));
  const pending=run(call('get_billing'));
  assert.equal((await run(call('get_billing'))).error.code,-32600);
  await run({jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:1}});
  assert.equal(await pending,undefined);
  assert.equal(count,1);
});

test('stdio framing handles fragmented UTF-8, oversized and malformed lines',async()=>{
  const chunks=[];
  const writer=new Writable({write(data,enc,done){chunks.push(data.toString());done();}});
  const line=JSON.stringify(msg('测试','ping'));
  const bytes=Buffer.from(line+'\r\n{bad}\n'+'x'.repeat(160001)+'\n'+line+'\n');
  const pos=bytes.indexOf('测')+1;
  await serve(Readable.from([bytes.subarray(0,pos),bytes.subarray(pos)]),writer,createBridge(fakeKey));
  const replies=chunks.map(x=>JSON.parse(x));
  assert.equal(replies.length,4);
  assert.equal(replies.filter(x=>x.id==='测试').length,2);
  assert.deepEqual(replies.filter(x=>x.error).map(x=>x.error.code),[-32700,-32600]);
});

test('remote API URL is constant',()=>assert.equal(endpoint,'https://search.closeapi.shop/mcp'));

test('each query, follow-up and batch reaches the server unchanged exactly once', async () => {
  const sent=[];
  const run=createBridge(fakeKey, async (_,options)=>{
    const m=JSON.parse(options.body);
    sent.push(m);
    return reply(m.id,{content:[{type:'text',text:'evidence'}]});
  });
  const args={objective:'Verify the workspace keys. Prefer the project reference.',
    mode:'pro',max_results:10,snippet_max_length:800,output_format:'json'};
  const requests=[
    call('search_web_pages',{query:'uv Python workspace in pyproject.toml',...args},1),
    call('search_web_pages',{query:'uv Python workspace dependencies',...args,session_id:'group'},2),
    call('search_web_pages',{query:'what about it?',session_id:'group'},3),
    call('batch_search',{queries:['uv workspace members','uv workspace excludes'],
      ...args,site:'docs.astral.sh',session_id:'group'},4)
  ];
  for (const m of requests) assert.equal((await run(m)).id,m.id);
  assert.deepEqual(sent,requests);
});

test('setup docs pin this version and retain user approval preferences', async () => {
  const {readFile}=await import('node:fs/promises');
  const read=file=>readFile(new URL('../'+file,import.meta.url),'utf8');
  const {version}=JSON.parse(await read('package.json'));
  const install=await read('INSTALL.md');
  const usage=await read('README.md');
  const skill=await read('skills/kesearch/SKILL.md');
  assert.equal(spawnSync(process.execPath,['bin/kesearch-mcp.mjs','--version'],
    {encoding:'utf8',env:{}}).stdout.trim(),version);
  assert.ok(install.includes('kesearch-mcp#v'+version));
  assert.ok(usage.includes('kesearch-mcp/v'+version+'/INSTALL.md'));
  const dsh=install.split('## dsh\n')[1].split('\n## ')[0];
  assert.ok(dsh.includes('/releases/download/v'+version+'/kesearch-mcp-'+version+'.zip'));
  for (const part of ['transport: stdio','command: node','inject: [credentials]',
    'expandTemplates: true',"KEENRELAY_TOKEN: '${credential:KEENRELAY_TOKEN}'",
    'kesearch-mcp-'+version+'/bin/kesearch-mcp.mjs']) assert.ok(dsh.includes(part),part);
  assert.doesNotMatch(dsh,/transport: streamable-http|^\s*(?:url|headers):/m);
  const codex=install.split('## Codex\n')[1].split('\n## ')[0];
  assert.ok(codex.includes('url = "'+endpoint+'"'));
  assert.ok(codex.includes('bearer_token_env_var = "KEENRELAY_TOKEN"'));
  assert.doesNotMatch(codex,/stdio|npx/);
  assert.doesNotMatch(install,/approval_mode\s*=/);
  const parts=install.split(/<!-- KeSearch:(?:start|end) -->/);
  assert.equal(parts.length,3);
  for(const word of [...tools,'query','objective','session_id','site','2–3']) {
    assert.ok(parts[1].includes(word) && skill.includes(word),word);
  }
  for(const doc of [usage,install,skill]) {
    const blocks=Array.from(doc.matchAll(/\x60{3}json\r?\n([\s\S]*?)\x60{3}/g));
    assert.ok(blocks.length);
    for(const [,body] of blocks) JSON.parse(body);
  }
});
