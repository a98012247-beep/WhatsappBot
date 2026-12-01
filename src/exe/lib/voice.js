import dotenv from 'dotenv';
dotenv.config({ override: true });

const DEFAULT_DEEPGRAM_KEY = '3c27bbb843145baaa48fc9b653d97243b36f3fdc';

function getDeepgramKey() {
  return process.env.DEEPGRAM_API_KEY || DEFAULT_DEEPGRAM_KEY;
}

/**
 * Deepgram Aura Voices
 */
export const AURA_VOICES = [
  { id: 'aura-2-asteria-en', name: 'Asteria (Female - Aura-2 Latest)', gender: 'female' },
  { id: 'aura-luna-en', name: 'Luna (Female - Energetic)', gender: 'female' },
  { id: 'aura-stella-en', name: 'Stella (Female - Calm)', gender: 'female' },
  { id: 'aura-athena-en', name: 'Athena (Female - Authoritative)', gender: 'female' },
  { id: 'aura-hera-en', name: 'Hera (Female - Expressive)', gender: 'female' },
  { id: 'aura-helios-en', name: 'Helios (Male - Warm Friendly)', gender: 'male' },
  { id: 'aura-arcas-en', name: 'Arcas (Male - Natural Deep)', gender: 'male' },
  { id: 'aura-zeus-en', name: 'Zeus (Male - Strong Deep)', gender: 'male' },
  { id: 'aura-orion-en', name: 'Orion (Male - Calm Storyteller)', gender: 'male' },
  { id: 'aura-perseus-en', name: 'Perseus (Male - Energetic)', gender: 'male' }
];

/**
 * Transcribe WhatsApp Audio / Voice Note into text.
 * Primary: Deepgram Nova-3 (ultra-fast STT), with Whisper-medium fallback if empty.
 * Fallback: Groq Whisper-large-v3-turbo (only when Groq key is configured).
 *
 * @param {Buffer} audioBuffer - raw audio buffer from WhatsApp (ogg/opus, mp4, etc.)
 * @param {string} mimeType - e.g. 'audio/ogg; codecs=opus'
 * @returns {Promise<{ transcript: string, detectedLanguage: string, confidence: number }>}
 */
export async function transcribeAudio(audioBuffer, mimeType = 'audio/ogg') {
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error('Audio buffer is empty');
  }

  const errors = [];

  // ── Attempt 1: Deepgram Nova-3 (fastest), single fast retry on transient error ──
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await transcribeDeepgram(audioBuffer, mimeType, 'nova-3');
    } catch (e) {
      errors.push(`Deepgram nova-3 try ${attempt}: ${e.message}`);
      console.warn(`[stt] Deepgram nova-3 attempt ${attempt} failed:`, e.message);
      // If empty transcript (e.g. heavy Urdu speech), try whisper-medium right away instead of retrying nova-3
      if (e.message.includes('empty transcript')) {
        try {
          return await transcribeDeepgram(audioBuffer, mimeType, 'whisper-medium');
        } catch (wErr) {
          errors.push(`Deepgram whisper-medium: ${wErr.message}`);
        }
        break;
      }
      if (/HTTP 40[013]/.test(e.message)) break; // don't retry auth/bad-request
      if (attempt < 2) await new Promise(r => setTimeout(r, 250));
    }
  }

  // ── Attempt 2: Groq Whisper fallback (only if configured) ──
  const groqKey = await getConfiguredGroqKey();
  if (groqKey) {
    try {
      return await transcribeGroq(audioBuffer, mimeType, groqKey);
    } catch (e) {
      errors.push(`Groq: ${e.message}`);
      console.warn(`[stt] Groq failed:`, e.message);
    }
  }

  throw new Error(`Transcription failed on all providers. ${errors.join(' | ')}`);
}

async function getConfiguredGroqKey() {
  try {
    const { Store } = await import('./store.js');
    const config = Store.getConfig();
    return (config.ai?.groqKey || process.env.GROQ_API_KEY || '').trim();
  } catch {
    return (process.env.GROQ_API_KEY || '').trim();
  }
}

async function transcribeDeepgram(audioBuffer, mimeType, model = 'nova-3') {
  const apiKey = getDeepgramKey();
  const cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'audio/ogg';
  // Tighter timeout for responsive voice replies: 8s min, 25s max
  const timeout = Math.min(25000, Math.max(8000, Math.ceil(audioBuffer.length / 51200) * 1000));

  const url = `https://api.deepgram.com/v1/listen?model=${encodeURIComponent(model)}&smart_format=true&detect_language=true`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Token ${apiKey}`,
      'Content-Type': cleanMime || 'audio/ogg'
    },
    body: audioBuffer,
    signal: AbortSignal.timeout(timeout)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Deepgram HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const alt = data.results?.channels?.[0]?.alternatives?.[0];
  const transcript = (alt?.transcript || '').trim();
  if (!transcript) throw new Error('Deepgram returned empty transcript');

  return {
    transcript,
    detectedLanguage: alt?.languages?.[0] || data.results?.channels?.[0]?.detected_language || 'en',
    confidence: alt?.confidence || 0.9,
    provider: 'deepgram'
  };
}

async function transcribeGroq(audioBuffer, mimeType, apiKey) {
  if (!apiKey) throw new Error('Groq API key not configured');

  const cleanMime = mimeType ? mimeType.split(';')[0].trim() : 'audio/ogg';
  const ext = cleanMime.includes('ogg') ? 'ogg' : cleanMime.includes('mp4') ? 'm4a' : 'mp3';

  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: cleanMime }), `voice.${ext}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('response_format', 'json');

  const timeout = Math.min(25000, Math.max(8000, Math.ceil(audioBuffer.length / 51200) * 1000));

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(timeout)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Groq HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const transcript = (data.text || '').trim();
  if (!transcript) throw new Error('Groq returned empty transcript');

  return { transcript, detectedLanguage: 'auto', confidence: 0.9, provider: 'groq' };
}

// Small in-memory LRU cache for repeated short TTS replies (instant 0ms response)
const ttsCache = new Map();
const TTS_CACHE_MAX = 40;
export const DEFAULT_TTS_VOICE = 'aura-2-thalia-en';

function prepareSpokenText(raw) {
  return String(raw || '')
    .replace(/https?:\/\/[^\s]+/g, 'this link')
    .replace(/[*_~`#>\[\]()]/g, ' ')
    // Strip emojis / pictographs so TTS doesn't pause or read weird symbols
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // Make brand names & symbols pronounce naturally
    .replace(/\b(?:AwaisxBot|AwaxBot|AwaisAI)\b/gi, 'Awais Bot')
    .replace(/\s*\/\s*/g, ' or ')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s+[—–-]+\s+/g, ', ')
    .replace(/\n+/g, '. ')
    .replace(/\s{2,}/g, ' ')
    .slice(0, 2000)
    .trim();
}

/**
 * Convert Text to Human-like Voice Audio using Deepgram Aura-2 TTS
 * @param {string} text - text to speak
 * @param {string} voiceModel - e.g. 'aura-2-luna-en'
 * @param {object} [opts] - { format: 'opus' | 'mp3', bitRate: number }
 * @returns {Promise<Buffer>} - Audio buffer (48kbps OGG/Opus or MP3)
 */
export async function textToSpeech(text, voiceModel = DEFAULT_TTS_VOICE, opts = {}) {
  if (!text || typeof text !== 'string') {
    throw new Error('Text is required for TTS');
  }

  const cleanText = prepareSpokenText(text);
  if (!cleanText) throw new Error('Text is empty after formatting');

  const selectedVoice = voiceModel || DEFAULT_TTS_VOICE;
  const format = opts.format || 'opus';
  const bitRate = opts.bitRate || 48000;
  const cacheKey = `${selectedVoice}:${format}:${bitRate}:${cleanText}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    ttsCache.delete(cacheKey);
    ttsCache.set(cacheKey, cached);
    return cached;
  }

  const saveCache = (buf) => {
    if (cleanText.length <= 350 && buf && buf.length > 0) {
      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        ttsCache.delete(oldestKey);
      }
      ttsCache.set(cacheKey, buf);
    }
    return buf;
  };

  const apiKey = getDeepgramKey();

  // 1. Primary: Deepgram Aura-2 TTS at 48kbps OGG/Opus (natural human voice + crisp clarity, no metallic distortion)
  try {
    const formatParams = format === 'opus' ? `&encoding=opus&container=ogg&bit_rate=${bitRate}` : '';
    const url = `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(selectedVoice)}${formatParams}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Token ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text: cleanText }),
      signal: AbortSignal.timeout(8000)
    });

    if (res.ok) {
      const arrayBuf = await res.arrayBuffer();
      return saveCache(Buffer.from(arrayBuf));
    } else {
      const err = await res.text();
      console.warn(`Deepgram TTS HTTP ${res.status}:`, err);
    }
  } catch (err) {
    console.warn('Deepgram TTS exception, trying fallback:', err.message);
  }

  // 2. Fallback: Google Translate TTS (Fast MP3 fallback)
  try {
    const isUrdu = /[\u0600-\u06FF]/.test(cleanText);
    const lang = isUrdu ? 'ur' : 'en';
    const snippet = cleanText.slice(0, 200);
    const gUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(snippet)}&tl=${lang}&client=tw-ob`;

    const gRes = await fetch(gUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      },
      signal: AbortSignal.timeout(5000)
    });

    if (gRes.ok) {
      const arr = await gRes.arrayBuffer();
      return saveCache(Buffer.from(arr));
    }
  } catch (e) {
    console.warn('Google TTS fallback error:', e.message);
  }

  throw new Error('Unable to generate voice audio. Check Deepgram API Key.');
}


/**
 * Determine correct WhatsApp MIME type for audio buffer
 */
export function getAudioMimeType(buf) {
  if (buf && buf.length >= 4) {
    if (buf.slice(0, 4).toString('utf8') === 'OggS') {
      return 'audio/ogg; codecs=opus';
    }
  }
  return 'audio/mpeg';
}
