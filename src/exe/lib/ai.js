import { Store } from './store.js';
import { recordMessage, clearUserMemory } from './memory.js';

// ---- Conversation memory (2026-10-13, Hudson's order: bot forgot context).
// Per-sender rolling history, last 10 messages (5 exchanges). In-memory;
// survives as long as the process lives.
const convoHistory = new Map(); // senderId -> [{role:'user'|'assistant', content}]
const MAX_HISTORY = 10;

export function getHistory(senderId) {
  return convoHistory.get(senderId) || [];
}

// Hydrate in-memory history from persistent disk (call before askAI).
// diskKey: the key used in persistent storage (may differ from memory key,
// e.g. guide uses senderId+':guide' in memory but base senderId on disk).
export async function ensureHistoryLoaded(senderId, diskKey = null) {
  if (convoHistory.has(senderId)) return; // already loaded
  const lookupKey = diskKey || senderId;
  try {
    const memMod = await import('./memory.js');
    const diskHistory = memMod.getHistory(lookupKey, 10);
    if (diskHistory.length > 0) {
      const mapped = diskHistory.map(m => ({
        role: m.role === 'bot' ? 'assistant' : 'user',
        content: m.text,
      }));
      convoHistory.set(senderId, mapped.slice(-10));
      console.log(`💾 [Memory] Hydrated ${mapped.length} messages for ${senderId}`);
    } else {
      convoHistory.set(senderId, []); // mark as loaded (empty)
    }
  } catch (e) {
    convoHistory.set(senderId, []);
  }
}

export function pushHistory(senderId, role, content) {
  if (!senderId) return;
  const h = convoHistory.get(senderId) || [];
  h.push({ role, content: String(content).slice(0, 2000) });
  while (h.length > MAX_HISTORY) h.shift();
  convoHistory.set(senderId, h);
  try {
    recordMessage(senderId, role === 'assistant' ? 'bot' : 'user', content);
  } catch {}
}

export function clearHistory(senderId) {
  convoHistory.delete(senderId);
  try {
    clearUserMemory(senderId);
  } catch {}
}

// ---- Multi-key pool: rotation + cooldown fallback ---------------------------
// Keys are read from config ai.apiKey (or GEMINI_API_KEY), separated by
// comma / newline / space / semicolon. Requests rotate across keys so load
// spreads; a key that hits 429/quota cools down for 5 minutes and is skipped.
let keyCursor = 0;
const keyCooldown = new Map(); // key -> epoch ms until which it is skipped
const COOLDOWN_MS = 5 * 60 * 1000;

export function getApiKeys() {
  const config = Store.getConfig();
  const rawKey = config.ai?.apiKey || process.env.GEMINI_API_KEY || '';
  return String(rawKey)
    .split(/[\s,;\n]+/)
    .map(k => k.trim().replace(/^["']|["']$/g, ''))
    .filter(k => k.length > 10);
}

function pickKeyOrder(keys) {
  const now = Date.now();
  const order = [];
  for (let i = 0; i < keys.length; i++) {
    const idx = (keyCursor + i) % keys.length;
    if ((keyCooldown.get(keys[idx]) || 0) > now) continue; // cooling down
    order.push(idx);
  }
  if (!order.length) for (let i = 0; i < keys.length; i++) order.push((keyCursor + i) % keys.length);
  return order;
}

function coolDown(key, ms = COOLDOWN_MS) {
  keyCooldown.set(key, Date.now() + ms);
}
const TRANSIENT_COOLDOWN_MS = 60 * 1000;

// ---- Groq (cheap + fast OpenAI-compatible LLM) ------------------------------
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'qwen/qwen3.8-27b'; // llama-3.3-70b-versatile retired by Groq (404); gpt-oss models are reasoning-only (empty content) — qwen answers directly
let groqCooldownUntil = 0;

export function getGroqKey() {
  const config = Store.getConfig();
  const raw = config.ai?.groqKey || process.env.GROQ_API_KEY || '';
  const k = String(raw).trim().replace(/^["']|["']$/g, '');
  return k.length > 10 ? k : '';
}

/**
 * Chat via Groq (OpenAI-compatible). Throws GROQ_HTTP_<status>|GROQ_NETWORK.
 * @returns { text }
 */
export async function callGroq(messages, { timeoutMs = 12000, maxTokens = 400 } = {}) {
  const key = getGroqKey();
  if (!key) throw new Error('NO_GROQ_KEY');
  if (Date.now() < groqCooldownUntil) throw new Error('GROQ_COOLDOWN');
  try {
    const res = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({ model: GROQ_MODEL, messages, max_tokens: maxTokens, temperature: 0.7 }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return { text };
      throw new Error('GROQ_EMPTY');
    }
    const errText = await res.text().catch(() => '');
    console.warn(`[groq] [${GROQ_MODEL}] HTTP ${res.status}`);
    if (res.status === 429 || res.status >= 500) groqCooldownUntil = Date.now() + TRANSIENT_COOLDOWN_MS;
    const e = new Error(`GROQ_HTTP_${res.status}`);
    e.detail = { status: res.status, text: errText };
    throw e;
  } catch (err) {
    if (err.message && err.message.startsWith('GROQ_')) throw err;
    const e = new Error('GROQ_NETWORK');
    e.detail = { status: 0, text: err.message || String(err) };
    throw e;
  }
}

function getModels(configured, { fast = false } = {}) {
  if (fast) {
    return [
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-flash-lite-latest',
      configured && configured.includes('3.') ? configured : 'gemini-3.6-flash'
    ].filter((v, i, a) => a.indexOf(v) === i);
  }
  return [
    configured && configured.includes('3.') ? configured : 'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.7-flash',
    'gemini-3.8-flash'
  ].filter((v, i, a) => a.indexOf(v) === i);
}

/**
 * POST to Gemini with automatic key rotation + model-level fallback on 5xx/timeout/404.
 * @returns { data, keyIdx, keyCount, model }
 * @throws Error('NO_API_KEY') | Error('GEMINI_HTTP_<status>'|'GEMINI_NETWORK') with .detail
 */
export async function callGemini(path, payload, { timeoutMs = 12000, fast = false } = {}) {
  const config = Store.getConfig();
  const keys = getApiKeys();
  if (!keys.length) throw new Error('NO_API_KEY');
  const models = getModels(config.ai?.model, { fast });
  let lastError = null;

  for (const keyIdx of pickKeyOrder(keys)) {
    const key = keys[keyIdx];
    let keyQuotaBlocked = false;
    for (const m of models) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}${path}?key=${key}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (res.ok) {
          keyCursor = (keyIdx + 1) % keys.length; // rotate: next request starts at next key
          const data = await res.json().catch(() => ({}));
          return { data, keyIdx, keyCount: keys.length, model: m };
        }
        const errText = await res.text().catch(() => '');
        console.warn(`[gemini] key#${keyIdx + 1}/${keys.length} (${key.slice(0, 8)}...) [${m}] HTTP ${res.status}`);
        lastError = { status: res.status, text: errText };
        if (res.status === 401 || res.status === 403 || errText.includes('API_KEY_INVALID')) {
          if (res.status === 403) coolDown(key);
          break; // auth/permission error -> try next key
        }
        if (res.status === 429) {
          keyQuotaBlocked = true;
          continue; // 429 can be per-model RPM -> try next fallback model on same key
        }
        keyQuotaBlocked = false;
        // 5xx (503 high demand), 404, or model-specific 400 -> try next model in fallback chain!
        continue;
      } catch (err) {
        keyQuotaBlocked = false;
        console.warn(`[gemini] key#${keyIdx + 1}/${keys.length} [${m}] network/timeout:`, err.message || err);
        lastError = { status: 0, text: err.message || String(err) };
        continue; // network/timeout on this model -> try next fallback model!
      }
    }
    if (keyQuotaBlocked) coolDown(key);
  }
  const e = new Error(lastError && lastError.status ? `GEMINI_HTTP_${lastError.status}` : 'GEMINI_NETWORK');
  e.detail = lastError;
  throw e;
}

let _getUserContext = null;

export async function askAI(prompt, opts = {}) {
  // opts: { senderId, senderName, systemPrompt, fast, maxTokens } — senderName string also accepted for back-compat
  const senderName = typeof opts === 'string' ? opts : (opts.senderName || 'Friend');
  const senderId = typeof opts === 'string' ? null : opts.senderId;
  const isFast = typeof opts === 'object' && !!opts.fast;
  const maxTokens = (typeof opts === 'object' && opts.maxTokens) || (isFast ? 160 : 350);
  const config = Store.getConfig();
  const keys = getApiKeys();

  // User personalization (2026-10-13): include who the user is (cached dynamic import)
  let userCtx = '';
  try {
    if (!_getUserContext) {
      const mod = await import('./onboarding.js');
      _getUserContext = mod.getUserContext;
    }
    userCtx = _getUserContext(senderId);
  } catch (e) {}

  const systemPrompt =
    (typeof opts === 'object' && opts.systemPrompt) ||
    config.ai?.systemPrompt ||
    'You are AwaisxBot, a friendly, natural, and witty WhatsApp assistant. ' +
    'Reply in clear, concise, natural English like a helpful friend on WhatsApp. ' +
    'Avoid robotic formatting or double dashes (--). Keep emojis minimal (1-2 max). ' +
    'Be casual, warm, and brief. Remember previous conversation context when available.' +
    (userCtx ? ` ${userCtx}` : '');

  // Hydrate persistent history from disk if not yet loaded in memory
  if (senderId) {
    try {
      await ensureHistoryLoaded(senderId);
    } catch {}
  }

  // Record user turn, build history-aware messages
  pushHistory(senderId, 'user', prompt);
  const history = getHistory(senderId);

  const finish = (text) => {
    const clean = String(text || '').replace(/--+/g, ' - ').trim();
    pushHistory(senderId, 'assistant', clean);
    return clean;
  };

  if (keys.length === 0 && !getGroqKey()) {
    return finish(
      `Hi ${senderName}! I'm in demo mode because no AI API key is configured yet.\n\n` +
      `Add an API key in the dashboard to enable full AI chat.`
    );
  }

  // Groq first (fast + cheap), Gemini multi-key pool as fallback
  if (getGroqKey()) {
    try {
      const groqMessages = [
        { role: 'system', content: systemPrompt },
        ...history.slice(0, -1).map(h => ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: h.content
        })),
        { role: 'user', content: `User (${senderName}): ${prompt}` }
      ];
      const { text } = await callGroq(groqMessages, { timeoutMs: isFast ? 7000 : 12000, maxTokens });
      return finish(text);
    } catch (e) {
      console.warn('[ai] groq failed, falling back to gemini:', e.message);
    }
  }

  if (keys.length === 0) {
    return finish(`Hi ${senderName}! AI service is busy right now, please try again shortly.`);
  }

  // Gemini: fold history into one prompt (single-turn API)
  const historyText = history.slice(0, -1)
    .map(h => `${h.role === 'assistant' ? 'AwaisxBot' : 'User'}: ${h.content}`)
    .join('\n');
  const fullPrompt = `System Instruction: ${systemPrompt}\n` +
    (historyText ? `Previous conversation:\n${historyText}\n` : '') +
    `User (${senderName}): ${prompt}`;
  const generationConfig = { maxOutputTokens: maxTokens, temperature: 0.7 };
  if (isFast) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  const payload = {
    contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
    generationConfig
  };

  try {
    let res;
    try {
      res = await callGemini(':generateContent', payload, { timeoutMs: isFast ? 9000 : 14000, fast: isFast });
    } catch (firstErr) {
      // Fallback cleanly if selected model rejects thinkingConfig
      if (isFast && firstErr?.detail?.status === 400 && payload.generationConfig.thinkingConfig) {
        delete payload.generationConfig.thinkingConfig;
        res = await callGemini(':generateContent', payload, { timeoutMs: 9000, fast: true });
      } else {
        throw firstErr;
      }
    }
    const { data } = res;
    let candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (candidate) return finish(candidate);
    if (opts.throwOnError) throw new Error('EMPTY_AI_RESPONSE');
    return finish("Couldn't generate a reply right now. Please try again.");
  } catch (e) {
    if (opts.throwOnError) throw e;
    if (e.message === 'NO_API_KEY') {
      return finish(`Hi ${senderName}! I'm in demo mode because no Gemini API key is configured.`);
    }
    const lastError = e.detail || {};
    if (lastError.text) {
      try {
        const json = JSON.parse(lastError.text);
        const msg = json.error?.message || json.error?.status;
        if (msg) {
          if (msg.includes('API_KEY_INVALID') || lastError.status === 400 || lastError.status === 401) {
            return finish(`Invalid Google API key (${msg}). Please update your API key in the dashboard.`);
          }
          return finish(`Sorry, the AI is busy right now. Please try again in a moment! 🤖`);
        }
      } catch (_) {}
      return finish(`Sorry, the AI took too long to respond. Please try again in a moment!`);
    }
    return finish("Oops, something went wrong. Please try again in a moment!");
  }
}
