import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { EvidenceCache, saveDeepSeekKey, saveModelConfig } from '../lib/local-model.mjs';
import { createServer } from '../server.mjs';

test('evidence reuse is bounded, isolated from mutation and expires without retaining chat context', () => {
  let now = 0;
  const cache = new EvidenceCache({ now: () => now, ttlMs: 100, limit: 2 });
  const original = { transcript: '原文', comments: [{ text: '评论' }] };
  cache.set('one', original); original.comments[0].text = 'changed';
  assert.equal(cache.get('one').comments[0].text, '评论');
  cache.get('one').comments.length = 0;
  assert.equal(cache.get('one').comments.length, 1);
  cache.set('two', {}); cache.set('three', {});
  assert.equal(cache.get('one'), null);
  now = 100; assert.equal(cache.get('two'), null);
  cache.set('large', { transcript: 'x'.repeat(1024 * 1024) }); assert.equal(cache.get('large'), null);
  cache.clear(); assert.equal(cache.get('three'), null);
});

test('key persistence replaces exact assignments while retaining unrelated local settings', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-settings-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.env');
  await writeFile(path, '# retained\nOTHER_KEY="unchanged"\nexport LLM_API_KEY = "old"\nLLM_MODEL=old\nLLM_API_KEY=duplicate\n');
  await saveDeepSeekKey(path, 'test-key-1234567890');
  const actual = await readFile(path, 'utf8');
  assert.match(actual, /OTHER_KEY="unchanged"/);
  assert.equal(actual.match(/LLM_API_KEY/g).length, 1);
  assert.match(actual, /LLM_MODEL="deepseek-flash"/);
  await assert.rejects(saveDeepSeekKey(path, 'invalid\nOTHER=oops'));
  assert.equal(await readFile(path, 'utf8'), actual);
});

test('custom model configuration normalizes HTTPS and persists vision without touching other settings', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-custom-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.env');
  await writeFile(path, 'OTHER_KEY="unchanged"\nLLM_VISION="0"\n');
  await saveModelConfig(path, { apiKey: 'custom-key-1234567890', baseUrl: 'https://llm.example.com/v1/', model: 'qwen-vl-max', vision: true });
  const actual = await readFile(path, 'utf8');
  assert.match(actual, /OTHER_KEY="unchanged"/);
  assert.match(actual, /LLM_BASE_URL="https:\/\/llm\.example\.com\/v1"/);
  assert.match(actual, /LLM_MODEL="qwen-vl-max"/);
  assert.match(actual, /LLM_VISION="1"/);
  assert.equal(actual.match(/LLM_VISION/g).length, 1);
  await assert.rejects(saveModelConfig(path, { apiKey: 'custom-key-1234567890', baseUrl: 'http://llm.example.com' }), /HTTPS/);
  await assert.rejects(saveModelConfig(path, { apiKey: 'custom-key-1234567890', baseUrl: 'https://user:pass@llm.example.com' }), /HTTPS/);
  await assert.rejects(saveModelConfig(path, { apiKey: 'custom-key-1234567890', model: 'bad model name' }), /模型/);
});

test('the local endpoint accepts a custom HTTPS provider, model and vision flag', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-custom-server-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.env'); await writeFile(path, 'OTHER=preserved\n');
  const urls = [];
  const server = createServer({ envPath: path, config: { llmKey: '', llmBaseUrl: '', llmModel: '', publicOrigin: '' }, fetchImpl: (url, options) => {
    urls.push(url);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'qwen-vl-max');
    assert.equal(body.thinking, undefined);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const save = body => fetch(base + '/api/local/model', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhiyi-Local-Config': '1' }, body: JSON.stringify(body) });
  const rejected = await save({ apiKey: 'custom-key-1234567890', baseUrl: 'http://llm.example.com' });
  assert.equal(rejected.status, 400); assert.equal((await rejected.json()).code, 'MODEL_ENDPOINT_INVALID'); assert.equal(urls.length, 0);
  const saved = await save({ apiKey: 'custom-key-1234567890', baseUrl: 'https://llm.example.com/v1', model: 'qwen-vl-max', vision: true });
  assert.equal(saved.status, 200);
  assert.equal(urls[0], 'https://llm.example.com/v1/chat/completions');
  const env = await readFile(path, 'utf8');
  assert.match(env, /LLM_BASE_URL="https:\/\/llm\.example\.com\/v1"/);
  assert.match(env, /LLM_VISION="1"/);
  const state = await (await fetch(base + '/api/local/model')).json();
  assert.equal(state.model, 'qwen-vl-max');
  assert.equal(state.baseUrl, 'https://llm.example.com/v1');
  assert.equal(state.vision, true);
});

test('local model setup verifies before saving and never returns keys or upstream errors', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-model-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.env'); await writeFile(path, 'LLM_API_KEY=original\nOTHER=preserved\n');
  let calls = 0;
  const server = createServer({ envPath: path, config: { llmKey: '', llmBaseUrl: '', llmModel: '', publicOrigin: '' }, fetchImpl: (url, options) => {
    calls++; assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.equal(JSON.parse(options.body).model, 'deepseek-flash');
    return options.headers.Authorization.endsWith('invalid-1234567890') ? new Response('private upstream details', { status: 401 }) : new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const save = (apiKey, headers = {}) => fetch(base + '/api/local/model', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhiyi-Local-Config': '1', ...headers }, body: JSON.stringify({ apiKey }) });
  assert.equal((await save('test-key-1234567890', { Origin: 'https://foreign.test' })).status, 403);
  assert.equal((await save('test-key-1234567890', { 'X-Zhiyi-Local-Config': '' })).status, 403);
  assert.equal((await save('bad')).status, 400); assert.equal(calls, 0);
  const failed = await save('invalid-1234567890'); assert.equal(failed.status, 400);
  assert.doesNotMatch(await failed.text(), /private|invalid-123/);
  assert.equal(await readFile(path, 'utf8'), 'LLM_API_KEY=original\nOTHER=preserved\n');
  const saved = await save('test-key-1234567890'); assert.equal(saved.status, 200);
  assert.doesNotMatch(await saved.text(), /test-key/);
  const state = await (await fetch(base + '/api/local/model')).json();
  assert.equal(state.configured, true); assert.equal(state.model, 'deepseek-flash');
  assert.ok(Number.isFinite(Date.parse(state.verified_at)));
  const beforeVerify = await readFile(path, 'utf8');
  const checked = await fetch(base + '/api/local/model', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhiyi-Local-Config': '1' }, body: JSON.stringify({ verifyOnly: true }) });
  assert.equal(checked.status, 200); assert.match((await checked.json()).message, /验证成功/);
  assert.equal(await readFile(path, 'utf8'), beforeVerify);
  assert.match(await readFile(path, 'utf8'), /test-key-1234567890/);
  assert.doesNotMatch(await (await fetch(base + '/api/config')).text(), /test-key/);
});

test('verification network errors are not disk errors and failed writes keep live config unchanged', async t => {
  for (const diskFailure of [false, true]) {
    const directory = await mkdtemp(join(tmpdir(), 'zhiyi-model-error-')); t.after(() => rm(directory, { recursive: true, force: true }));
    const server = createServer({ envPath: join(directory, 'missing', '.env'), config: { llmKey: '', llmBaseUrl: '', llmModel: '', publicOrigin: '' }, fetchImpl: () => {
      if (!diskFailure) throw Object.assign(new TypeError('fetch failed with private details'), { code: 'ECONNRESET' });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
    } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.close(); server.closeAllConnections(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(base + '/api/local/model', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zhiyi-Local-Config': '1' }, body: JSON.stringify({ apiKey: 'test-key-1234567890' }) });
    const result = await response.json();
    assert.equal(response.status, 400); assert.equal(result.code, diskFailure ? 'MODEL_SAVE_FAILED' : 'MODEL_VERIFY_FAILED');
    assert.match(result.error, diskFailure ? /写入失败/ : /网络或代理/);
    assert.doesNotMatch(JSON.stringify(result), /test-key|private details/);
    assert.equal((await (await fetch(base + '/api/local/model')).json()).configured, false);
  }
});

test('local status and reload endpoints reflect .env updates and stay blocked in public mode', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-status-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, '.env');
  await writeFile(path, 'CHANNELS_BRIDGE_URL="http://127.0.0.1:2026"\nCHANNELS_BRIDGE_TOKEN="bridge-secret"\n');
  const server = createServer({
    envPath: path,
    config: { llmKey: 'test-key-1234567890', llmBaseUrl: 'https://api.deepseek.com', llmModel: 'deepseek-flash', channelsBridgeUrl: '', channelsBridgeToken: '' },
    fetchImpl: () => new Response(JSON.stringify({ code: 0, data: { items: [] } }))
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const before = await (await fetch(base + '/api/local/status')).json();
  assert.equal(before.liveAvailable, true);
  assert.equal(before.channelsConfigured, false);
  assert.equal(before.channelsReachable, false);
  assert.equal((await fetch(base + '/api/local/reload', { method: 'POST' })).status, 403);
  const reloaded = await fetch(base + '/api/local/reload', { method: 'POST', headers: { 'X-Zhiyi-Local-Config': '1' } });
  assert.equal(reloaded.status, 200);
  assert.equal((await reloaded.json()).channelsAvailable, true);
  const after = await (await fetch(base + '/api/local/status')).json();
  assert.equal(after.channelsConfigured, true);
  assert.equal(after.channelsReachable, true);
  assert.doesNotMatch(JSON.stringify(after), /bridge-secret|test-key/);
});
