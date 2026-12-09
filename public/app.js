'use strict';

const $ = id => document.getElementById(id);
if (new URLSearchParams(location.search).get('host') === 'android') document.body.dataset.host = 'android';
const staticDemo = location.hostname.endsWith('.github.io') || new URLSearchParams(location.search).get('demo') === '1';
const inWechatBrowser = /MicroMessenger/i.test(navigator.userAgent);
if (inWechatBrowser) document.body.dataset.client = 'wechat';
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const settle = promises => Promise.all(promises.map(promise => Promise.resolve(promise).then(
  value => ({ status: 'fulfilled', value }),
  reason => ({ status: 'rejected', reason })
)));
const requestId = () => typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
  Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('-');
const state = { busy: false, sharing: false, initializing: false, mode: 'demo', modeSettled: false, liveAvailable: false, mediaAvailable: false, videoAvailable: false, attachment: null, controller: null, result: null, submitted: null, exampleIndex: -1, currentHistoryId: null };
let replyVariant = 0;
let pendingConfig = null;
let pendingAndroidAutoGenerate = null;
const draftKey = 'xingyu-draft-v1';
let attachmentNeedsReselect = false;
let selectedChannel = null;
let channelNeedsReselect = false;
const nativeWechat = { post: null, available: false, reason: 'checking', pending: new Map(), refreshing: false, lastShare: null };
let pendingInboundShare = null;
let activeInboundId = null;
let acceptingInboundShare = false;
const recipientNames = { auto: '自动判断', mother: '妈妈', father: '爸爸', elder: '其他长辈' };
function savedContext(item) {
  if (item.context !== undefined) {
    if (typeof item.context !== 'string' || item.context.length > 4000) throw new Error('Invalid reply context');
    return item.context;
  }
  // Preserve old recipient/tone choices as editable words when restoring earlier drafts.
  return [item.recipient !== 'auto' ? '回复' + recipientNames[item.recipient] : '', { brief: '简短自然', boundary: '温和有边界' }[item.tone] || ''].filter(Boolean).join('，');
}
let examples = [
  { text: '今天降温了，多穿点。忙也要记得吃饭，别总熬夜。' },
  { text: '这周末有空回来吃饭吗？想给你做你爱吃的菜。' },
  { text: '给你分享个视频，你有空看看，我觉得挺有意思的。' }
];

async function requestJSON(url, options, { timeout = 32000, signal } = {}) {
  if (staticDemo) {
    if (!window.HaoHaoHuiDemo) throw new Error('公开体验资源未完整加载，请刷新页面。');
    if (url === '/api/config') return window.HaoHaoHuiDemo.config;
    if (url === '/api/examples') return window.HaoHaoHuiDemo.examples;
    if (url === '/api/reply') return window.HaoHaoHuiDemo.reply(JSON.parse(options && options.body || '{}'));
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal && signal.aborted) cancel();
  if (signal) signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    let data;
    try { data = await response.json(); } catch {
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error('服务返回的内容不完整，请重试。');
    }
    if (!response.ok) throw new Error(data && typeof data.error === 'string' ? data.error : '暂时没能生成回复，请重试。');
    return data;
  } catch (error) {
    if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (error.name === 'AbortError') throw new Error('等得有点久了，输入和已有回复已保留，请再试一次。');
    if (error instanceof TypeError) throw new Error('暂时连接不上服务，输入和已有回复已保留，请稍后重试。');
    throw error;
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', cancel); }
}

function showError(message) {
  $('form-error').textContent = message;
  $('form-error').hidden = false;
  $('result-error').textContent = message;
  $('result-error').hidden = !state.result;
}

function clearError() { $('form-error').hidden = true; $('result-error').hidden = true; }

function readHistory() {
  try { return window.ZhiyiHistory.read(localStorage); }
  catch {
    $('history-empty').textContent = '当前环境不允许本地保存记录；分析和回复仍可正常使用。';
    return [];
  }
}

function renderHistory() {
  const history = readHistory();
  $('history-count').textContent = history.length + ' 条';
  $('history-empty').hidden = history.length > 0;
  $('clear-history').disabled = history.length === 0;
  $('history-list').textContent = '';
  for (const item of history) {
    const row = document.createElement('li');
    row.className = 'history-item';
    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const recipient = document.createElement('span');
    recipient.textContent = '回复记录';
    const time = document.createElement('time');
    time.dateTime = new Date(item.createdAt).toISOString();
    time.textContent = new Date(item.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    meta.append(recipient, time);
    const source = document.createElement('p');
    source.className = 'history-source';
    source.textContent = item.source || item.summary;
    const reply = document.createElement('p');
    reply.className = 'history-reply';
    reply.textContent = item.reply;
    const open = document.createElement('button');
    open.className = 'history-open';
    open.type = 'button';
    open.dataset.historyId = item.id;
    open.textContent = '继续编辑';
    row.append(meta, source, reply, open);
    $('history-list').append(row);
  }
}

function rememberResult(text, payload, data) {
  const item = {
    id: requestId(),
    createdAt: Date.now(),
    recipient: payload.recipient,
    tone: payload.tone,
    context: payload.context || '',
    ...(selectedChannel ? { hadChannel: true } : {}),
    source: text.slice(0, 600),
    summary: data.content_summary,
    possibleMeanings: data.possible_meanings,
    replyTip: data.reply_tip,
    reply: data.reply
  };
  try {
    window.ZhiyiHistory.add(localStorage, item);
    state.currentHistoryId = item.id;
    renderHistory();
  } catch { $('history-empty').textContent = '当前环境不允许本地保存记录；分析和回复仍可正常使用。'; }
}

function updateHistoryReply() {
  if (!state.currentHistoryId) return;
  try { window.ZhiyiHistory.updateReply(localStorage, state.currentHistoryId, $('reply-text').value); }
  catch { /* History is optional and must never block editing. */ }
}

function openHistory(id) {
  const item = readHistory().find(saved => saved.id === id);
  if (!item || state.busy || state.sharing) return;
  updateAttachment(null);
  channelNeedsReselect = item.hadChannel === true;
  $('source-text').value = item.source;
  $('reply-context').value = savedContext(item);
  $('context-panel').open = Boolean($('reply-context').value);
  const result = {
    content_summary: item.summary,
    possible_meanings: item.possibleMeanings,
    reply_tip: item.replyTip,
    reply: item.reply,
    decision_source: 'local_rules',
    generation_source: 'templates',
    note: '从本机历史恢复；附件、截图和识别全文未保存。'
  };
  renderResult(result);
  $('reply-text').value = item.reply;
  state.submitted = { text: item.source.trim(), recipient: 'auto', tone: 'warm', context: $('reply-context').value.trim() };
  state.currentHistoryId = item.id;
  countInput();
  updateControls();
  saveDraft();
  $('result-status').textContent = '历史记录，可继续编辑';
  $('result-card').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

function scrollIntoViewNow(element, block = 'center') {
  const previous = document.documentElement.style.scrollBehavior;
  document.documentElement.style.scrollBehavior = 'auto';
  element.scrollIntoView({ block });
  document.documentElement.style.scrollBehavior = previous;
}

function saveDraft() {
  try {
    // Keep summaries and replies in this tab; omit file bytes, full OCR, article bodies and transcripts.
    const result = state.result && ['content_summary', 'possible_meanings', 'reply_tip', 'reply', 'decision_source', 'generation_source', 'note'].reduce((saved, key) => {
      saved[key] = state.result[key];
      return saved;
    }, {});
    const draft = { text: $('source-text').value, recipient: 'auto', tone: 'warm', context: $('reply-context').value, mode: state.mode, result, submitted: state.submitted, reply: $('reply-text').value, hadAttachment: Boolean(state.attachment || attachmentNeedsReselect), hadChannel: Boolean(selectedChannel || channelNeedsReselect) };
    if (draft.text.length > 24000 || draft.reply.length > 20000) throw new Error('Draft too large');
    if (draft.text || draft.context || result || draft.hadAttachment) sessionStorage.setItem(draftKey, JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey);
    const status = attachmentNeedsReselect ? '草稿已恢复；附件需重新选择' : '草稿仅在当前标签页暂存';
    if ($('draft-status').textContent !== status) $('draft-status').textContent = status;
  } catch {
    try { sessionStorage.removeItem(draftKey); } catch { /* Storage may be unavailable in embedded browsers. */ }
    $('draft-status').textContent = '当前无法暂存，请保留或复制文字';
  }
}

function restoreDraft() {
  try {
    const raw = sessionStorage.getItem(draftKey);
    if (!raw) return;
    if (raw.length > 70000) throw new Error('Draft too large');
    const draft = JSON.parse(raw);
    const tone = draft && draft.tone === undefined ? 'warm' : draft ? draft.tone : undefined;
    if (!draft || typeof draft.text !== 'string' || draft.text.length > 24000 || typeof draft.reply !== 'string' || draft.reply.length > 20000 || !['auto', 'mother', 'father', 'elder'].includes(draft.recipient) || !['warm', 'brief', 'boundary'].includes(tone) || !['demo', 'live'].includes(draft.mode) || typeof draft.hadAttachment !== 'boolean') throw new Error('Invalid draft');
    const context = savedContext(draft);
    if (draft.result) {
      validateResult(draft.result);
      if (!draft.submitted || draft.submitted.text !== draft.text.trim() || draft.submitted.recipient !== draft.recipient || (draft.submitted.tone == null ? 'warm' : draft.submitted.tone) !== tone) throw new Error('Stale draft');
      if (savedContext(draft.submitted).trim() !== context.trim()) throw new Error('Stale context');
    }
    $('source-text').value = draft.text;
    $('reply-context').value = context;
    $('context-panel').open = Boolean(context);
    $('mode-select').value = draft.mode;
    state.mode = draft.mode;
    state.modeSettled = true;
    updateModeNotice();
    attachmentNeedsReselect = draft.hadAttachment;
    channelNeedsReselect = draft.hadChannel === true;
    if (draft.result) {
      renderResult(draft.result);
      $('reply-text').value = draft.reply;
      state.submitted = { text: draft.text.trim(), recipient: 'auto', tone: 'warm', context: context.trim() };
      $('empty-state').hidden = true;
      $('result-status').textContent = '已恢复，可继续编辑';
      $('result-note').textContent += ' 当前为恢复的草稿；识别全文未暂存。';
    }
    $('draft-status').textContent = attachmentNeedsReselect ? '草稿已恢复；附件需重新选择' : '已恢复这个标签页的草稿';
  } catch {
    try { sessionStorage.removeItem(draftKey); } catch { /* An unavailable store must not block composing. */ }
  }
}

function clearDraft() {
  pendingAndroidAutoGenerate = null;
  if (state.busy || state.sharing) return;
  attachmentNeedsReselect = false;
  $('source-text').value = '';
  $('reply-context').value = '';
  $('context-panel').open = false;
  updateAttachment(null);
  countInput();
  saveDraft();
  $('draft-status').textContent = '本次草稿已清空';
  $('source-text').focus();
}

function countInput() {
  const count = Array.from($('source-text').value).length;
  $('source-counter').textContent = count + ' / 6000';
  $('source-counter').classList.toggle('over-limit', count > 6000);
  $('context-counter').textContent = Array.from($('reply-context').value).length + ' / 200';
  $('source-text').setAttribute('aria-invalid', String(count > 6000));
  document.querySelector('.source-wrap').classList.toggle('invalid', count > 6000);
}

function canShareReply() {
  if (!window.isSecureContext || typeof navigator.share !== 'function') return false;
  try { return typeof navigator.canShare !== 'function' || navigator.canShare({ text: $('reply-text').value }); }
  catch { return false; }
}

function receiveWechat(value) {
  let data;
  try { data = typeof value === 'string' ? JSON.parse(value) : value; } catch { return; }
  if (!data || typeof data !== 'object' || typeof data.id !== 'string') return;
  if (data.type === 'shareResult') {
    if (!nativeWechat.lastShare || nativeWechat.lastShare.id !== data.id || nativeWechat.lastShare.text !== $('reply-text').value) return;
    const messages = { completed: '微信分享流程已返回，请到聊天中确认。', cancelled: '已取消微信分享，回复已保留。', error: '微信分享未完成，回复已保留，可复制后发送。' };
    if (hasOwn(messages, data.status)) $('copy-status').textContent = data.code === 'result_unknown' ? '微信未返回分享结果，请到微信确认；回复仍在这里。' : messages[data.status];
    return;
  }
  const pending = nativeWechat.pending.get(data.id);
  if (!pending || pending.type !== data.type) return;
  if (data.type === 'capabilities' && (typeof data.available !== 'boolean' ||
      !['ready', 'missing_app_id', 'wechat_not_installed', 'invalid_configuration', 'sdk_unavailable'].includes(data.reason) || data.available !== (data.reason === 'ready'))) return;
  if (data.type === 'shareText' && !['handoff', 'error', 'cancelled', 'completed'].includes(data.status)) return;
  clearTimeout(pending.timer);
  nativeWechat.pending.delete(data.id);
  pending.resolve(data);
}

function requestWechat(type, text) {
  return new Promise((resolve, reject) => {
    const id = requestId();
    const timer = setTimeout(() => {
      nativeWechat.pending.delete(id);
      reject(new Error('微信未返回确认，请先查看微信；回复仍在这里。'));
    }, type === 'capabilities' ? 3000 : 10000);
    nativeWechat.pending.set(id, { type, timer, resolve });
    if (type === 'shareText') nativeWechat.lastShare = { id, text };
    try { nativeWechat.post({ type, id, ...(type === 'shareText' ? { text } : {}) }); }
    catch { clearTimeout(timer); nativeWechat.pending.delete(id); reject(new Error('暂时无法连接微信，可复制回复后发送。')); }
  });
}

async function refreshWechat() {
  if (!nativeWechat.post || nativeWechat.refreshing || state.sharing) return;
  nativeWechat.refreshing = true;
  try {
    const result = await requestWechat('capabilities');
    nativeWechat.available = result.available;
    nativeWechat.reason = result.reason;
  } catch { nativeWechat.available = false; nativeWechat.reason = 'sdk_unavailable'; }
  finally { nativeWechat.refreshing = false; updateControls(); }
}

function initializeWechat() {
  if (window.XingyuWeChat && typeof window.XingyuWeChat.postMessage === 'function') {
    nativeWechat.post = data => window.XingyuWeChat.postMessage(JSON.stringify(data));
    window.XingyuWeChat.onmessage = event => receiveWechat(event.data);
  } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.xingyuWeChat && typeof window.webkit.messageHandlers.xingyuWeChat.postMessage === 'function') {
    nativeWechat.post = data => window.webkit.messageHandlers.xingyuWeChat.postMessage(data);
    window.addEventListener('xingyu-wechat', event => receiveWechat(event.detail));
  }
  window.addEventListener('focus', refreshWechat);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWechat(); });
  window.addEventListener('xingyu-inbound-share', event => receiveInboundShare(event.detail));
  refreshWechat();
}

function validInboundText(text) {
  if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 6000 || text.includes('\u0000')) return false;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (++index >= text.length || text.charCodeAt(index) < 0xdc00 || text.charCodeAt(index) > 0xdfff) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}

function normalizeInboundShare(value) {
  let data;
  try { data = typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
  if (!data || data.schemaVersion !== 1 || data.type !== 'inboundShare' || typeof data.id !== 'string' || !/^[\w.:-]{1,128}$/.test(data.id)) return null;
  const text = data.text === undefined || data.text === null || data.text === '' ? '' : data.text;
  if (text && !validInboundText(text)) return null;
  let attachment = null;
  if (data.attachment !== undefined) {
    const item = data.attachment;
    const mimeKinds = { 'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'video/mp4': 'video', 'video/webm': 'video', 'video/quicktime': 'video' };
    if (!item || typeof item !== 'object' || mimeKinds[item.mime] !== item.kind || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > (item.kind === 'image' ? 4 : 20) * 1024 * 1024 ||
        typeof item.name !== 'string' || !item.name.trim() || Array.from(item.name).length > 120 || /[\u0000-\u001f\u007f/\\]/.test(item.name)) return null;
    let url;
    try { url = new URL(item.url, location.href); } catch { return null; }
    if (url.origin !== location.origin || url.search || url.hash || !/^\/\.xingyu-share\/[\w-]{8,128}$/.test(url.pathname)) return null;
    attachment = { kind: item.kind, mime: item.mime, size: item.size, name: item.name, url: url.href };
  }
  const entry = data.entry === 'process_text' ? 'process_text' : data.entry === 'clipboard' ? 'clipboard' : data.entry === 'screen' ? 'screen' : 'share';
  return text || attachment ? { id: data.id, text, attachment, entry } : null;
}

function hasDraftContent() {
  return Boolean($('source-text').value.trim() || $('reply-context').value.trim() || state.attachment || state.result || $('reply-text').value.trim() || attachmentNeedsReselect);
}

function acknowledgeInbound(id, action, finish = false) {
  if (!nativeWechat.post) return;
  try {
    nativeWechat.post({ type: 'ackInboundShare', id, action });
    if (finish) nativeWechat.post({ type: 'finishShareEntry', id });
  } catch { /* The native host may already be closing. */ }
}

function hideInboundShare() {
  pendingInboundShare = null;
  $('inbound-share').hidden = true;
  document.body.removeAttribute('data-entry');
  updateControls();
}

function receiveInboundShare(value) {
  const inbound = normalizeInboundShare(value);
  if (!inbound) return;
  pendingAndroidAutoGenerate = null;
  pendingInboundShare = inbound;
  activeInboundId = null;
  $('return-source').hidden = true;
  if (state.busy || state.sharing || acceptingInboundShare) {
    $('inbound-share').hidden = true;
    return;
  }
  presentInboundShare(inbound);
  updateControls();
}

function presentInboundShare(inbound) {
  const androidHost = document.body.dataset.host === 'android';
  document.body.dataset.entry = 'share';
  const conflict = hasDraftContent();
  $('inbound-share-title').textContent = conflict ? '这里还有一份未完成的草稿' : inbound.entry === 'process_text' ? '已选中一段文字' : inbound.entry === 'clipboard' ? '剪贴板里的一段文字' : inbound.entry === 'screen' ? '已截取微信当前屏幕' : inbound.attachment && inbound.attachment.kind === 'image' ? '收到一张图片' : inbound.attachment && inbound.attachment.kind === 'video' ? '收到一段视频' : '收到一段文字';
  const preview = inbound.text || inbound.attachment.name;
  $('inbound-share-preview').textContent = conflict ? `使用新内容会替换当前输入、附件和分析结果。新内容：${preview}` : preview;
  $('inbound-share-note').textContent = nativeWechat.post ? '尚未上传，也不会自动分析。' : '尚未上传，也不会自动分析；返回原应用请使用系统返回键。';
  $('inbound-dismiss').textContent = conflict ? '继续原草稿' : '暂不使用';
  $('inbound-accept').textContent = androidHost ? conflict ? '改用并开始识别' : '识别并准备回复' : conflict ? '改用新内容' : '放入编辑区';
  $('inbound-return').hidden = !nativeWechat.post;
  $('inbound-share').hidden = false;
  $('inbound-share').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

async function acceptInboundShare() {
  const inbound = pendingInboundShare;
  if (!inbound || state.busy || state.sharing || acceptingInboundShare) return;
  acceptingInboundShare = true;
  let nextAttachment = null;
  let accepted = false;
  const autoGenerate = document.body.dataset.host === 'android';
  updateControls();
  $('inbound-share-note').textContent = inbound.attachment ? '正在安全读取附件，尚未发送给 AI。' : '正在放入编辑区。';
  try {
    if (inbound.attachment) {
      const response = await fetch(inbound.attachment.url, { cache: 'no-store', credentials: 'same-origin' });
      const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!response.ok || mime !== inbound.attachment.mime) throw new Error('分享的附件读取失败，请返回原应用后重试。');
      const blob = await response.blob();
      if (!blob.size || blob.size !== inbound.attachment.size || blob.size > (inbound.attachment.kind === 'image' ? 4 : 20) * 1024 * 1024) throw new Error('分享的附件不完整，请返回原应用后重试。');
      const file = new File([blob], inbound.attachment.name, { type: mime });
      nextAttachment = { file, kind: inbound.attachment.kind, mime, url: URL.createObjectURL(file), duration: null };
      if (nextAttachment.kind === 'video') {
        const controller = new AbortController();
        nextAttachment.duration = await videoDuration(nextAttachment.url, controller.signal);
      }
    }
    if (pendingInboundShare !== inbound) {
      if (nextAttachment && nextAttachment.url) URL.revokeObjectURL(nextAttachment.url);
      nextAttachment = null;
      return;
    }
    updateAttachment(nextAttachment);
    $('source-text').value = inbound.text;
    $('reply-context').value = '';
    $('context-panel').open = false;
    inputChanged();
    activeInboundId = inbound.id;
    acknowledgeInbound(inbound.id, 'accepted');
    hideInboundShare();
    document.body.dataset.entry = 'share';
    $('draft-status').textContent = '分享内容已放入；确认后再点“帮我回一句”';
    accepted = true;
  } catch (error) {
    if (nextAttachment && nextAttachment.url) URL.revokeObjectURL(nextAttachment.url);
    if (pendingInboundShare === inbound) $('inbound-share-note').textContent = error.message;
  } finally {
    acceptingInboundShare = false;
    updateControls();
    if (accepted) {
      if (autoGenerate && state.initializing) pendingAndroidAutoGenerate = {
        text: $('source-text').value,
        context: $('reply-context').value,
        attachment: state.attachment
      };
      else if (autoGenerate) generateReply();
      else {
        scrollIntoViewNow($('translate-button'));
        $('translate-button').focus({ preventScroll: true });
      }
    }
  }
}

function dismissInboundShare(finish = false) {
  if (!pendingInboundShare) return;
  const id = pendingInboundShare.id;
  if (!finish) activeInboundId = id;
  acknowledgeInbound(id, 'dismissed', finish);
  hideInboundShare();
}

function returnToSource() {
  if (!activeInboundId || !nativeWechat.post) return;
  try { nativeWechat.post({ type: 'finishShareEntry', id: activeInboundId }); }
  catch { /* The native host may already be closing. */ }
}

function updateControls() {
  const locked = state.busy || state.sharing || acceptingInboundShare;
  if (!locked && pendingInboundShare && $('inbound-share').hidden) presentInboundShare(pendingInboundShare);
  const empty = !state.result || !$('reply-text').value.trim();
  if (!state.busy) $('translate-button-text').textContent = state.result ? '再想一句' : '帮我回一句';
  $('clear-draft').disabled = locked || !($('source-text').value || $('reply-context').value || state.result || state.attachment || attachmentNeedsReselect);
  for (const id of ['step-input', 'step-understand', 'step-reply']) {
    if (id === (state.busy ? 'step-understand' : state.result ? 'step-reply' : 'step-input')) $(id).setAttribute('aria-current', 'step');
    else $(id).removeAttribute('aria-current');
  }
  $('source-text').readOnly = locked || Boolean(selectedChannel);
  $('channel-search-button').disabled = locked || state.searching;
  $('channel-recent-button').disabled = locked || state.searching;
  $('channel-keyword').disabled = locked || state.searching;
  $('channel-clear').disabled = locked;
  for (const item of $('channel-results').querySelectorAll('button')) item.disabled = locked;
  $('reply-text').readOnly = locked;
  for (const id of ['translate-button', 'regenerate-reply', 'reply-context', 'mode-select', 'try-example', 'retry-init', 'attachment-input', 'choose-attachment', 'remove-attachment']) $(id).disabled = locked;
  $('retry-init').disabled = locked || state.initializing;
  $('copy-reply').disabled = locked || empty;
  $('share-reply').hidden = !canShareReply();
  $('share-reply').disabled = locked || empty;
  $('share-reply-text').textContent = state.sharing ? '正在分享…' : '系统分享';
  $('share-note').textContent = $('share-reply').hidden ?
    inWechatBrowser ? '当前在微信内：复制回复后，点左上角返回聊天，长按输入框粘贴并确认发送。' : '当前浏览器不能直接选择微信联系人，可复制后回原聊天发送。' :
    '系统菜单里有微信时才能继续选人；没有微信请复制回复。';
  $('wechat-reply').hidden = !nativeWechat.post || !nativeWechat.available;
  $('wechat-reply').disabled = locked || empty || !nativeWechat.available;
  for (const id of ['inbound-accept', 'inbound-dismiss', 'inbound-return']) $(id).disabled = locked;
  if (nativeWechat.post) {
    const notes = { ready: '接下来由你在微信选择联系人，并确认发送。', checking: '正在检查微信连接…', missing_app_id: '当前客户端尚未开通微信直连，可先复制回复回微信发送。', wechat_not_installed: '这台设备未安装微信，可先复制回复。', invalid_configuration: '微信连接配置不完整，请检查客户端设置。', sdk_unavailable: '暂时无法连接微信，可复制回复后发送。' };
    $('share-note').textContent = notes[nativeWechat.reason];
  }
}

function setBusy(busy, phase = 'text') {
  state.busy = busy;
  $('result-card').setAttribute('aria-busy', String(busy));
  $('loading-state').hidden = !busy;
  $('empty-state').hidden = busy || Boolean(state.result);
  updateControls();
  $('cancel-request').hidden = !busy || !state.controller;
  $('translate-button-text').textContent = !busy ? (state.result ? '再想一句' : '帮我回一句') : phase === 'prepare' ? '正在准备附件…' : phase === 'media' ? '正在读懂内容…' : phase === 'article' ? '正在读懂文章…' : '正在想一句回复…';
  $('loading-text').textContent = phase === 'prepare' ? '正在检查附件，文件还没有上传。' : phase === 'media' ? '正在识别内容、整理理解。视频可能需要一两分钟，可以随时取消。' : phase === 'article' ? '正在读取公众号正文、整理理解，可以随时取消。' : '正在想一句合适的回应…';
}

function clearResult() {
  replyVariant = 0;
  nativeWechat.lastShare = null;
  state.result = null;
  state.submitted = null;
  state.currentHistoryId = null;
  $('result-content').hidden = true;
  $('reply-text').value = '';
  $('empty-state').hidden = false;
  updateControls();
  $('copy-status').textContent = '';
  $('result-status').textContent = '等你的一句话';
}

function inputChanged() {
  pendingAndroidAutoGenerate = null;
  countInput();
  clearError();
  if (state.submitted && ($('source-text').value.trim() !== state.submitted.text || $('reply-context').value.trim() !== state.submitted.context)) {
    clearResult();
    $('result-announcement').textContent = '内容或补充说明已修改，请重新生成。';
  }
  updateControls();
  saveDraft();
}

function setMode({ preserveResult = false } = {}) {
  state.mode = state.liveAvailable && $('mode-select').value === 'live' ? 'live' : 'demo';
  $('mode-select').value = state.mode;
  updateModeNotice();
  if (!preserveResult) { clearResult(); clearError(); }
}

function updateModeNotice() {
  const live = state.mode === 'live';
  $('mode-label').lastChild.textContent = live ? '真实 AI · 在线生成' : '本地示例 · 非实时 AI';
  $('privacy-note').textContent = live ? '点击生成后，文字及所选附件将发送到配置的 AI 服务。' : '本地示例：按关键词匹配文案，未调用 AI。';
  $('context-help').textContent = live ? '不用选分类，直接说你的想法。' : '真实 AI 会参考这句话；本地示例使用固定文案。';
  updateMediaNotice();
}

function applyConfig(config) {
  // Reconnection must not change the mode or discard a draft while a reply is pending.
  if (state.busy || state.sharing) { pendingConfig = config; return; }
  pendingConfig = null;
  state.liveAvailable = config.liveAvailable;
  state.mediaAvailable = config.mediaAvailable;
  state.videoAvailable = config.videoAvailable;
  $('channel-search').hidden = !config.channelsAvailable;
  $('mode-controls').hidden = !state.liveAvailable;
  if (!state.liveAvailable && state.mode === 'live') {
    $('mode-select').value = 'demo';
    setMode({ preserveResult: true });
  } else if (config.connected && !state.modeSettled) {
    state.modeSettled = true;
    $('mode-select').value = config.mode === 'live' && state.liveAvailable ? 'live' : 'demo';
    setMode({ preserveResult: true });
  }
  updateMediaNotice();
}

function mediaError() {
  if (channelNeedsReselect) return '视频选择没有暂存；请重新搜索并选中视频，避免仅根据标题生成回复。';
  if (selectedChannel && state.mode !== 'live') return '视频号需要真实 AI 分析，请先切换生成方式。';
  if (attachmentNeedsReselect) return '上次的附件没有暂存，重新分析前请再次选择文件；现有回复仍可编辑、复制。';
  if (!state.attachment) return '';
  if (!state.mediaAvailable) return '图片和视频分析尚未配置，目前只能本地预览，文件不会上传。';
  if (state.mode !== 'live') return '图片和视频需要真实 AI 分析，请先切换生成方式；本地示例不会读取附件。';
  if (state.attachment.kind === 'video' && !state.videoAvailable) return '视频语音识别尚未配置，目前只能预览视频，文件不会上传。';
  return '';
}

function updateMediaNotice() {
  const notice = mediaError();
  $('media-note').hidden = !notice;
  $('media-note').textContent = notice;
}

function updateAttachment(attachment) {
  selectedChannel = null; channelNeedsReselect = false; $('channel-clear').hidden = true;
  pendingAndroidAutoGenerate = null;
  const previousUrl = state.attachment && state.attachment.url;
  $('attachment-video').pause();
  $('attachment-video').removeAttribute('src');
  $('attachment-video').load();
  $('attachment-image').removeAttribute('src');
  $('attachment-image').hidden = true;
  $('attachment-video').hidden = true;
  state.attachment = attachment;
  attachmentNeedsReselect = false;
  $('attachment-preview').hidden = !attachment;
  if (attachment) {
    const preview = $(attachment.kind === 'image' ? 'attachment-image' : 'attachment-video');
    preview.src = attachment.url;
    preview.hidden = false;
    $('attachment-name').textContent = attachment.file.name;
    $('attachment-detail').textContent = `${(attachment.file.size / 1024 / 1024).toFixed(2)} MB · 本地预览` +
      (attachment.kind === 'video' ? attachment.duration ? ` · ${attachment.duration.toFixed(1)} 秒` : ' · 时长将由服务端校验' : '');
  } else $('attachment-input').value = '';
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  clearResult();
  clearError();
  updateMediaNotice();
  saveDraft();
}

function videoDuration(url, signal) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const finish = (duration, error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      error ? reject(error) : resolve(duration);
    };
    const cancel = () => finish(null, new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => finish(null), 5000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    // Some phone MOV codecs cannot be previewed by this browser; the server still validates them.
    video.onerror = () => finish(null);
    signal.addEventListener('abort', cancel, { once: true });
    video.src = url;
  });
}

async function chooseAttachment(dropped) {
  if (state.busy || state.sharing) return;
  const file = dropped instanceof File ? dropped : $('attachment-input').files[0];
  if (!file) return;
  clearError();
  const mimeByExtension = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
  const mime = file.type.toLowerCase() || mimeByExtension[file.name.split('.').pop().toLowerCase()];
  const kind = ['image/jpeg', 'image/png', 'image/webp'].includes(mime) ? 'image' : ['video/mp4', 'video/webm', 'video/quicktime'].includes(mime) ? 'video' : null;
  if (!kind || !file.size || file.size > (kind === 'image' ? 4 : 512) * 1024 * 1024) {
    showError(!kind ? '请选择 JPG、PNG、WebP 图片，或 MP4、WebM、MOV 视频。' : !file.size ? '这个文件是空的，请重新选择。' : kind === 'image' ? '图片不能超过 4 MB，请缩小后再添加。' : '视频不能超过 512 MB，请选择较低清晰度版本。');
    $('attachment-input').value = '';
    return;
  }
  const attachment = { file, kind, mime, url: URL.createObjectURL(file), duration: null };
  state.controller = new AbortController();
  setBusy(true, 'prepare');
  try {
    if (kind === 'video') attachment.duration = await videoDuration(attachment.url, state.controller.signal);
    if (state.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    updateAttachment(attachment);
  } catch (error) {
    URL.revokeObjectURL(attachment.url);
    $('attachment-input').value = '';
    showError(error.name === 'AbortError' ? '已取消添加，已有内容已保留。' : error.message);
  } finally {
    state.controller = null;
    setBusy(false);
    if (pendingConfig) applyConfig(pendingConfig);
  }
}

function readAttachment(file, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cancel = () => reader.abort();
    const finish = (error) => {
      signal.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    };
    reader.onload = () => finish();
    reader.onerror = () => finish(new Error('附件读取失败，文件仍在，请重试或重新选择。'));
    reader.onabort = () => finish(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', cancel, { once: true });
    reader.readAsDataURL(file);
  });
}

function validateResult(data, attachmentKind) {
  const shortText = (value, max) => typeof value === 'string' && value.trim() && Array.from(value).length <= max;
  if (!data || !shortText(data.content_summary, 160) || !Array.isArray(data.possible_meanings) || data.possible_meanings.length < 1 || data.possible_meanings.length > 2 ||
      !data.possible_meanings.every(item => shortText(item, 100)) || !shortText(data.reply, 120) ||
      !shortText(data.reply_tip, 80) || !['local_rules', 'jev', 'llm', 'unavailable'].includes(data.decision_source) ||
      !['templates', 'llm'].includes(data.generation_source)) {
    throw new Error('这次的结果格式不完整，原来的文字还在，请重试。');
  }
  const evidence = data.evidence;
  if (evidence !== undefined && (!evidence || !['image', 'video', 'article', 'channels'].includes(evidence.kind) ||
      !shortText(evidence.visual_summary, 12000) || (evidence.visible_text !== undefined && (typeof evidence.visible_text !== 'string' || evidence.visible_text.length > 12000)) || typeof evidence.transcript !== 'string' || evidence.transcript.length > 1000000 ||
      !['not_applicable', 'transcribed', 'silent'].includes(evidence.audio_status) || !shortText(evidence.coverage, 1000))) {
    throw new Error('识别内容不完整，输入和已有回复已保留，请重试。');
  }
  if (attachmentKind && (data.generation_source !== 'llm' || !evidence || evidence.kind !== attachmentKind ||
      attachmentKind === 'video' && !['transcribed', 'silent'].includes(evidence.audio_status))) {
    throw new Error(attachmentKind === 'article' ? '这次没有读取到文章正文，输入和已有回复已保留，请重试。' : '这次没有完成附件分析，输入和已有回复已保留，请重试。');
  }
  if (evidence && evidence.comments !== undefined && (!Array.isArray(evidence.comments) || evidence.comments.length > 100 || !evidence.comments.every(item =>
      item && shortText(item.text, 2000) && (item.likes === null || item.likes === undefined || Number.isSafeInteger(item.likes) && item.likes >= 0) &&
      (item.reply_to === undefined || shortText(item.reply_to, 2000))))) throw new Error('评论依据格式不完整，请重试。');
  if (evidence && evidence.segments !== undefined && (!Array.isArray(evidence.segments) || evidence.segments.length > 2000 || !evidence.segments.every(part =>
      part && Number.isFinite(part.start) && Number.isFinite(part.end) && part.start >= 0 && part.end > part.start &&
      shortText(part.summary, 12000) && typeof part.transcript === 'string' && part.transcript.length <= 1000000))) throw new Error('分段依据格式不完整，请重试。');
}

function renderResult(data) {
  nativeWechat.lastShare = null;
  $('return-source').hidden = true;
  $('content-summary').textContent = data.content_summary;
  $('content-evidence').hidden = !data.evidence;
  $('content-evidence').open = false;
  if (data.evidence) {
    const evidence = data.evidence;
    $('visual-evidence-title').textContent = evidence.kind === 'article' ? '文章标题与正文' : evidence.kind === 'channels' ? '视频内容与评论依据' : '画面与文字';
    $('visual-summary').textContent = evidence.visual_summary + (evidence.visible_text ? (evidence.kind === 'article' ? '\n\n读取到的正文：\n' : '\n\n识别到的文字：\n') + evidence.visible_text : '');
    if (evidence.kind === 'channels') $('visual-summary').textContent += '\n\n发布说明：' + (evidence.description || '');
    $('comment-evidence').hidden = evidence.kind !== 'channels';
    $('comment-list').textContent = '';
    for (const item of Array.isArray(evidence.comments) ? evidence.comments : []) {
      const li = document.createElement('li');
      const count = document.createElement('strong'); count.textContent = Number.isSafeInteger(item.likes) ? item.likes + ' 赞' : '未提供点赞数';
      const content = document.createElement('p'); content.textContent = (item.reply_to ? '回复「' + item.reply_to + '」：\n' : '') + item.text;
      li.append(count, content); $('comment-list').append(li);
    }
    $('video-segments').textContent = '';
    for (const segment of evidence.segments || []) {
      const part = document.createElement('details'); const title = document.createElement('summary');
      title.textContent = Math.floor(segment.start / 60) + ':' + String(Math.floor(segment.start % 60)).padStart(2, '0') + ' — ' + Math.floor(segment.end / 60) + ':' + String(Math.floor(segment.end % 60)).padStart(2, '0');
      const text = document.createElement('p'); text.textContent = segment.summary + '\n\n' + (segment.transcript || '本段未识别到语音'); part.append(title, text); $('video-segments').append(part);
    }
    $('audio-evidence').hidden = !['video', 'channels'].includes(evidence.kind);
    $('audio-transcript').textContent = evidence.transcript;
    $('audio-status').textContent = evidence.audio_status === 'silent' ? '未识别到可用语音，分析依据为画面内容。' : '已识别视频中的语音，转写可能存在误差。';
    $('evidence-coverage').textContent = evidence.coverage;
  }
  $('possible-meanings').textContent = '';
  for (const meaning of data.possible_meanings) {
    const item = document.createElement('li');
    item.textContent = meaning;
    $('possible-meanings').append(item);
  }
  $('reply-tip-text').textContent = data.reply_tip;
  $('reply-text').value = data.reply;
  $('copy-status').textContent = '';
  const source = data.generation_source === 'templates' ? '本地模板，未调用 AI。' :
    data.decision_source === 'jev' ? 'Jev 分析 · AI 生成。' : data.decision_source === 'llm' ? 'AI 分析 · AI 生成。' : '分析服务暂不可用，AI 保留了多种理解。';
  $('result-note').textContent = data.generation_source === 'templates' && typeof data.note === 'string' ? data.note :
    source + ' ' + (typeof data.note === 'string' ? data.note : '发送前，请确认内容符合真实情况。');
  $('result-status').textContent = '可编辑，再复制';
  $('result-content').hidden = false;
  state.result = data;
}

async function generateReply() {
  if (state.busy || state.sharing) return;
  const text = $('source-text').value.trim();
  clearError();
  if ((!text && !state.attachment) || Array.from(text).length > 6000) {
    showError(!text ? '先粘贴一段消息，或添加一张图片、小视频。' : '文字请控制在 6000 字以内。');
    $('source-text').setAttribute('aria-invalid', 'true');
    document.querySelector('.source-wrap').classList.add('invalid');
    $('source-text').focus();
    return;
  }
  const unavailable = mediaError();
  if (unavailable) { showError(unavailable); return; }
  const context = $('reply-context').value.trim();
  if (Array.from(context).length > 200) {
    showError('补充说明请控制在 200 字以内。');
    $('context-panel').open = true;
    $('reply-context').focus();
    return;
  }
  const payload = { text, recipient: 'auto', tone: 'warm', mode: state.mode, ...(context ? { context } : {}) };
  if (selectedChannel) payload.channel = { object_id: selectedChannel.object_id, nonce_id: selectedChannel.nonce_id };
  if (state.result) payload.variant = (replyVariant + 1) % 3;
  state.modeSettled = true;
  const attachment = state.attachment;
  const article = !attachment && state.mode === 'live' && /https:\/\/mp\.weixin\.qq\.com\/s(?:[/?#\s]|$)/i.test(text);
  const channels = !attachment && state.mode === 'live' && (selectedChannel || /https:\/\/(?:weixin\.qq\.com\/sph\/|channels\.weixin\.qq\.com\/(?:web\/pages\/feed|finder-preview\/pages\/sph)\?)/i.test(text));
  const controller = new AbortController();
  state.controller = controller;
  setBusy(true, attachment || channels ? 'media' : article ? 'article' : 'text');
  try {
    if (attachment && attachment.kind === 'video' && attachment.file.size > 20 * 1024 * 1024) {
      const uploaded = await requestJSON('/api/video?name=' + encodeURIComponent(attachment.file.name), { method: 'POST', body: attachment.file }, { timeout: 900000, signal: controller.signal });
      payload.videoUpload = uploaded.id;
    } else if (attachment) payload.attachment = { kind: attachment.kind, name: attachment.file.name, mime: attachment.mime, data: await readAttachment(attachment.file, controller.signal) };
    const data = await requestJSON('/api/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, { timeout: (attachment && attachment.kind === 'video') || channels ? 5700000 : attachment ? 180000 : article ? 60000 : 32000, signal: controller.signal });
    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    validateResult(data, attachment && attachment.kind || (article ? 'article' : channels ? 'channels' : undefined));
    renderResult(data);
    replyVariant = payload.variant || 0;
    state.submitted = { text, recipient: payload.recipient, tone: payload.tone, context };
    rememberResult(text, payload, data);
    saveDraft();
    $('result-announcement').textContent = '分析和回复已准备好，可以编辑并复制。';
    $('result-title').focus({ preventScroll: true });
    if (document.body.dataset.host === 'android') {
      requestAnimationFrame(() => scrollIntoViewNow($('reply-text'), 'start'));
    } else if (matchMedia('(max-width: 760px)').matches) {
      $('result-card').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  } catch (error) {
    const cancelled = controller.signal.aborted;
    showError(cancelled ? '已取消，输入、附件和已有回复已保留。' : error.message);
    $('result-announcement').textContent = cancelled ? '已取消生成，已有内容已保留。' : '这次没有生成成功，已有内容已保留，可以重试。';
  } finally {
    state.controller = null;
    setBusy(false);
    if (pendingConfig) applyConfig(pendingConfig);
  }
}

async function copyReply() {
  if (state.busy || state.sharing || !state.result) return;
  const reply = $('reply-text').value;
  if (!reply.trim()) {
    $('copy-status').textContent = '先写一句回复，再复制吧。';
    $('reply-text').focus();
    return;
  }
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(reply);
    $('copy-status').textContent = activeInboundId ? nativeWechat.post ? '已复制，返回后在原应用输入框粘贴发送。' : '已复制，请用系统返回键回原应用粘贴发送。' : '已复制，回微信粘贴即可。';
    $('return-source').hidden = !(activeInboundId && nativeWechat.post);
  } catch {
    $('reply-text').focus();
    $('reply-text').select();
    try {
      if (typeof document.execCommand === 'function' && document.execCommand('copy')) {
        $('copy-status').textContent = activeInboundId ? nativeWechat.post ? '已复制，返回后在原应用输入框粘贴发送。' : '已复制，请用系统返回键回原应用粘贴发送。' : '已复制，回微信粘贴即可。';
        $('return-source').hidden = !(activeInboundId && nativeWechat.post);
        return;
      }
    } catch { /* Keep the text selected for manual copy. */ }
    $('copy-status').textContent = '已选中文字，请长按所选回复并选择“复制”；使用键盘时也可按 Ctrl / ⌘ + C。';
  }
}

async function shareReply() {
  if (state.busy || state.sharing || !state.result) return;
  const text = $('reply-text').value;
  if (!text.trim()) return;
  if (!canShareReply()) {
    updateControls();
    $('copy-status').textContent = '当前无法打开分享菜单，可点“复制回复”后回微信发送。';
    return;
  }
  state.sharing = true;
  updateControls();
  try {
    // Call before the first await so the browser keeps this click's user activation.
    const shared = navigator.share({ text });
    await shared;
    $('copy-status').textContent = '已交给所选应用，请在应用内确认发送。';
  } catch (error) {
    // AbortError also covers a system with no available share targets.
    const reasons = {
      AbortError: '分享未完成：可能已取消，或系统没有可用的分享应用。',
      NotAllowedError: '当前浏览器未允许打开系统分享。',
      InvalidStateError: '分享窗口仍在使用中，或当前页面未处于活动状态。',
      DataError: '系统未能将回复交给所选应用。',
      TypeError: '当前系统不支持分享这段文字。'
    };
    const reason = error && hasOwn(reasons, error.name) ? reasons[error.name] : '系统分享未完成。';
    $('copy-status').textContent = reason + '回复已保留，可点“复制回复”回微信粘贴。';
  } finally {
    state.sharing = false;
    updateControls();
    if (pendingConfig) applyConfig(pendingConfig);
  }
}

async function shareWechatReply() {
  if (state.busy || state.sharing || !state.result || !nativeWechat.available) return;
  const text = $('reply-text').value;
  if (!text.trim()) return;
  if (new TextEncoder().encode(text).length > 10240) {
    $('copy-status').textContent = '回复较长，请精简后再分享给微信。';
    return;
  }
  state.sharing = true;
  updateControls();
  try {
    const result = await requestWechat('shareText', text);
    $('copy-status').textContent = result.status === 'handoff' ? '已交给微信，请选择联系人并确认发送。' :
      result.status === 'cancelled' ? '已取消微信分享，回复已保留。' :
      result.status === 'completed' ? '微信分享流程已返回，请到聊天中确认。' : '微信分享未完成，可复制回复后发送。';
  } catch (error) { $('copy-status').textContent = error.message; }
  finally { state.sharing = false; updateControls(); if (pendingConfig) applyConfig(pendingConfig); }
}

async function initialize() {
  if (state.initializing) return;
  state.initializing = true;
  $('retry-init').disabled = true;
  const results = await settle([requestJSON('/api/config'), requestJSON('/api/examples')]);
  const [config, sample] = results;
  const connected = config.status === 'fulfilled' && config.value && typeof config.value.liveAvailable === 'boolean';
  applyConfig({ connected, liveAvailable: connected && config.value.liveAvailable, mediaAvailable: connected && config.value.mediaAvailable === true, videoAvailable: connected && config.value.videoAvailable === true, channelsAvailable: connected && config.value.channelsAvailable === true, mode: config.status === 'fulfilled' && config.value ? config.value.mode : 'demo' });
  if (sample.status === 'fulfilled' && Array.isArray(sample.value) && sample.value.length && sample.value.every(item => typeof item.text === 'string')) examples = sample.value;
  $('init-error').hidden = connected && sample.status === 'fulfilled';
  state.initializing = false;
  $('retry-init').disabled = state.busy || state.sharing;
  if (pendingAndroidAutoGenerate) {
    const pending = pendingAndroidAutoGenerate;
    pendingAndroidAutoGenerate = null;
    if (!pendingInboundShare && $('source-text').value === pending.text && $('reply-context').value === pending.context && state.attachment === pending.attachment) generateReply();
  }
}

function renderChannelItems(items, emptyText, readyText) {
  $('channel-results').textContent = '';
  for (const item of items.slice(0, 12)) {
    if (!item || typeof item.object_id !== 'string' || typeof item.nonce_id !== 'string' || typeof item.title !== 'string') continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = (item.author || '作者未提供') + ' · ' + item.duration + ' 秒\n' + item.title;
    button.addEventListener('click', () => {
      if (state.busy || state.sharing) return;
      updateAttachment(null);
      selectedChannel = item; $('source-text').value = item.title;
      $('channel-clear').hidden = false; $('channel-search').open = false;
      $('channel-search-status').textContent = '已选择：' + item.author + '；点击生成后读取视频和评论。';
      inputChanged();
    });
    $('channel-results').append(button);
  }
  $('channel-search-status').textContent = items.length ? readyText : emptyText;
}

async function loadRecentChannels(silent = false) {
  if (state.busy || state.sharing || state.searching) return;
  state.searching = true; updateControls();
  if (!silent) $('channel-search-status').textContent = '正在读取本机微信最近打开的视频…';
  try {
    const data = await requestJSON('/api/channels/recent', {}, { timeout: 6000 });
    const items = Array.isArray(data.items) ? data.items : [];
    renderChannelItems(items, '暂未捕获最近视频；请先在电脑版微信点开目标视频号卡片一次。', '已读取最近打开的 ' + items.length + ' 条原视频，点击即可接入。');
  } catch (error) {
    if (!silent) $('channel-search-status').textContent = error.message;
  } finally {
    state.searching = false; updateControls();
  }
}

async function searchVideos() {
  if (state.busy || state.sharing || state.searching) return;
  state.searching = true; updateControls();
  $('channel-results').textContent = '';
  $('channel-search-status').textContent = '正在搜索视频号…';
  try {
    const data = await requestJSON('/api/channels/search?q=' + encodeURIComponent($('channel-keyword').value.trim()), {}, { timeout: 95000 });
    if (!Array.isArray(data.items)) throw new Error('搜索结果不完整。');
    renderChannelItems(data.items, '没有匹配结果，试试标题中的其他关键词。', '核对作者与标题，选择要回复的那条视频。');
  } catch (error) { $('channel-search-status').textContent = error.message; }
  finally { state.searching = false; updateControls(); }
}
$('channel-search-button').addEventListener('click', searchVideos);
$('channel-recent-button').addEventListener('click', () => loadRecentChannels(false));
$('channel-search').addEventListener('toggle', () => {
  if ($('channel-search').open && !$('channel-results').children.length) loadRecentChannels(true);
});
$('channel-keyword').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); searchVideos(); } });
$('channel-clear').addEventListener('click', () => { updateAttachment(null); $('source-text').value = ''; inputChanged(); });
$('translate-form').addEventListener('submit', event => { event.preventDefault(); generateReply(); });
$('source-text').addEventListener('input', inputChanged);
$('reply-context').addEventListener('input', inputChanged);
$('reply-context').addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); generateReply(); } });
$('regenerate-reply').addEventListener('click', generateReply);
$('choose-attachment').addEventListener('click', () => $('attachment-input').click());
$('source-text').addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); generateReply(); } });
$('try-example').addEventListener('click', () => {
  if (state.busy || state.sharing) return;
  state.exampleIndex = (state.exampleIndex + 1) % examples.length;
  $('source-text').value = examples[state.exampleIndex].text;
  inputChanged();
  $('source-text').focus();
});
$('mode-select').addEventListener('change', () => { state.modeSettled = true; setMode(); saveDraft(); });
$('clear-draft').addEventListener('click', clearDraft);
$('attachment-input').addEventListener('change', chooseAttachment);
const dropZone = document.querySelector('.input-panel');
dropZone.addEventListener('dragover', event => { event.preventDefault(); if (!state.busy) dropZone.classList.add('drop-active'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drop-active'));
dropZone.addEventListener('drop', async event => {
  event.preventDefault(); dropZone.classList.remove('drop-active');
  if (state.busy || state.sharing) return;
  const files = event.dataTransfer.files;
  if (files.length > 1) return showError('一次只放入一个视频或图片。');
  if (files.length === 1) return chooseAttachment(files[0]);
  const text = (event.dataTransfer.getData('text/uri-list').split('\n').filter(line => !line.startsWith('#')).join('\n') || event.dataTransfer.getData('text/plain')).trim();
  if (!text || Array.from(text).length > 6000) return showError('这个卡片没有提供可读取的文件或链接；可复制分享链接后粘贴。');
  updateAttachment(null); $('source-text').value = text; inputChanged();
});
$('inbound-accept').addEventListener('click', acceptInboundShare);
$('inbound-dismiss').addEventListener('click', () => dismissInboundShare(false));
$('inbound-return').addEventListener('click', () => dismissInboundShare(true));
$('return-source').addEventListener('click', returnToSource);
$('remove-attachment').addEventListener('click', () => { if (!state.busy && !state.sharing) updateAttachment(null); });
$('cancel-request').addEventListener('click', () => { if (state.controller) state.controller.abort(); });
$('copy-reply').addEventListener('click', copyReply);
$('share-reply').addEventListener('click', shareReply);
$('wechat-reply').addEventListener('click', shareWechatReply);
$('reply-text').addEventListener('input', () => {
  nativeWechat.lastShare = null;
  $('return-source').hidden = true;
  $('copy-status').textContent = '';
  updateControls();
  updateHistoryReply();
  saveDraft();
});
$('history-list').addEventListener('click', event => {
  const button = event.target.closest('[data-history-id]');
  if (button) openHistory(button.dataset.historyId);
});
$('clear-history').addEventListener('click', () => {
  if (state.busy || state.sharing) return;
  try { window.ZhiyiHistory.clear(localStorage); } catch { /* Storage may be unavailable. */ }
  state.currentHistoryId = null;
  renderHistory();
});
$('retry-init').addEventListener('click', initialize);
window.addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
restoreDraft();
renderHistory();
countInput();
updateControls();
initializeWechat();
initialize();
