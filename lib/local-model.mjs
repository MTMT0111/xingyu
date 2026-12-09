import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

function normalizeBaseUrl(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('服务地址必须是合法的 HTTPS 地址，且不能包含账号、查询参数或锚点。');
  return url.href.replace(/\/$/, '');
}

// Keep all other local settings; replace only the model assignments below.
export async function saveModelConfig(path, { apiKey, baseUrl = 'https://api.deepseek.com', model = 'deepseek-flash', vision } = {}) {
  if (typeof apiKey !== 'string' || !/^[A-Za-z0-9._-]{16,256}$/.test(apiKey)) throw new Error('密钥格式无效。');
  if (typeof model !== 'string' || !/^[A-Za-z0-9._:/-]{1,128}$/.test(model)) throw new Error('模型名称无效。');
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  let previous = '';
  try { previous = await readFile(path, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const values = { LLM_API_KEY: apiKey, LLM_BASE_URL: normalizedBaseUrl, LLM_MODEL: model };
  if (vision !== undefined) values.LLM_VISION = vision ? '1' : '0';
  const names = Object.keys(values).join('|');
  const lines = previous.split(/\r?\n/).filter(line => !new RegExp(`^\\s*(?:export\\s+)?(${names})\\s*=`).test(line));
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, lines.join('\n').trimEnd() + '\n' + Object.entries(values).map(([name, value]) => `${name}="${value}"`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally { await unlink(temporary).catch(() => {}); }
}

// Backwards-compatible wrapper: existing callers and tests keep the DeepSeek defaults.
export async function saveDeepSeekKey(path, key) {
  return saveModelConfig(path, { apiKey: key });
}

export async function readLocalEnv(path) {
  let raw = '';
  try { raw = await readFile(path, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    values[match[1]] = value;
  }
  return values;
}

// Session-only, bounded evidence reuse. No chat recipient, reply or media credentials are stored.
export class EvidenceCache {
  constructor({ ttlMs = 600000, limit = 8, now = Date.now } = {}) { this.entries = new Map(); this.ttlMs = ttlMs; this.limit = limit; this.now = now; }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry || this.now() >= entry.expires) { this.entries.delete(key); return null; }
    return structuredClone(entry.evidence);
  }
  set(key, evidence) {
    if (!key || Buffer.byteLength(JSON.stringify(evidence)) > 1024 * 1024) return;
    this.entries.delete(key);
    this.entries.set(key, { evidence: structuredClone(evidence), expires: this.now() + this.ttlMs });
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
  }
  clear() { this.entries.clear(); }
}
