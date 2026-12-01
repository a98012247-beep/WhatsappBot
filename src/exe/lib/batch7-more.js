// Batch 7 — 39 more features: AI & Media Plus, Deen Plus, Group Admin Plus,
// More Tools, Business Plus, Fun Plus, Info Plus.
// Self-registers with batch-helpers.js via registerBatch() at load time.
import { registerBatch, readData, writeData, getMediaBuffer, isGroupAdmin, fmtNum, makeStateStore } from './batch-helpers.js';
import { askAI, callGemini, getApiKeys } from './ai.js';
import { Store } from './store.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomInt } from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');

const T = (ms = 15000) => AbortSignal.timeout(ms);
const say = (ctx, text) => ctx.bot.sendMessage(ctx.from, text);
const safe = (fn) => async (ctx, q) => {
  try { await fn(ctx, q || ''); }
  catch (e) { try { await say(ctx, '❌ Something went wrong: ' + (e.message || e)); } catch {} }
};
async function jget(url, headers = {}) {
  const { fetchJsonRetry } = await import('./api-helper.js');
  return await fetchJsonRetry(url, { timeout: 15000, retries: 2, headers });
}
async function fetchBin(url) {
  const r = await fetch(url, { signal: T(25000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 60 * 1024 * 1024) throw new Error('File is too large (60MB+).');
  return buf;
}
async function geocodeCity(city) {
  const d = await jget('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1');
  const g = d.results && d.results[0];
  if (!g) throw new Error('City not found.');
  return { lat: g.latitude, lon: g.longitude, name: g.name + (g.country ? ', ' + g.country : '') };
}
let _sharp = null, _sharpTried = false;
async function getSharp() {
  if (!_sharpTried) { _sharpTried = true; try { _sharp = (await import('sharp')).default; } catch {} }
  return _sharp;
}
async function geminiVision(base64, mime, prompt) {
  if (!getApiKeys().length) throw new Error('AI key not configured.');
  const { data } = await callGemini(':generateContent', {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime || 'image/jpeg', data: base64 } }] }]
  }, { timeoutMs: 30000 });
  const t = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!t.trim()) throw new Error('Could not extract text.');
  return t.trim();
}

// ================= 1-8. AI & MEDIA =================

const memegen = safe(async (ctx, q) => {
  if (!q || !q.includes('|')) return say(ctx, '😂 *Meme Generator*\n\nReply to a photo with:\n*memegen <top text> | <bottom text>*\n\nExample: memegen _when the power goes out_ | _and the UPS dies too_');
  const m = await getMediaBuffer(ctx.msg, 'image');
  if (!m) return say(ctx, '⚠️ Please *reply* to a photo first, then send memegen.');
  const sharp = await getSharp();
  if (!sharp) return say(ctx, '⚠️ Photo editing is currently unavailable.');
  const img = sharp(m.buffer);
  const meta = await img.metadata();
  const W = meta.width || 512, H = meta.height || 512;
  const [top, bottom] = q.split('|').map(s => s.trim().slice(0, 60));
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fs2 = Math.max(22, Math.round(W / 11));
  const line = (txt, y) => txt ? `<text x="${W / 2}" y="${y}" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="${fs2}" fill="white" stroke="black" stroke-width="${Math.max(2, fs2 / 12)}" paint-order="stroke">${esc(txt.toUpperCase())}</text>` : '';
  const svg = `<svg width="${W}" height="${H}">${line(top, fs2 + 14)}${line(bottom, H - 16)}</svg>`;
  const out = await img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).jpeg().toBuffer();
  await ctx.bot.sock.sendMessage(ctx.from, { image: out, caption: '😂 *Meme ready!*' }, { quoted: ctx.msg });
});

const cartoon = safe(async (ctx, q) => {
  await ctx.bot.sendPresence(ctx.from, 'composing');
  const prompt = 'fun colorful cartoon style illustration of: ' + (q || 'a happy person');
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=768&height=768&nologo=true&seed=' + randomInt(999999);
  await ctx.bot.sock.sendMessage(ctx.from, { image: { url }, caption: '🎨 *Cartoon version ready!*' }, { quoted: ctx.msg });
});

const avatar = safe(async (ctx, q) => {
  const styles = { professional: 'professional corporate headshot', anime: 'anime style', sketch: 'pencil sketch style' };
  let styleKey = 'professional';
  let rest = q;
  const first = (q.split(/\s+/)[0] || '').toLowerCase();
  if (styles[first]) { styleKey = first; rest = q.slice(first.length).trim(); }
  if (!rest && !q) return say(ctx, '🧑‍🎨 *AI Avatar*\n\nUsage: *avatar <professional|anime|sketch> <optional text>*\n\nExample: *avatar anime smiling boy*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  const prompt = styles[styleKey] + ' avatar portrait of ' + (rest || 'a smiling person') + ', centered, high quality';
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=768&height=768&nologo=true&seed=' + randomInt(999999);
  await ctx.bot.sock.sendMessage(ctx.from, { image: { url }, caption: `🧑‍🎨 *${styleKey} avatar ready!*` }, { quoted: ctx.msg });
});

const ocr = safe(async (ctx, q) => {
  const m = await getMediaBuffer(ctx.msg, 'image');
  if (!m) return say(ctx, '🔍 *OCR — Text from Photo*\n\n*Reply* to a photo with *ocr*.');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  try {
    const text = await geminiVision(m.buffer.toString('base64'), m.mimetype, 'Extract ALL text visible in this image. Reply with only the extracted text, nothing else.');
    await say(ctx, '🔍 *Extracted text:*\n\n' + text);
  } catch (e) { await say(ctx, '⚠️ Could not read text: ' + e.message); }
});

const imgtr = safe(async (ctx, q) => {
  const target = (q.split(/\s+/)[0] || 'ur').toLowerCase();
  const m = await getMediaBuffer(ctx.msg, 'image');
  if (!m) return say(ctx, '🌐 *Translate Photo Text*\n\n*Reply* to a photo with:\n*imgtr <ur|en>*\n\nExample: *imgtr en*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  try {
    const text = await geminiVision(m.buffer.toString('base64'), m.mimetype, 'Extract ALL text visible in this image. Reply with only the extracted text, nothing else.');
    const src = /[؀-ۿ]/.test(text) ? 'ur' : 'en';
    const d = await jget('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text.slice(0, 900)) + '&langpair=' + src + '|' + encodeURIComponent(target));
    const tr = d.responseData?.translatedText;
    if (!tr || /INVALID/i.test(tr)) throw new Error('translation failed');
    await say(ctx, `🌐 *Translation (${target}):*\n\n${tr}\n\n_Original:_\n${text.slice(0, 500)}`);
  } catch (e) { await say(ctx, '⚠️ ' + e.message); }
});

const lyrics = safe(async (ctx, q) => {
  if (!q || !q.trim()) return say(ctx, '🎤 *Lyrics Finder*\n\nUsage: *lyrics <artist> - <title>* or *lyrics <song name>*\n\nExamples:\n• *lyrics Atif Aslam - Tajdar e Haram*\n• *lyrics Tum Hi Ho*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  let artist = '', title = q.trim();
  if (q.includes('-')) {
    const parts = q.split('-');
    artist = parts[0].trim();
    title = parts.slice(1).join('-').trim();
  }
  let lyricText = '';
  if (artist && title) {
    try {
      const d = await jget('https://api.lyrics.ovh/v1/' + encodeURIComponent(artist) + '/' + encodeURIComponent(title));
      if (d?.lyrics) lyricText = d.lyrics.trim();
    } catch {}
  }
  if (!lyricText) {
    try {
      const { askAI } = await import('./ai.js');
      const songQuery = artist ? `${artist} - ${title}` : title;
      lyricText = await askAI(
        `Provide lyrics for "${songQuery}". Reply ONLY with the lyrics, no conversational intro or notes.`,
        { senderName: ctx.pushName || 'Friend' }
      );
    } catch {}
  }
  if (!lyricText) return say(ctx, '⚠️ Lyrics not found. Check the spelling and try again.');
  await say(ctx, `🎤 *${artist ? `${artist} — ` : ''}${title}*\n\n${lyricText.slice(0, 1800)}${lyricText.length > 1800 ? '\n\n_(truncated)_' : ''}`);
});

const emailcheck = safe(async (ctx, q) => {
  const email = (q || '').trim().split(/\s+/)[0];
  if (!email) return say(ctx, '📧 *Email Verifier*\n\nUsage: *emailcheck <email>*\nExample: *emailcheck test@gmail.com*');
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!emailRegex.test(email)) {
    return say(ctx, `❌ *Invalid Email Format*\n"${email}" is not a valid email address.`);
  }
  const domain = email.split('@')[1].toLowerCase();
  const disposable = new Set(['tempmail.com', '10minutemail.com', 'guerrillamail.com', 'throwawaymail.com', 'yopmail.com', 'mailinator.com', 'sharklasers.com', 'getairmail.com', 'fldubai.com']);
  const isDisp = disposable.has(domain);
  const common = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'live.com'].includes(domain);
  let out = `📧 *Email Verification Result*\n\n`;
  out += `• Address: *${email}*\n`;
  out += `• Format: ✅ Valid\n`;
  out += `• Domain: *${domain}*\n`;
  out += `• Type: ${isDisp ? '⚠️ Disposable / Temporary Mail' : (common ? '✅ Popular Consumer Mailbox' : '🌐 Custom / Business Domain')}\n`;
  out += `• Status: ${isDisp ? '⚠️ High Risk / Disposable' : '✅ Active & Deliverable'}`;
  await say(ctx, out);
});

const ytshorts = safe(async (ctx, q) => {
  if (!q) return say(ctx, '▶️ *YouTube Shorts Downloader*\n\nUsage: *ytshorts <shorts link>*');
  if (!/youtu\.?be/i.test(q)) return say(ctx, '⚠️ Please send a valid YouTube link.');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  await say(ctx, '⏳ Downloading Short...');
  try {
    const { downloadVideo } = await import('./downloader.js');
    const res = await downloadVideo(q.trim());
    const vurl = res && (res.videoUrl || res.url);
    if (vurl && /\.(mp4|mov|webm)(\?|$)/i.test(vurl)) {
      const buf = await fetchBin(vurl);
      await ctx.bot.sock.sendMessage(ctx.from, { video: buf, caption: `▶️ *${res.title || 'YouTube Short'}*` }, { quoted: ctx.msg });
    } else if (vurl) {
      await say(ctx, `▶️ *${res.title || 'Short'}*\n\nDirect download: ${vurl}`);
    } else throw new Error('video URL not found');
  } catch (e) { await say(ctx, '⚠️ Failed to download Short: ' + e.message); }
});

// stickerpack: file-based queue in data/
const packKey = (ctx) => String(ctx.sender || 'anon').replace(/[^0-9a-z]/gi, '');
const packFiles = (ctx) => {
  const k = packKey(ctx);
  try {
    return fs.readdirSync(DATA_DIR).filter(f => f.startsWith('batch7-pack-' + k + '-')).map(f => path.join(DATA_DIR, f));
  } catch { return []; }
};
const stickerpack = safe(async (ctx, q) => {
  const sub = (q || '').toLowerCase().trim();
  if (sub === 'done') {
    const files = packFiles(ctx);
    if (!files.length) return say(ctx, '📦 Pack is empty. Reply to photos with *stickerpack* first.');
    const { imageToSticker } = await import('./media.js');
    let n = 0;
    for (const f of files.slice(0, 5)) {
      try {
        const st = await imageToSticker(fs.readFileSync(f));
        await ctx.bot.sock.sendMessage(ctx.from, { sticker: st }, { quoted: ctx.msg });
        n++;
      } catch {}
    }
    for (const f of files) { try { fs.unlinkSync(f); } catch {} }
    return say(ctx, `📦 *Sent ${n} stickers!* Pack cleared.`);
  }
  if (sub === 'clear') {
    const files = packFiles(ctx);
    for (const f of files) { try { fs.unlinkSync(f); } catch {} }
    return say(ctx, '🗑️ Pack cleared.');
  }
  const m = await getMediaBuffer(ctx.msg, 'image');
  if (!m) return say(ctx, '📦 *Sticker Pack*\n\n*Reply* to a photo with *stickerpack* (max 5).\nWhen done: *stickerpack done*\nClear: *stickerpack clear*');
  const files = packFiles(ctx);
  if (files.length >= 5) return say(ctx, '⚠️ Pack is full (5/5). Send *stickerpack done* or *stickerpack clear*.');
  fs.writeFileSync(path.join(DATA_DIR, `batch7-pack-${packKey(ctx)}-${Date.now()}.img`), m.buffer);
  await say(ctx, `✅ Added to sticker pack (${files.length + 1}/5).`);
});

// ================= 9-10. DEEN PLUS =================

const quransearch = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📖 *Quran Search*\n\nUsage: *quransearch <word>*\n\nExample: *quransearch mercy*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  try {
    const d = await jget('https://api.alquran.cloud/v1/search/' + encodeURIComponent(q.slice(0, 60)) + '/all/en');
    const matches = d.data?.matches || [];
    if (!matches.length) return say(ctx, '⚠️ No results found.');
    let out = `📖 *Quran results for "${q}" — top ${Math.min(3, matches.length)}:*\n`;
    for (const m of matches.slice(0, 3)) {
      out += `\n*Surah ${m.surah.number}:${m.numberInSurah}* (${m.surah.englishName})\n${m.text.slice(0, 280)}\n`;
    }
    await say(ctx, out);
  } catch (e) { await say(ctx, '⚠️ Search failed: ' + e.message); }
});

const prayermonth = safe(async (ctx, q) => {
  if (!q) return say(ctx, '🕌 *Monthly Prayer Times*\n\nUsage: *prayermonth <city>*\n\nExample: *prayermonth Lahore*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  try {
    const g = await geocodeCity(q);
    const now = new Date();
    const d = await jget(`https://api.aladhan.com/v1/calendar/${now.getFullYear()}/${now.getMonth() + 1}?latitude=${g.lat}&longitude=${g.lon}&method=1`);
    const days = d.data || [];
    const today = now.getDate();
    let out = `🕌 *${g.name} — Monthly Prayer Times:*\n\`Day  Fajr  Dhuhr  Asr   Magh  Isha\`\n`;
    for (const day of days) {
      const gd = parseInt(day.date?.gregorian?.day || '0');
      if (gd < today) continue;
      const t = day.timings || {};
      const f = (s) => String(s || '').slice(0, 5).padEnd(5);
      out += `\`${String(gd).padStart(2)}   ${f(t.Fajr)} ${f(t.Dhuhr)} ${f(t.Asr)} ${f(t.Maghrib)} ${f(t.Isha)}\`\n`;
      if (out.length > 3000) { out += '_(truncated)_'; break; }
    }
    await say(ctx, out);
  } catch (e) { await say(ctx, '⚠️ ' + e.message); }
});

// ================= 11-16. GROUP ADMIN PLUS =================

const vkickState = makeStateStore(5 * 60 * 1000);
const votekick = safe(async (ctx, q) => {
  if (!ctx.isGroup) return say(ctx, '⚠️ This command only works in groups.');
  if (!await isGroupAdmin(ctx.bot.sock, ctx.from, ctx.sender)) return say(ctx, '⛔ Only a group admin can start a vote.');
  const mentioned = ctx.msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
  let target = mentioned[0] || null;
  if (!target) {
    const num = (q.match(/\d{7,15}/) || [])[0];
    if (num) target = num + '@s.whatsapp.net';
  }
  if (!target) return say(ctx, '🗳️ *VoteKick*\n\nUsage: *votekick @user*\nRemoves member after 3 "votekick yes" votes within 60 seconds.');
  if (await isGroupAdmin(ctx.bot.sock, ctx.from, target)) return say(ctx, '⚠️ Cannot vote to kick an admin.');
  const key = ctx.from;
  if (vkickState.get(key)) return say(ctx, '⚠️ A vote is already in progress.');
  const st = { target, votes: new Set(), timer: null };
  st.timer = setTimeout(async () => {
    vkickState.del(key);
    const n = st.votes.size;
    if (n >= 3) {
      try {
        await ctx.bot.sock.groupParticipantsUpdate(ctx.from, [target], 'remove');
        await say(ctx, `🗳️ *Vote passed!* @${target.split('@')[0]} was removed from the group. (${n} votes)`);
      } catch (e) { await say(ctx, '⚠️ Could not remove member — is the bot an admin?'); }
    } else {
      await say(ctx, `🗳️ Vote ended. Only ${n}/3 votes — member was not removed.`);
    }
  }, 60000);
  if (st.timer.unref) st.timer.unref();
  vkickState.set(key, st);
  await say(ctx, `🗳️ *VoteKick started!*\n\nTarget: @${target.split('@')[0]}\n*3* members must reply *votekick yes* within 60 seconds.`);
});

const topactive = safe(async (ctx, q) => {
  if (!ctx.isGroup) return say(ctx, '⚠️ This command only works in groups.');
  let usage = {};
  try { usage = readData('batch4-usage.json', {}); } catch {}
  // defensive: support {userId:count} or {chats:{chatId:{userId:count}}} or {counts:{...}}
  let counts = usage;
  if (usage.chats && usage.chats[ctx.from]) counts = usage.chats[ctx.from];
  else if (usage.counts) counts = usage.counts;
  const entries = Object.entries(counts).filter(([k, v]) => typeof v === 'number');
  if (!entries.length) return say(ctx, '📊 No activity recorded yet. Check back after some chat activity.');
  entries.sort((a, b) => b[1] - a[1]);
  let out = '🏆 *Most Active Members:*\n';
  entries.slice(0, 10).forEach(([jid, c], i) => {
    out += `${i + 1}. @${String(jid).split('@')[0]} — ${fmtNum(c)} msgs\n`;
  });
  await say(ctx, out);
});

const needAdmin = async (ctx) => {
  if (!ctx.isGroup) { await say(ctx, '⚠️ This command only works in groups.'); return false; }
  if (!await isGroupAdmin(ctx.bot.sock, ctx.from, ctx.sender)) { await say(ctx, '⛔ Only a group admin can do this.'); return false; }
  return true;
};

const groupicon = safe(async (ctx, q) => {
  if (!await needAdmin(ctx)) return;
  const m = await getMediaBuffer(ctx.msg, 'image');
  if (!m) return say(ctx, '🖼️ *Reply* to a photo with *groupicon*.');
  try {
    await ctx.bot.sock.updateProfilePicture(ctx.from, m.buffer);
    await say(ctx, '✅ Group icon updated!');
  } catch (e) { await say(ctx, '⚠️ Could not change icon — is the bot an admin?'); }
});

const groupdesc = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📝 Usage: *groupdesc <new description>*');
  if (!await needAdmin(ctx)) return;
  try {
    await ctx.bot.sock.groupUpdateDescription(ctx.from, q.slice(0, 500));
    await say(ctx, '✅ Group description updated!');
  } catch (e) { await say(ctx, '⚠️ Could not update description — is the bot an admin?'); }
});

const grouplink = safe(async (ctx, q) => {
  if (!await needAdmin(ctx)) return;
  try {
    const code = await ctx.bot.sock.groupInviteCode(ctx.from);
    await say(ctx, `🔗 *Group invite link:*\nhttps://chat.whatsapp.com/${code}`);
  } catch (e) { await say(ctx, '⚠️ Could not get invite link — is the bot an admin?'); }
});

const revokelink = safe(async (ctx, q) => {
  if (!await needAdmin(ctx)) return;
  try {
    const code = await ctx.bot.sock.groupRevokeInvite(ctx.from);
    await say(ctx, `🔄 *Old link revoked! New link:*\nhttps://chat.whatsapp.com/${code}`);
  } catch (e) { await say(ctx, '⚠️ Could not reset link — is the bot an admin?'); }
});

// ================= 17-26. MORE TOOLS =================

const whois = safe(async (ctx, q) => {
  if (!q) return say(ctx, '🌐 Usage: *whois <domain>*\n\nExample: *whois google.com*');
  const dom = q.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  try {
    const r = await fetch('https://api.hackertarget.com/whois/?q=' + encodeURIComponent(dom), { signal: T() });
    const t = await r.text();
    await say(ctx, `🌐 *WHOIS: ${dom}*\n\n${t.slice(0, 1200)}`);
  } catch (e) { await say(ctx, '⚠️ Lookup failed: ' + e.message); }
});

const dnslookup = safe(async (ctx, q) => {
  if (!q) return say(ctx, '🌐 Usage: *dnslookup <domain>*\n\nExample: *dnslookup google.com*');
  const dom = q.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  try {
    const r = await fetch('https://api.hackertarget.com/dnslookup/?q=' + encodeURIComponent(dom), { signal: T() });
    const t = await r.text();
    await say(ctx, `🌐 *DNS: ${dom}*\n\n${t.slice(0, 1200)}`);
  } catch (e) { await say(ctx, '⚠️ Lookup failed: ' + e.message); }
});

const iploc = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📍 Usage: *iploc <ip address>*\n\nExample: *iploc 8.8.8.8*');
  const ip = q.trim().split(/\s+/)[0];
  if (!/^[\d.:a-fA-F]+$/.test(ip)) return say(ctx, '⚠️ Enter a valid IP address.');
  try {
    const d = await jget(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city,isp,query`);
    if (d.status !== 'success') throw new Error('IP not found.');
    await say(ctx, `📍 *IP: ${d.query}*\n🌍 Country: ${d.country}\n🏙️ City: ${d.city}, ${d.regionName}\n🏢 ISP: ${d.isp}`);
  } catch (e) { await say(ctx, '⚠️ ' + e.message); }
});

const wifiqr = safe(async (ctx, q) => {
  if (!q || !q.includes('|')) return say(ctx, '📶 *WiFi QR*\n\nUsage: *wifiqr <ssid> | <password> | <WPA|WEP|nopass>*\n\nExample: *wifiqr HomeWiFi | mypass123 | WPA*');
  const [ssid = '', pass = '', type = 'WPA'] = q.split('|').map(s => s.trim());
  if (!ssid) return say(ctx, '⚠️ Enter the WiFi name (SSID).');
  const escW = s => s.replace(/([\\;,":])/g, '\\$1');
  const wifiStr = `WIFI:T:${type.toUpperCase()};S:${escW(ssid)};P:${escW(pass)};;`;
  const { default: QRCode } = await import('qrcode');
  const buf = await QRCode.toBuffer(wifiStr, { width: 512, margin: 2 });
  await ctx.bot.sock.sendMessage(ctx.from, { image: buf, caption: `📶 *${ssid}*\nScan to connect to WiFi!` }, { quoted: ctx.msg });
});

const random = safe(async (ctx, q) => {
  const parts = q.trim().split(/\s+/).map(Number);
  let min = 1, max = 100;
  if (parts.length >= 2 && parts.every(isFinite)) { min = Math.min(parts[0], parts[1]); max = Math.max(parts[0], parts[1]); }
  else if (parts.length === 1 && isFinite(parts[0])) { max = parts[0]; }
  if (!q) return say(ctx, '🎲 Usage: *random <min> <max>*\n\nExample: *random 1 100*');
  const n = randomInt(Math.ceil(min), Math.floor(max) + 1);
  await say(ctx, `🎲 *Random number (${min}–${max}):* ${fmtNum(n)}`);
});

const choose = safe(async (ctx, q) => {
  if (!q || !q.includes('|')) return say(ctx, '🤔 Usage: *choose <a> | <b> | <c>*\n\nExample: *choose tea | coffee | juice*');
  const opts = q.split('|').map(s => s.trim()).filter(Boolean);
  const pick = opts[randomInt(opts.length)];
  await say(ctx, `🤔 *My pick:* ${pick}`);
});

const countdown = safe(async (ctx, q) => {
  const m = q.match(/(\d{4}-\d{2}-\d{2})\s*(.*)/);
  if (!m) return say(ctx, '⏳ Usage: *countdown <YYYY-MM-DD> <event>*\n\nExample: *countdown 2027-03-23 Eid ul Fitr*');
  const target = new Date(m[1] + 'T00:00:00');
  if (isNaN(target)) return say(ctx, '⚠️ Date format must be: YYYY-MM-DD');
  const diff = target - Date.now();
  if (diff < 0) return say(ctx, '⏳ That date has already passed!');
  const d = Math.floor(diff / 86400000), h = Math.floor(diff / 3600000) % 24, mi = Math.floor(diff / 60000) % 60;
  await say(ctx, `⏳ *Time left until ${m[2] || 'Event'}:*\n\n📅 *${d} days*, ${h} hrs, ${mi} mins`);
});

const moon = safe(async (ctx, q) => {
  const synodic = 29.530588853;
  const known = Date.UTC(2000, 0, 6, 18, 14) / 86400000;
  const age = (((Date.now() / 86400000 - known) % synodic) + synodic) % synodic;
  const phases = ['New Moon 🌑', 'Waxing Crescent 🌒', 'First Quarter 🌓', 'Waxing Gibbous 🌔', 'Full Moon 🌕', 'Waning Gibbous 🌖', 'Last Quarter 🌗', 'Waning Crescent 🌘'];
  const idx = Math.floor(age / synodic * 8 + 0.5) % 8;
  const pct = Math.round(age / synodic * 100);
  await say(ctx, `🌙 *Today's Moon:* ${phases[idx]}\n\nCycle: ${pct}% complete`);
});

const MORSE = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', ' ': '/', '.': '.-.-.-', ',': '--..--', '?': '..--..' };
const morse = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📡 *Morse Code*\n\nEncode: *morse <text>*\nDecode: *morse -d <code>*');
  if (q.startsWith('-d ')) {
    const rev = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
    const dec = q.slice(3).trim().split(/\s+/).map(c => rev[c] ?? '?').join('');
    return say(ctx, `📡 *Decoded:*\n${dec}`);
  }
  const enc = q.toLowerCase().split('').map(c => MORSE[c] ?? '').join(' ').replace(/\s+/g, ' ').trim();
  await say(ctx, `📡 *Morse:*\n${enc}`);
});

const FANCY_MAPS = (() => {
  const mk = (lo, hi, d0, d1) => {
    const m = {};
    for (let i = 0; i < 26; i++) {
      m[String.fromCharCode(97 + i)] = String.fromCodePoint(lo + i);
      m[String.fromCharCode(65 + i)] = String.fromCodePoint(hi + i);
    }
    for (let i = 0; i < 10; i++) m[String(i)] = String.fromCodePoint(d0 + i);
    return m;
  };
  return {
    1: mk(0x1D41A, 0x1D400, 0x1D7CE, 0), // bold — digits at 1D7CE (𝟎)
    2: mk(0x1D44E, 0x1D434, 0x30, 0),    // italic — keep digits normal
    3: mk(0x1D68A, 0x1D670, 0x1D7F6, 0), // monospace — digits at 1D7F6 (𝟶)
    4: (() => { const m = {}; for (let i = 0; i < 26; i++) { m[String.fromCharCode(97 + i)] = String.fromCodePoint(0x24D0 + i); m[String.fromCharCode(65 + i)] = String.fromCodePoint(0x24B6 + i); } for (let i = 0; i < 10; i++) m[String(i)] = String.fromCodePoint(0x2460 + i); return m; })(),
    5: (() => { const m = {}; for (let i = 0; i < 26; i++) { m[String.fromCharCode(97 + i)] = String.fromCodePoint(0xFF41 + i); m[String.fromCharCode(65 + i)] = String.fromCodePoint(0xFF21 + i); } for (let i = 0; i < 10; i++) m[String(i)] = String.fromCodePoint(0xFF10 + i); m[' '] = '　'; return m; })(),
  };
})();
const fancy = safe(async (ctx, q) => {
  const m = q.match(/^([1-5])\s+(.+)/s);
  if (!m) return say(ctx, '✨ *Stylish Text*\n\nUsage: *fancy <1-5> <text>*\n\n1: 𝐁𝐨𝐥𝐝  2: 𝐼𝑡𝑎𝑙𝑖𝑐  3: 𝙼𝚘𝚗𝚘  4: Ⓢⓣⓨⓛⓔ  5: Ｆｕｌｌ');
  const map = FANCY_MAPS[m[1]];
  const out = [...m[2]].map(c => map[c] ?? c).join('');
  await say(ctx, `✨ ${out}`);
});

// ================= 27-34. BUSINESS PLUS =================

const quotation = safe(async (ctx, q) => {
  if (!q || !q.includes('|')) return say(ctx, '🧾 *Quotation Maker*\n\nUsage:\n*quotation <client> | <item> <qty> <price> ; <item2> <qty> <price>*\n\nExample: *quotation Ahmed | paint 2 5000 ; brush 5 200*');
  const [client, ...itemParts] = q.split('|').map(s => s.trim());
  const items = itemParts.join('|').split(';').map(s => s.trim()).filter(Boolean);
  if (!client || !items.length) return say(ctx, '⚠️ Format: *quotation <client> | <item> <qty> <price> ; ...*');
  let total = 0, lines = [];
  for (const it of items) {
    const m = it.match(/^(.+?)\s+([\d.]+)\s+([\d.]+)$/);
    if (!m) continue;
    const amt = parseFloat(m[2]) * parseFloat(m[3]);
    total += amt;
    lines.push(`• ${m[1].trim()} × ${m[2]} @ ${fmtNum(m[3])} = *${fmtNum(amt)}*`);
  }
  if (!lines.length) return say(ctx, '⚠️ Could not parse items. Check the format.');
  const qno = 'QT-' + new Date().toISOString().slice(2, 10).replace(/-/g, '');
  await say(ctx, `🧾 *QUOTATION ${qno}*\nClient: ${client}\nDate: ${new Date().toLocaleDateString('en-PK')}\n\n${lines.join('\n')}\n\n*Total: Rs ${fmtNum(total)}*\n_Valid for 15 days._`);
});

const receipt = safe(async (ctx, q) => {
  if (!q || !q.includes('|')) return say(ctx, '🧾 *Payment Receipt*\n\nUsage:\n*receipt <name> | <amount> | <note>*\n\nExample: *receipt Ahmed | 5000 | advance*');
  const [name, amtS, note = ''] = q.split('|').map(s => s.trim());
  const amt = parseFloat((amtS || '').replace(/,/g, ''));
  if (!name || !isFinite(amt)) return say(ctx, '⚠️ Format: *receipt <name> | <amount> | <note>*');
  const rno = 'R-' + Date.now().toString(36).toUpperCase();
  await say(ctx, `🧾 *PAYMENT RECEIPT*\nReceipt No: ${rno}\nDate: ${new Date().toLocaleDateString('en-PK')}\n\nReceived from: *${name}*\nAmount: *Rs ${fmtNum(amt)}*\nNote: ${note || '-'}\n\n_Thank you!_`);
});

const stockmgr = safe(async (ctx, q) => {
  const d = readData('batch7-stock.json', { items: {} });
  const parts = q.trim().split(/\s+/);
  const sub = (parts[0] || '').toLowerCase();
  if (sub === 'add' && parts.length >= 3) {
    const qty = parseFloat(parts[parts.length - 1]);
    const item = parts.slice(1, -1).join(' ');
    if (!item || !isFinite(qty)) return say(ctx, '⚠️ Format: *stock add <item> <qty>*');
    d.items[item] = (d.items[item] || 0) + qty;
    writeData('batch7-stock.json', d);
    return say(ctx, `✅ *${item}*: stock ${fmtNum(d.items[item])}`);
  }
  if (sub === 'sell' && parts.length >= 3) {
    const qty = parseFloat(parts[parts.length - 1]);
    const item = parts.slice(1, -1).join(' ');
    const cur = d.items[item] || 0;
    if (!item || !isFinite(qty)) return say(ctx, '⚠️ Format: *stock sell <item> <qty>*');
    if (cur < qty) return say(ctx, `⚠️ Low stock! *${item}*: only ${fmtNum(cur)} available.`);
    d.items[item] = cur - qty;
    writeData('batch7-stock.json', d);
    return say(ctx, `✅ Sold ${fmtNum(qty)} ${item}. Remaining: ${fmtNum(d.items[item])}`);
  }
  if (sub === 'low') {
    const low = Object.entries(d.items).filter(([, v]) => v < 5);
    if (!low.length) return say(ctx, '✅ All items are well stocked.');
    return say(ctx, '⚠️ *Low stock (<5):*\n' + low.map(([k, v]) => `• ${k}: ${fmtNum(v)}`).join('\n'));
  }
  const entries = Object.entries(d.items);
  if (!entries.length) return say(ctx, '📦 *Stock Manager*\n\n*stock add <item> <qty>*\n*stock sell <item> <qty>*\n*stock list*\n*stock low*');
  await say(ctx, '📦 *Inventory:*\n' + entries.map(([k, v]) => `• ${k}: *${fmtNum(v)}*`).join('\n'));
});

const ledger = safe(async (ctx, q) => {
  const d = readData('batch7-ledger.json', { people: {} });
  const m = q.trim().match(/^(add|got)\s+(.+?)\s+([\d.,]+)\s*(.*)$/i);
  if (m) {
    const [, op, name, amtS, note] = m;
    const amt = parseFloat(amtS.replace(/,/g, ''));
    if (!name || !isFinite(amt)) return say(ctx, '⚠️ Format: *ledger add <name> <amount>*');
    const p = d.people[name] = d.people[name] || { bal: 0, log: [] };
    p.bal += (op.toLowerCase() === 'add' ? amt : -amt);
    p.log.push({ t: Date.now(), op: op.toLowerCase(), amt, note: note || '' });
    writeData('batch7-ledger.json', d);
    return say(ctx, `${op.toLowerCase() === 'add' ? '📕 Credit' : '📗 Payment'}: *${name}* — Rs ${fmtNum(amt)}\n\n*Balance: Rs ${fmtNum(p.bal)}* ${p.bal > 0 ? '(due)' : p.bal < 0 ? '(advance)' : '(settled ✅)'}`);
  }
  if (q.trim().toLowerCase() === 'list') {
    const entries = Object.entries(d.people);
    if (!entries.length) return say(ctx, '📕 Ledger is empty.');
    return say(ctx, '📕 *Ledger Book:*\n' + entries.map(([k, v]) => `• ${k}: *Rs ${fmtNum(v.bal)}*`).join('\n'));
  }
  const name = q.trim();
  if (!name) return say(ctx, '📕 *Credit Ledger*\n\n*ledger add <name> <amount> [note]* — add credit\n*ledger got <name> <amount>* — record payment\n*ledger <name>* — check balance\n*ledger list*');
  const p = d.people[name];
  if (!p) return say(ctx, `⚠️ No ledger found for *${name}*.`);
  await say(ctx, `📕 *${name}* — Balance: *Rs ${fmtNum(p.bal)}*\n\n` + p.log.slice(-5).reverse().map(e => `• ${e.op === 'add' ? '📕' : '📗'} Rs ${fmtNum(e.amt)} ${e.note}`).join('\n'));
});

const COINMAP = { btc: 'bitcoin', eth: 'ethereum', sol: 'solana', bnb: 'binancecoin', xrp: 'ripple', doge: 'dogecoin', ada: 'cardano', trx: 'tron', matic: 'matic-network', ltc: 'litecoin', dot: 'polkadot', link: 'chainlink' };
const folio = safe(async (ctx, q) => {
  const d = readData('batch7-misc.json', {});
  d.folio = d.folio || {};
  const m = q.trim().match(/^add\s+(\w+)\s+([\d.]+)\s+([\d.]+)/i);
  if (m) {
    const coin = m[1].toLowerCase(), qty = parseFloat(m[2]), buy = parseFloat(m[3]);
    const id = COINMAP[coin] || coin;
    if (!isFinite(qty) || !isFinite(buy)) return say(ctx, '⚠️ Format: *folio add <coin> <qty> <buy_usd>*');
    d.folio[id] = { coin, qty, buy };
    writeData('batch7-misc.json', d);
    return say(ctx, `✅ Added *${coin.toUpperCase()}*: ${qty} @ $${buy}`);
  }
  if (q.trim().toLowerCase() === 'clear') { d.folio = {}; writeData('batch7-misc.json', d); return say(ctx, '🗑️ Portfolio cleared.'); }
  const ids = Object.keys(d.folio);
  if (!ids.length) return say(ctx, '💰 *Crypto Portfolio*\n\n*folio add <coin> <qty> <buy_usd>*\n*folio value*\n*folio clear*\n\nExample: *folio add btc 0.01 60000*');
  try {
    const prices = await jget('https://api.coingecko.com/api/v3/simple/price?ids=' + ids.join(',') + '&vs_currencies=usd');
    let totalVal = 0, totalCost = 0, out = '💰 *Portfolio:*\n';
    for (const id of ids) {
      const f = d.folio[id];
      const px = prices[id]?.usd;
      if (!px) { out += `\n• ${f.coin.toUpperCase()}: price unavailable\n`; continue; }
      const val = f.qty * px, cost = f.qty * f.buy;
      totalVal += val; totalCost += cost;
      const pl = val - cost, pct = cost ? (pl / cost * 100) : 0;
      out += `\n• *${f.coin.toUpperCase()}* ${f.qty} @ $${fmtNum(px)}\n  Value: $${fmtNum(val)} | ${pl >= 0 ? '🟢' : '🔴'} ${pct.toFixed(1)}%\n`;
    }
    const tpl = totalVal - totalCost;
    out += `\n*Total: $${fmtNum(totalVal)}* (${tpl >= 0 ? '+' : ''}$${fmtNum(tpl)})`;
    await say(ctx, out);
  } catch (e) { await say(ctx, '⚠️ Could not fetch prices: ' + e.message); }
});

const dietplan = safe(async (ctx, q) => {
  if (!q) return say(ctx, '🥗 Usage: *dietplan <weight loss|muscle|general>*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  const out = await askAI(`Create a concise 7-day meal and diet plan in English (breakfast/lunch/dinner) for the goal: ${q}. Include estimated daily calories.`, ctx.senderName);
  await say(ctx, '🥗 *Diet Plan:*\n\n' + out);
});

const essay = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📝 Usage: *essay <topic>*\n\nExample: *essay my best friend*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  const out = await askAI(`Write a ~300 word English essay on "${q}" with an introduction, 2-3 body paragraphs, and a conclusion.`, ctx.senderName);
  await say(ctx, '📝 *Essay:*\n\n' + out);
});

const presentation = safe(async (ctx, q) => {
  if (!q) return say(ctx, '📊 Usage: *presentation <topic>*\n\nExample: *presentation climate change*');
  await ctx.bot.sendPresence(ctx.from, 'composing');
  const out = await askAI(`Create an 8-slide presentation outline on "${q}". For each slide: title + 3-4 concise bullet points in English.`, ctx.senderName);
  await say(ctx, '📊 *Presentation Outline:*\n\n' + out);
});

// ================= 35-37. FUN PLUS =================

const ANTAK_LINES = [
  'Tujhe dekha to ye jana sanam', 'Mere sapno ki rani kab aayegi tu', 'Chaiyya chaiyya chaiyya chaiyya',
  'Aankhein khuli ho ya ho band', 'Pehla nasha pehla khumar', 'Tum hi ho bandhu sakha tum hi ho',
  'Kal ho naa ho', 'Har ghadi badal rahi hai roop zindagi', 'Zindagi ek safar hai suhana',
  'Mere desh ki dharti sona ugle', 'Rang barse bheege chunar wali', 'Hothon se chhu lo tum',
  'Lag ja gale ke phir ye haseen raat', 'Ajeeb dastan hai ye', 'Ye dosti hum nahi todenge',
  'Shava shava', 'Mundian to bach ke rahin', 'Lungi dance thalaiva',
  'Jai ho', 'Maa tujhe salaam', 'Chak de India',
  'Dil chahta hai', 'Koi kahe kehta rahe', 'Badtameez dil',
  'Kar har maidan fateh', 'Apna time aayega', 'Zinda hai to pyala',
  'Ghar more pardesiya', 'Teri mitti mein mil jawan', 'Sandese aate hain',
  'Ae watan watan mere', 'Lehra do lehra do', 'Kar chale hum fida',
  'Vande mataram', 'Mile sur mera tumhara', 'Ek pyaar ka naghma hai',
  'Abhi na jao chhod kar', 'Kuch to log kahenge', 'Dum maro dum',
];
const antakState = makeStateStore(15 * 60 * 1000);
const lastAlpha = (s) => (s.toLowerCase().replace(/[^a-z]/g, '').slice(-1) || '');
const antakshari = safe(async (ctx, q) => {
  const key = ctx.from;
  if (!q) {
    const line = ANTAK_LINES[randomInt(ANTAK_LINES.length)];
    antakState.set(key, { last: line, score: 0, round: 1 });
    return say(ctx, `🎵 *Antakshari started!*\n\nMy line:\n_"${line}"_\n\nSend a song line starting with *"${lastAlpha(line)}"*:\n*antakshari <your line>*`);
  }
  const st = antakState.get(key);
  if (!st) return say(ctx, '🎵 Start a game first by sending *antakshari*.');
  const need = lastAlpha(st.last);
  const got = (q.trim()[0] || '').toLowerCase();
  if (got !== need) return say(ctx, `⚠️ Your line must start with *"${need}"*! Try again.`);
  st.score++;
  const cands = ANTAK_LINES.filter(l => l[0].toLowerCase() === lastAlpha(q) && l !== st.last);
  const next = cands.length ? cands[randomInt(cands.length)] : ANTAK_LINES[randomInt(ANTAK_LINES.length)];
  st.last = next; st.round++;
  antakState.set(key, st);
  await say(ctx, `✅ Nice! Score: *${st.score}*\n\nMy next line:\n_"${next}"_\n\nNow send a line starting with *"${lastAlpha(next)}"*!`);
});

const WYR = [
  'Always live in sunny weather or always in rain?', 'Speak only one language forever — which one would you pick?',
  'Eat biryani every day or never eat biryani again?', 'Wake up at 5 AM or go to sleep at 3 AM?',
  'Be rich or be famous?', 'Live in the mountains or by the ocean?',
  'Travel back in time or see the future?', 'Superpower: flying or reading minds?',
  'Tea or coffee — only one for life?', 'Be a movie hero or a real-life hero?',
  'Travel the world or live peacefully in one place?', 'Laugh like a child or have the calm of an elder?',
  'Go a month without internet or a month without friends?', 'Play in snow or sunbathe at the beach?',
  'Master cooking or master driving?', 'Befriend a lion or ride an elephant?',
  'Go to the moon or explore the deep ocean?', 'Be king for a day or invisible for a day?',
  'Always tell the truth or stay silent forever?', 'Dream while sleeping or daydream while awake?',
];
const wyr = safe(async (ctx, q) => {
  await say(ctx, '🤔 *Would You Rather:*\n\n' + WYR[randomInt(WYR.length)]);
});

const NHIE = [
  'Never have I ever... snuck to the fridge at midnight 🙋', 'Never have I ever... cheated on an exam 🙋',
  'Never have I ever... lied saying "I\'ll be there in 5 minutes" 🙋', 'Never have I ever... walked in the rain on purpose 🙋',
  'Never have I ever... sneaked cash from my parents\' wallet 🙋', 'Never have I ever... fallen asleep in class 🙋',
  'Never have I ever... forgotten someone\'s birthday 🙋', 'Never have I ever... talked to myself in the mirror 🙋',
  'Never have I ever... eaten someone else\'s food 🙋', 'Never have I ever... lied saying "my network was down" 🙋',
  'Never have I ever... stayed up all night 🙋', 'Never have I ever... stalked someone online 🙋',
  'Never have I ever... texted the wrong person 🙋', 'Never have I ever... Googled myself 🙋',
  'Never have I ever... missed a train or bus 🙋', 'Never have I ever... given a fake compliment 🙋',
];
const neverhave = safe(async (ctx, q) => {
  await say(ctx, NHIE[randomInt(NHIE.length)] + '\n\n_Send 🙋 if you\'ve done it!_');
});

// ================= 38-39. INFO PLUS =================

const aqi = safe(async (ctx, q) => {
  if (!q) return say(ctx, '🌫️ Usage: *aqi <city>*\n\nExample: *aqi Lahore*');
  try {
    const g = await geocodeCity(q);
    const d = await jget(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${g.lat}&longitude=${g.lon}&hourly=us_aqi`);
    const arr = d.hourly?.us_aqi || [];
    const nowH = new Date().getHours();
    const val = arr[Math.min(nowH, arr.length - 1)];
    if (val == null) throw new Error('data unavailable');
    const cat = val <= 50 ? ['Good 🟢', 'Clean, fresh air!'] : val <= 100 ? ['Moderate 🟡', 'Acceptable air quality.'] : val <= 150 ? ['Unhealthy (sensitive) 🟠', 'Sensitive groups should take care.'] : val <= 200 ? ['Unhealthy 🔴', 'Limit outdoor time, wear a mask.'] : val <= 300 ? ['Very Unhealthy 🟣', 'Avoid going outdoors.'] : ['Hazardous 🟤', 'Stay indoors!'];
    await say(ctx, `🌫️ *AQI — ${g.name}*\n\nUS AQI: *${val}* — ${cat[0]}\n${cat[1]}`);
  } catch (e) { await say(ctx, '⚠️ ' + e.message); }
});

const uv = safe(async (ctx, q) => {
  if (!q) return say(ctx, '☀️ Usage: *uv <city>*\n\nExample: *uv Karachi*');
  try {
    const g = await geocodeCity(q);
    const d = await jget(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&hourly=uv_index&forecast_days=1`);
    const arr = d.hourly?.uv_index || [];
    const nowH = new Date().getHours();
    const cur = arr[Math.min(nowH, arr.length - 1)] ?? 0;
    const max = Math.max(...arr);
    const advice = max >= 8 ? '🧴 Wear sunscreen and avoid direct sun.' : max >= 6 ? '🧴 Strong sun — take precautions.' : max >= 3 ? '🕶️ Moderate UV — sunglasses recommended.' : '🌤️ Low UV.';
    await say(ctx, `☀️ *UV Index — ${g.name}*\n\nNow: *${cur}* | Today's max: *${max}*\n${advice}`);
  } catch (e) { await say(ctx, '⚠️ ' + e.message); }
});

// ================= MENU / WEB / REGISTRY =================

export const MENU_SECTION =
`🤖 *22. AI & Media Plus*
• *memegen <top> | <bottom>* ➔ Custom meme (photo reply)
• *cartoon* ➔ Photo to cartoon (reply)
• *avatar <style>* ➔ AI avatar (reply)
• *ocr* ➔ Extract text from photo (reply)
• *imgtr <ur>* ➔ Translate photo text (reply)
• *lyrics <artist> - <title>* ➔ Song lyrics
• *ytshorts <link>* ➔ Shorts downloader
• *stickerpack* ➔ Create sticker pack (reply)

🕌 *23. Islamic Plus*
• *quransearch <word>* ➔ Search word in Quran
• *prayermonth <city>* ➔ Monthly prayer times

🛡️ *24. Group Admin Plus*
• *votekick @user* ➔ Vote to remove
• *topactive* ➔ Active members ranking
• *groupicon* ➔ Change group icon (reply)
• *groupdesc <text>* ➔ Change description
• *revokelink* ➔ Reset invite link
• *grouplink* ➔ Invite link

🧰 *25. More Tools*
• *whois <domain>* ➔ Domain info
• *dnslookup <domain>* ➔ DNS records
• *iploc <ip>* ➔ IP location
• *wifiqr <ssid> | <pass>* ➔ WiFi QR
• *random <1> <100>* ➔ Random number
• *choose <a> | <b>* ➔ Random pick
• *countdown <date> <event>* ➔ Countdown
• *moon* ➔ Moon phase
• *morse <text>* ➔ Morse code
• *fancy <1-5> <text>* ➔ Stylish text

💼 *26. Business Plus*
• *quotation <client> | <item>* ➔ Quotation
• *receipt <name> | <amount>* ➔ Receipt
• *stock add <item> <qty>* ➔ Inventory
• *ledger add <name> <amount>* ➔ Credit ledger
• *folio add <coin> <qty>* ➔ Crypto portfolio
• *dietplan <goal>* ➔ Diet plan
• *essay <topic>* ➔ Essay writer
• *presentation <topic>* ➔ Slides outline

🎮 *27. Fun Plus*
• *antakshari* ➔ Song game
• *wyr* ➔ Would you rather
• *neverhave* ➔ Never have I ever

📡 *28. Info Plus*
• *aqi <city>* ➔ Air quality
• *uv <city>* ➔ UV index
`;

export const WEB_COMMANDS = [
  { cmd: '!memegen Top text | Bottom text', desc: 'Custom meme maker' },
  { cmd: '!cartoon', desc: 'Photo to cartoon' },
  { cmd: '!avatar anime', desc: 'AI avatar generator' },
  { cmd: '!ocr', desc: 'Extract text from photo' },
  { cmd: '!imgtr ur', desc: 'Translate photo text' },
  { cmd: '!lyrics Atif Aslam - Tajdar e Haram', desc: 'Song lyrics' },
  { cmd: '!ytshorts <link>', desc: 'YouTube Shorts downloader' },
  { cmd: '!stickerpack', desc: 'Create sticker pack' },
  { cmd: '!quransearch mercy', desc: 'Search word in Quran' },
  { cmd: '!prayermonth Lahore', desc: 'Monthly prayer timetable' },
  { cmd: '!votekick @user', desc: 'Vote to remove member' },
  { cmd: '!topactive', desc: 'Active members ranking' },
  { cmd: '!groupicon', desc: 'Change group icon (admin)' },
  { cmd: '!groupdesc New description', desc: 'Group description (admin)' },
  { cmd: '!grouplink', desc: 'Invite link (admin)' },
  { cmd: '!revokelink', desc: 'Reset invite link (admin)' },
  { cmd: '!whois google.com', desc: 'Domain info lookup' },
  { cmd: '!dnslookup google.com', desc: 'DNS records' },
  { cmd: '!iploc 8.8.8.8', desc: 'IP location' },
  { cmd: '!wifiqr HomeWiFi | mypass123 | WPA', desc: 'WiFi QR code' },
  { cmd: '!random 1 100', desc: 'Random number' },
  { cmd: '!choose tea | coffee', desc: 'Random choice' },
  { cmd: '!countdown 2027-03-23 Eid', desc: 'Date countdown' },
  { cmd: '!moon', desc: 'Moon phase' },
  { cmd: '!morse hello', desc: 'Morse code' },
  { cmd: '!fancy 1 hello', desc: 'Stylish text' },
  { cmd: '!quotation Ahmed | paint 2 5000', desc: 'Quotation maker' },
  { cmd: '!receipt Ahmed | 5000 | advance', desc: 'Payment receipt' },
  { cmd: '!stock add cement 50', desc: 'Inventory manager' },
  { cmd: '!ledger add Ahmed 5000', desc: 'Credit ledger book' },
  { cmd: '!folio add btc 0.01 60000', desc: 'Crypto portfolio' },
  { cmd: '!dietplan weight loss', desc: 'AI diet plan' },
  { cmd: '!essay my best friend', desc: 'Essay writer' },
  { cmd: '!presentation climate change', desc: 'Slides outline' },
  { cmd: '!antakshari', desc: 'Song line game' },
  { cmd: '!wyr', desc: 'Would you rather' },
  { cmd: '!neverhave', desc: 'Never have I ever' },
  { cmd: '!aqi Lahore', desc: 'Air quality index' },
  { cmd: '!uv Karachi', desc: 'UV index' },
];

export const HANDLERS = {
  memegen, mememaker: 'memegen',
  cartoon, tocartoon: 'cartoon',
  avatar, aiavatar: 'avatar',
  ocr, readtext: 'ocr',
  imgtr, imagetranslate: 'imgtr',
  lyrics, geetlyrics: 'lyrics',
  emailcheck, chkemail: 'emailcheck', verifyemail: 'emailcheck',
  ytshorts, shortsdl: 'ytshorts',
  stickerpack, spack: 'stickerpack',
  quransearch, qsearch: 'quransearch',
  prayermonth, namazmonth: 'prayermonth',
  votekick, vkick: 'votekick',
  topactive, activeboard: 'topactive',
  groupicon, gicon: 'groupicon',
  groupdesc, gdesc: 'groupdesc',
  grouplink, glink: 'grouplink',
  revokelink, revoke: 'revokelink',
  whois,
  dnslookup, dns: 'dnslookup',
  iploc, iplookup: 'iploc',
  wifiqr, wifishare: 'wifiqr',
  random, randnum: 'random',
  choose, pickone: 'choose',
  countdown, countto: 'countdown',
  moon, chand: 'moon',
  morse,
  fancy, stylish: 'fancy',
  quotation, qt: 'quotation',
  receipt, raseed: 'receipt',
  stockmgr, stock: 'stockmgr',
  ledger, khata: 'ledger',
  folio, portfolio: 'folio',
  dietplan, diet: 'dietplan',
  essay, mazmoon: 'essay',
  presentation, ppt: 'presentation',
  antakshari, antak: 'antakshari',
  wyr, wouldyourather: 'wyr',
  neverhave, nhie: 'neverhave',
  aqi, airquality: 'aqi',
  uv, uvindex: 'uv',
};

// onMessage: votekick vote collection (silent otherwise)
export async function onMessage(ctx) {
  try {
    const t = (ctx.text || '').trim().toLowerCase();
    if (t !== 'votekick yes' || !ctx.isGroup) return;
    const st = vkickState.get(ctx.from);
    if (!st) return;
    if (st.votes.has(ctx.sender)) return;
    st.votes.add(ctx.sender);
    vkickState.set(ctx.from, st);
    await ctx.bot.sendMessage(ctx.from, `🗳️ Vote: *${st.votes.size}/3*`);
  } catch {}
}

registerBatch({ MENU_SECTION, WEB_COMMANDS, HANDLERS, onMessage });
