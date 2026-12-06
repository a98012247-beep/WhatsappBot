process.env.YTDL_NO_UPDATE = '1';
import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');
import { ttdl, igdl, fbdown, twitter, youtube, pinterest, capcut, yts } from 'btch-downloader';
import rahadPkg from 'rahad-all-downloader-v2';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';

const execFileAsync = promisify(execFile);
const alldl = rahadPkg.alldl || rahadPkg.default?.alldl;

// In-Memory Ultra-Fast Video Cache (30 min TTL)
const videoCache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000;

function getCached(url) {
  const item = videoCache.get(url);
  if (item && Date.now() - item.time < CACHE_TTL_MS) {
    return { ...item.data, cached: true, sourcePageUrl: url };
  }
  return null;
}

export function invalidateVideoCache(url) {
  if (url && typeof url === 'string') {
    videoCache.delete(url.trim());
  }
}

function isValidMediaUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    if (!u.hostname || !u.hostname.includes('.') || !/^[a-z0-9.-]+$/i.test(u.hostname)) return false;
    if (/^(?:www\.)?snapsave\.app$/i.test(u.hostname) && (!u.pathname || u.pathname === '/')) return false;
    return true;
  } catch {
    return false;
  }
}

async function raceValid(tasks) {
  const checked = tasks.map(p =>
    Promise.resolve(p).then(res => {
      if (res && res.success && (res.buffer || isValidMediaUrl(res.videoUrl))) {
        return res;
      }
      throw new Error('Invalid or empty media URL');
    })
  );
  return await Promise.any(checked);
}

function setCache(url, data) {
  if (!data || data.buffer) return; // Don't retain raw multi-MB buffers in cache
  if (videoCache.size > 500) {
    const keys = Array.from(videoCache.keys()).slice(0, 50);
    keys.forEach(k => videoCache.delete(k));
  }
  videoCache.set(url, { time: Date.now(), data });
}

// Top Verified Public Cobalt Instances
// (2026-10-13: all instances dead — emptied so races skip Cobalt instantly)
const COBALT_SERVERS = [];

async function querySingleCobalt(srv, url, platform) {
  const res = await fetch(`${srv}/`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    },
    body: JSON.stringify({
      url,
      videoQuality: '1080'
    }),
    signal: AbortSignal.timeout(3000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  let vUrl = null;
  if (data.status === 'tunnel' || data.status === 'redirect') {
    vUrl = data.url;
  } else if (data.status === 'picker' && Array.isArray(data.picker)) {
    const item = data.picker.find(p => p.type === 'video') || data.picker[0];
    vUrl = item?.url;
  }
  if (vUrl && typeof vUrl === 'string') {
    return {
      success: true,
      source: `${platform} (Cobalt)`,
      title: `${platform} Video`,
      videoUrl: vUrl,
      thumbnail: null
    };
  }
  throw new Error('No video stream in Cobalt response');
}

/**
 * Concurrently queries all Cobalt instances in parallel
 * Whichever answers first wins; never waits sequentially
 */
async function queryCobalt(url, platform = 'Video') {
  const tasks = COBALT_SERVERS.map(srv => querySingleCobalt(srv, url, platform));
  return await raceValid(tasks);
}

/**
 * SnapSave response unpacker (reconstructs obfuscated HTML payload)
 */
function decodeSnapSave(data) {
  const match = data.match(/\}\s*\(\s*\"([^\"]+)\"\s*,\s*(\d+)\s*,\s*\"([^\"]+)\"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)\s*\)/);
  if (!match) return null;
  const [_, h, uStr, n, tStr, eStr, rStr] = match;
  const t = parseInt(tStr, 10);
  const e = parseInt(eStr, 10);

  function decodeBase(d, b1, b2) {
    const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+/'.split('');
    const hArr = chars.slice(0, b1);
    const iArr = chars.slice(0, b2);
    let j = d.split('').reverse().reduce((acc, char, idx) => {
      if (hArr.indexOf(char) !== -1) {
        return acc + hArr.indexOf(char) * Math.pow(b1, idx);
      }
      return acc;
    }, 0);
    let k = '';
    while (j > 0) {
      k = iArr[j % b2] + k;
      j = Math.floor((j - (j % b2)) / b2);
    }
    return k || '0';
  }

  let result = '';
  for (let i = 0, len = h.length; i < len; i++) {
    let s = '';
    while (i < len && h[i] !== n[e]) {
      s += h[i];
      i++;
    }
    for (let j = 0; j < n.length; j++) {
      s = s.replaceAll(n[j], j.toString());
    }
    result += String.fromCharCode(decodeBase(s, e, 10) - t);
  }
  return decodeURIComponent(escape(result));
}

/**
 * Direct SnapSave Video Stream Resolver (Facebook, Instagram)
 * Ultra-fast CDN extraction directly into WhatsApp
 */
async function querySnapSave(url, platform = 'Facebook') {
  const res = await fetch('https://snapsave.app/action.php?lang=en', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Referer': 'https://snapsave.app/',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ url }),
    signal: AbortSignal.timeout(6000)
  });
  if (!res.ok) throw new Error(`SnapSave HTTP ${res.status}`);
  const text = await res.text();
  const decoded = decodeSnapSave(text);
  if (!decoded) throw new Error('SnapSave decode failed');

  const htmlMatch = decoded.match(/innerHTML\s*=\s*\"([\s\S]+?)\"\s*;\s*document/);
  if (!htmlMatch) throw new Error('SnapSave innerHTML not found');
  const html = htmlMatch[1].replace(/\\\"/g, '"').replace(/\\\//g, '/').replace(/\\'/g, "'");

  // Score table rows so HD/1080p/720p always beats SD/360p
  const rowMatches = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  let bestUrl = null;
  let bestScore = -1;
  for (const [, rowHtml] of rowMatches) {
    const linkM = rowHtml.match(/href\s*=\s*\"([^\"]+)\"/i);
    const link = linkM?.[1];
    if (!link || !isValidMediaUrl(link) || !(link.includes('rapidcdn.app') || link.includes('.mp4') || link.includes('fbcdn.net') || link.includes('cdninstagram.com'))) {
      continue;
    }
    const rowLower = rowHtml.toLowerCase();
    let score = 10;
    if (/\b1080p?\b|full\s*hd/.test(rowLower)) score = 100;
    else if (/\bhd\b|high/.test(rowLower)) score = 80;
    else if (/\b720p?\b/.test(rowLower)) score = 70;
    else if (/\b480p?\b/.test(rowLower)) score = 40;
    else if (/\b360p?\b|\bsd\b/.test(rowLower)) score = 20;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = link;
    }
  }

  const hrefs = [...html.matchAll(/href\s*=\s*\"([^\"]+)\"/g)].map(m => m[1]);
  const videoUrl = bestUrl || hrefs.find(h => isValidMediaUrl(h) && (h.includes('rapidcdn.app') || h.includes('.mp4') || h.includes('fbcdn.net') || h.includes('cdninstagram.com')));
  if (videoUrl) {
    return {
      success: true,
      source: `${platform} (SnapSave)`,
      title: `${platform} Video`,
      videoUrl,
      thumbnail: null
    };
  }
  throw new Error('SnapSave no video stream found');
}

/**
 * Local High-Performance yt-dlp Video Stream Resolver (prefers highest MP4 up to 1080p)
 */
async function queryYtDlp(url, platform = 'Video') {
  try {
    const { stdout } = await execFileAsync('yt-dlp', [
      '-g',
      '-f', 'best[height<=1080][ext=mp4]/best[ext=mp4]/best',
      '--no-playlist',
      '--no-warnings',
      url
    ], { timeout: 12000 });
    const streamUrl = stdout.trim().split('\n')[0];
    if (streamUrl && streamUrl.startsWith('http')) {
      return {
        success: true,
        source: `${platform} (yt-dlp)`,
        title: `${platform} Video`,
        videoUrl: streamUrl,
        thumbnail: null
      };
    }
  } catch (e) {
    throw new Error(`yt-dlp: ${e.message}`);
  }
  throw new Error('yt-dlp no video stream found');
}

/**
 * Download & mux crisp HD MP4 (1080p/720p/480p H.264 + AAC) via yt-dlp + ffmpeg in a single fast pass.
 * Automatically picks the highest resolution under WhatsApp's 64MB inline video limit.
 */
async function downloadYtDlpHd(url, platform = 'YouTube') {
  const tmpId = `awax_hd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = path.join(os.tmpdir(), `${tmpId}.mp4`);
  try {
    const fmt =
      'bv*[height<=1080][vcodec^=avc1][filesize_approx<58M]+ba[ext=m4a]/' +
      'bv*[height<=720][vcodec^=avc1][filesize_approx<58M]+ba[ext=m4a]/' +
      'bv*[height<=480][vcodec^=avc1][filesize_approx<58M]+ba[ext=m4a]/' +
      'b[height<=1080][ext=mp4]/b[ext=mp4]/b';

    const { stdout } = await execFileAsync('yt-dlp', [
      '-4',
      '--no-playlist',
      '--no-warnings',
      '--socket-timeout', '15',
      '--concurrent-fragments', '4',
      '--print', 'after_move:%(title)s|||%(height)s',
      '-f', fmt,
      '--merge-output-format', 'mp4',
      '--max-filesize', '90M',
      '-o', tmpPath,
      url
    ], { timeout: 300000 });

    if (fs.existsSync(tmpPath)) {
      const stat = fs.statSync(tmpPath);
      if (stat.size > 32768 && stat.size <= 95 * 1024 * 1024) {
        const buffer = fs.readFileSync(tmpPath);
        const metaLine = (stdout || '').trim().split('\n').pop() || '';
        const [rawTitle, rawHeight] = metaLine.split('|||');
        const heightLabel = rawHeight && /^\d+$/.test(rawHeight.trim()) ? `${rawHeight.trim()}p HD` : 'HD';
        return {
          success: true,
          source: `${platform} (${heightLabel})`,
          title: (rawTitle || `${platform} Video`).trim().slice(0, 100),
          buffer,
          videoUrl: null,
          thumbnail: null
        };
      }
    }
    throw new Error('yt-dlp HD download produced no valid file');
  } finally {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
  }
}

/**
 * Resolves shortlinks / mobile redirects (e.g. facebook.com/share/v/..., fb.watch/..., pin.it/...)
 */
async function resolveRedirectUrl(url) {
  try {
    if (/pin\.it\//i.test(url)) {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(4500)
      });
      if (res.url && res.url.startsWith('http')) return res.url;
      return url;
    }
    if (!/facebook\.com\/share\/|fb\.watch\//i.test(url)) return url;
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      },
      signal: AbortSignal.timeout(3500)
    });
    const loc = res.headers.get('location');
    if (loc && loc.startsWith('http')) return loc;
  } catch (e) {}
  return url;
}

function parseRahadData(res, defaultSource = 'Universal Video') {
  if (!res || !res.data) return null;
  const d = res.data;
  const dl = d.download || {};
  // Prefer highest-resolution HD streams first before falling back to SD
  const vUrl =
    dl.hd ||
    dl.no_watermark ||
    d.videoUrl ||
    dl.video ||
    dl.url ||
    dl.sd ||
    dl.watermark;

  if (vUrl && typeof vUrl === 'string') {
    const isImage = dl.type === 'image' || /\.(jpe?g|png|webp)($|\?)/i.test(vUrl);
    return {
      success: true,
      mediaType: isImage ? 'image' : 'video',
      source: d.source || defaultSource,
      title: d.title || (isImage ? 'Photo' : 'Video Stream'),
      videoUrl: vUrl,
      thumbnail: d.thumbnail || null
    };
  }
  return null;
}

/**
 * Ultra-Fast Multi-Engine Video Downloader
 * Concurrently races multiple high-speed backends to return the fastest direct MP4 stream!
 */
export async function downloadVideo(url) {
  if (!url || typeof url !== 'string') {
    throw new Error('Please provide a valid video link.');
  }

  const cleanUrl = url.trim();

  // Instant Cache Check (0ms response for duplicate or recent links)
  const cached = getCached(cleanUrl);
  if (cached) {
    console.log(`[DOWNLOAD] Cache HIT for: ${cleanUrl}`);
    return cached;
  }

  const startTime = Date.now();
  let result = null;

  // 1. Muse.ai / Skiv (Dedicated high-speed handler for muse.ai direct files & pages)
  if (/muse\.ai|skiv\.com/i.test(cleanUrl)) {
    result = await raceMuse(cleanUrl);
  }
  // 2. Direct Video Link (.mp4, .mov, .webm, etc.)
  else if (/\.(mp4|mov|webm|mkv|m4v)(\?.*)?$/i.test(cleanUrl)) {
    const directResult = {
      success: true,
      source: 'Direct MP4 Video',
      title: 'Direct MP4 Stream',
      videoUrl: cleanUrl,
      thumbnail: null
    };
    setCache(cleanUrl, directResult);
    return directResult;
  }

  // 3. TikTok (Concurrent race: TikWM + Tiklydown + Siputzx + Cobalt + Rahad + ttdl)
  else if (/tiktok\.com/i.test(cleanUrl)) {
    result = await raceTikTok(cleanUrl);
  }
  // 3. Instagram (Concurrent race: Direct Embed Scraper + Siputzx + GuruAPI + Cobalt + igdl + Rahad)
  else if (/instagram\.com/i.test(cleanUrl)) {
    result = await raceInstagram(cleanUrl);
  }
  // 4. Twitter / X (Concurrent race: vxtwitter + fxtwitter + Siputzx + Cobalt + twitter + Rahad)
  else if (/twitter\.com|x\.com/i.test(cleanUrl)) {
    result = await raceTwitter(cleanUrl);
  }
  // 5. YouTube (Concurrent race: Cobalt + Invidious Pool + Siputzx + youtube + Rahad)
  else if (/youtube\.com|youtu\.be/i.test(cleanUrl)) {
    result = await raceYouTube(cleanUrl);
  }
  // 6. Facebook (Concurrent race: Siputzx + GuruAPI + Cobalt + fbdown + Rahad)
  else if (/facebook\.com|fb\.watch/i.test(cleanUrl)) {
    result = await raceFacebook(cleanUrl);
  }
  // 7. Pinterest (images, GIFs, MP4 video pins, HLS Idea Pins, pin.it shortlinks, regional domains, pinimg CDN)
  else if (/pinterest\.[a-z.]+|pin\.it|pinimg\.com/i.test(cleanUrl)) {
    result = await racePinterest(cleanUrl);
  }
  // 8. CapCut
  else if (/capcut\.com/i.test(cleanUrl)) {
    result = await raceCapCut(cleanUrl);
  }
  // 9. All other websites (Snapchat, Threads, Likee, Kwai, Vimeo, Dailymotion, etc.)
  else {
    result = await downloadUniversal(cleanUrl);
  }

  if (result && (result.buffer || isValidMediaUrl(result.videoUrl))) {
    const elapsed = Date.now() - startTime;
    console.log(`[DOWNLOAD] Link resolved in ${elapsed}ms via ${result.source}`);
    setCache(cleanUrl, result);
    return { ...result, sourcePageUrl: cleanUrl };
  }

  throw new Error('Unable to extract MP4 video from this link. Please make sure the post is public.');
}

// --- FAST PARALLEL RACERS ---

let lastTikWmAt = 0;

async function queryTikWm(url, timeoutMs = 5000) {
  // Reserve 1.1s slot before awaiting so concurrent bursts don't hit TikWM's 1 req/s limit simultaneously
  const now = Date.now();
  const nextSlot = Math.max(now, lastTikWmAt + 1100);
  lastTikWmAt = nextSlot;
  if (nextSlot > now) await new Promise(r => setTimeout(r, nextSlot - now));

  const r = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await r.json();
  if (data.code === 0 && data.data) {
    const v = data.data;
    if (Array.isArray(v.images) && v.images.length > 0 && !v.hdplay && !v.play) {
      return {
        success: true,
        mediaType: 'image',
        source: 'TikTok (TikWM Photo)',
        title: v.title || 'TikTok Photo',
        videoUrl: v.images[0],
        thumbnail: v.cover || v.images[0],
        author: v.author?.nickname || v.author?.unique_id || 'TikTok Creator'
      };
    }
    const playUrl = v.hdplay || v.play || v.wmplay;
    if (playUrl) {
      const fullUrl = playUrl.startsWith('http') ? playUrl : `https://www.tikwm.com${playUrl}`;
      if (isValidMediaUrl(fullUrl)) {
        return {
          success: true,
          source: v.hdplay ? 'TikTok (TikWM HD)' : 'TikTok (TikWM)',
          title: v.title || 'TikTok Video',
          videoUrl: fullUrl,
          thumbnail: v.cover,
          author: v.author?.nickname || v.author?.unique_id || 'TikTok Creator',
          duration: v.duration ? `${v.duration}s` : null
        };
      }
    }
  }
  throw new Error(data?.msg || 'TikWM empty');
}

async function raceTikTok(url) {
  // Strip noisy tracking params on full TikTok URLs while keeping vm/vt shortlinks intact
  const ttCanon = url.match(/https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[^/?#]+\/(?:video|photo)\/\d+/i)?.[0] || url;

  // Prefer TikWM &hd=1 (1080p HD no-watermark) first so SD fallback mirrors don't beat it in a race
  try {
    return await queryTikWm(ttCanon, 5000);
  } catch {}

  const tasks = [];

  // Fallback Engine 1: Siputzx Fast Open Downloader API (supports hd, sd, and photo slideshows)
  tasks.push(
    fetch(`https://api.siputzx.my.id/api/d/tiktok?url=${encodeURIComponent(ttCanon)}`, { signal: AbortSignal.timeout(7000) })
      .then(r => r.json())
      .then(data => {
        const d = data.data || {};
        const v = d.video;
        const vUrl =
          v?.hd?.url ||
          (typeof v?.hd === 'string' ? v.hd : null) ||
          v?.noWatermark?.url ||
          (typeof v?.noWatermark === 'string' ? v.noWatermark : null) ||
          v?.sd?.url ||
          (typeof v?.sd === 'string' ? v.sd : null) ||
          (typeof v === 'string' ? v : null) ||
          d.hd ||
          d.play ||
          data.result?.video;
        if (isValidMediaUrl(vUrl)) {
          return {
            success: true,
            source: v?.hd ? 'TikTok (Siputzx HD)' : 'TikTok (Siputzx API)',
            title: d.description || d.title || 'TikTok Video',
            videoUrl: vUrl,
            thumbnail: d.cover || null
          };
        }
        if (Array.isArray(d.images) && d.images.length > 0 && isValidMediaUrl(d.images[0])) {
          return {
            success: true,
            mediaType: 'image',
            source: 'TikTok (Siputzx Photo)',
            title: d.description || d.title || 'TikTok Photo',
            videoUrl: d.images[0],
            thumbnail: d.cover || d.images[0]
          };
        }
        throw new Error('Siputzx TikTok empty');
      })
  );

  // Fallback Engine 2: Rahad alldl
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(ttCanon, { retries: 2 }).then(r => {
          const p = parseRahadData(r, 'TikTok (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000))
      ])
    );
  }

  // Fallback Engine 3: Local yt-dlp HD buffer (carries its own TikTok session cookies so CDN won't 403)
  tasks.push(downloadYtDlpHd(ttCanon, 'TikTok'));

  // Fallback Engine 4: btch ttdl
  tasks.push(
    Promise.race([
      ttdl(ttCanon).then(data => {
        if (data.status && (data.hd || (data.video && data.video.length > 0))) {
          const vUrl = data.hd || (Array.isArray(data.video) ? (data.video.find(u => /hd|1080|720/i.test(u)) || data.video[0]) : data.video);
          if (isValidMediaUrl(vUrl)) {
            return {
              success: true,
              source: 'TikTok (ttdl)',
              title: data.title || 'TikTok Video',
              videoUrl: vUrl,
              thumbnail: data.thumbnail
            };
          }
        }
        throw new Error('ttdl empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000))
    ])
  );

  try {
    return await raceValid(tasks);
  } catch (err) {
    throw new Error("Couldn't retrieve MP4 video from this TikTok link. Please make sure it is public.");
  }
}

async function raceInstagram(url) {
  const tasks = [];

  // Engine 1: Direct Embed Meta CDN Extraction (Ultra-fast, ~300ms)
  const shortcodeMatch = url.match(/\/(reel|p|tv|reels)\/([A-Za-z0-9_-]+)/i);
  const canonicalUrl = shortcodeMatch ? `https://www.instagram.com/${shortcodeMatch[1].toLowerCase() === 'reels' ? 'reel' : shortcodeMatch[1].toLowerCase()}/${shortcodeMatch[2]}/` : url;
  if (shortcodeMatch && shortcodeMatch[2]) {
    const code = shortcodeMatch[2];
    tasks.push(
      fetch(`https://www.instagram.com/p/${code}/embed/captioned/`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(3500)
      })
      .then(r => r.text())
      .then(html => {
        const vMatch = html.match(/"video_url"\s*:\s*"([^"]+)"/);
        if (vMatch && vMatch[1]) {
          const directUrl = vMatch[1]
            .replace(/\\u002F/g, '/')
            .replace(/\\/g, '')
            .replace(/&amp;/g, '&');
          const thumbMatch = html.match(/"display_url"\s*:\s*"([^"]+)"/);
          return {
            success: true,
            source: 'Instagram (Direct CDN)',
            title: 'Instagram Reel',
            videoUrl: directUrl,
            thumbnail: thumbMatch ? thumbMatch[1].replace(/\\u002F/g, '/').replace(/\\/g, '').replace(/&amp;/g, '&') : null
          };
        }
        throw new Error('Embed empty');
      })
    );
  }

  // Engine: SnapSave Instagram Extractor (Ultra-fast direct CDN, ~350ms)
  tasks.push(querySnapSave(canonicalUrl, 'Instagram'));

  // Engine: yt-dlp local extractor
  tasks.push(queryYtDlp(canonicalUrl, 'Instagram'));

  // Engine 2: Siputzx Instagram Open API
  tasks.push(
    fetch(`https://api.siputzx.my.id/api/d/igdl?url=${encodeURIComponent(canonicalUrl)}`, { signal: AbortSignal.timeout(4000) })
      .then(r => r.json())
      .then(data => {
        const items = data.data || data.result;
        if (Array.isArray(items) && items.length > 0) {
          const v = items.find(i => i.url || i.video) || items[0];
          const vUrl = typeof v === 'string' ? v : (v.url || v.video);
          if (vUrl) {
            return {
              success: true,
              source: 'Instagram (Siputzx API)',
              title: 'Instagram Video',
              videoUrl: vUrl,
              thumbnail: v.thumbnail || null
            };
          }
        }
        throw new Error('Siputzx IG empty');
      })
  );

  // Engine 3: GuruAPI Instagram Downloader
  tasks.push(
    fetch(`https://api.guruapi.tech/insta/v1/igdl?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(3500) })
      .then(r => r.json())
      .then(data => {
        const media = data.media || data.result || [];
        if (Array.isArray(media) && media.length > 0) {
          const first = media[0];
          const vUrl = typeof first === 'string' ? first : (first.url || first.download_url);
          if (vUrl) {
            return {
              success: true,
              source: 'Instagram (GuruAPI)',
              title: 'Instagram Reel',
              videoUrl: vUrl,
              thumbnail: first.thumbnail || null
            };
          }
        }
        throw new Error('GuruAPI empty');
      })
  );

  // Engine 4: Cobalt Fast Parallel Pipeline
  tasks.push(queryCobalt(url, 'Instagram'));

  // Engine 5: btch igdl
  tasks.push(
    Promise.race([
      igdl(url).then(data => {
        if (data.status && data.result && data.result.length > 0) {
          const valid = data.result.find(i => {
            const u = typeof i === 'string' ? i : (i?.url || i?.video);
            return isValidMediaUrl(typeof u === 'string' ? u : u?.url);
          });
          if (valid) {
            const vUrl = typeof valid === 'string' ? valid : (valid.url || valid.video);
            const finalVUrl = typeof vUrl === 'string' ? vUrl : vUrl?.url;
            if (isValidMediaUrl(finalVUrl)) {
              const isImage = /\.(jpe?g|png|webp)($|\?)/i.test(finalVUrl) || (valid.filename && /\.(jpe?g|png|webp)/i.test(valid.filename));
              return {
                success: true,
                mediaType: isImage ? 'image' : 'video',
                source: 'Instagram (igdl)',
                title: 'Instagram Post',
                videoUrl: finalVUrl,
                thumbnail: valid.thumbnail || null
              };
            }
          }
        }
        throw new Error('igdl empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000))
    ])
  );

  // Engine 6: Rahad alldl
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(canonicalUrl, { retries: 2 }).then(r => {
          const p = parseRahadData(r, 'Instagram (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000))
      ])
    );
  }

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't extract this Instagram media. Please check that the post or account is public.");
  }
}

async function raceTwitter(url) {
  const tasks = [];

  const tweetIdMatch = url.match(/(?:twitter\.com|x\.com)\/\w+\/status\/(\d+)/i);
  const tid = tweetIdMatch ? tweetIdMatch[1] : null;

  // Engine 1: vxtwitter API (Ultra-fast direct JSON, ~200ms)
  if (tid) {
    tasks.push(
      fetch(`https://api.vxtwitter.com/i/status/${tid}`, {
        signal: AbortSignal.timeout(3000),
        headers: { 'User-Agent': 'Mozilla/5.0' }
      })
      .then(r => r.json())
      .then(data => {
        const ext = data.media_extended || [];
        const vid = ext.find(m => m.type === 'video' && m.url);
        if (vid) {
          return {
            success: true,
            source: 'Twitter / X (vxtwitter)',
            title: (data.text || 'Twitter / X Video').slice(0, 100),
            videoUrl: vid.url,
            thumbnail: data.mediaURLs?.[0] || null
          };
        }
        throw new Error('vxtwitter empty');
      })
    );

    // Engine 2: fxtwitter API fallback (selects highest-bitrate MP4 format)
    tasks.push(
      fetch(`https://api.fxtwitter.com/i/status/${tid}`, {
        signal: AbortSignal.timeout(3000),
        headers: { 'User-Agent': 'Mozilla/5.0' }
      })
      .then(r => r.json())
      .then(data => {
        const tweet = data.tweet;
        const vid = tweet?.media?.videos?.[0];
        const mp4Formats = Array.isArray(vid?.formats)
          ? vid.formats.filter(f => f.url && (!f.container || f.container === 'mp4')).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
          : [];
        const bestUrl = mp4Formats[0]?.url || vid?.url;
        if (bestUrl) {
          return {
            success: true,
            source: 'Twitter / X (fxtwitter)',
            title: (tweet.text || 'Twitter / X Video').slice(0, 100),
            videoUrl: bestUrl,
            thumbnail: vid.thumbnail_url || null
          };
        }
        throw new Error('fxtwitter empty');
      })
    );
  }

  // Engine 3: Siputzx Twitter API
  tasks.push(
    fetch(`https://api.siputzx.my.id/api/d/twitter?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(3500) })
      .then(r => r.json())
      .then(data => {
        const v = data.data?.video || data.data?.url || data.result?.url;
        if (v) {
          return {
            success: true,
            source: 'Twitter / X (Siputzx)',
            title: data.data?.title || 'Twitter / X Video',
            videoUrl: typeof v === 'string' ? v : v[0],
            thumbnail: null
          };
        }
        throw new Error('Siputzx Twitter empty');
      })
  );

  // Engine 4: Cobalt Parallel
  tasks.push(queryCobalt(url, 'Twitter / X'));

  // Engine 5: btch twitter
  tasks.push(
    Promise.race([
      twitter(url).then(data => {
        if (data.status && data.url) {
          const vUrl = Array.isArray(data.url) ? data.url[0] : data.url;
          return {
            success: true,
            source: 'Twitter / X (btch)',
            title: data.title || 'Twitter / X Video',
            videoUrl: typeof vUrl === 'string' ? vUrl : vUrl.url,
            thumbnail: null
          };
        }
        throw new Error('twitter empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
    ])
  );

  // Engine 6: Rahad alldl
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(url, { retries: 0 }).then(r => {
          const p = parseRahadData(r, 'Twitter / X (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ])
    );
  }

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't download this Twitter/X video.");
  }
}

async function raceYouTube(url) {
  // Canonicalize youtu.be / ?si=... / shorts URLs so third-party extractors don't choke on query params
  const ytIdMatch = url.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
  const ytCanon = ytIdMatch?.[1] ? `https://www.youtube.com/watch?v=${ytIdMatch[1]}` : url;

  // Tier 1: Local yt-dlp 1080p/720p H.264 MP4 mux + Cobalt 1080p (prevents 360p Invidious from winning first)
  try {
    return await raceValid([
      downloadYtDlpHd(ytCanon, 'YouTube'),
      queryCobalt(ytCanon, 'YouTube')
    ]);
  } catch (hdErr) {
    console.warn('[YouTube] HD tier fallback to public APIs:', hdErr?.errors?.[0]?.message || hdErr?.message);
  }

  const tasks = [];

  // Engine 2: Invidious Pool (prefers 1080p/720p if available)
  if (ytIdMatch && ytIdMatch[1]) {
    const ytid = ytIdMatch[1];
    const invidiousHosts = [
      'https://invidious.f5.si',
      'https://inv.bp.projectsegfau.lt',
      'https://invidious.jing.rocks'
    ];

    invidiousHosts.forEach(host => {
      tasks.push(
        fetch(`${host}/api/v1/videos/${ytid}`, { signal: AbortSignal.timeout(4500) })
          .then(r => r.json())
          .then(data => {
            const streams = (data.formatStreams || []).filter(s => s.url);
            if (streams.length > 0) {
              const chosen =
                streams.find(s => /1080p/i.test(s.qualityLabel || s.quality)) ||
                streams.find(s => /720p/i.test(s.qualityLabel || s.quality)) ||
                streams.find(s => /480p|360p/i.test(s.qualityLabel || s.quality)) ||
                streams[0];
              return {
                success: true,
                source: `YouTube (Invidious)`,
                title: data.title || 'YouTube Video',
                videoUrl: chosen.url,
                thumbnail: data.videoThumbnails?.[0]?.url || null,
                author: data.author || 'YouTube'
              };
            }
            throw new Error('Invidious no streams');
          })
      );
    });
  }

  // Engine 3: Rahad alldl (Highly reliable multi-format extractor)
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(ytCanon, { retries: 2 }).then(r => {
          const p = parseRahadData(r, 'YouTube (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 25000))
      ])
    );
  }

  // Engine 4: btch youtube
  tasks.push(
    Promise.race([
      youtube(ytCanon).then(data => {
        if (data.status && (data.mp4 || data.video)) {
          return {
            success: true,
            source: 'YouTube (btch)',
            title: data.title || 'YouTube Video',
            videoUrl: data.mp4 || data.video,
            thumbnail: data.thumbnail,
            author: data.author || 'YouTube Channel'
          };
        }
        throw new Error('youtube empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 22000))
    ])
  );

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't download this YouTube video. Age-restricted videos or live streams are not supported.");
  }
}

async function raceFacebook(url) {
  const tasks = [];

  // 1. Resolve redirect for mobile share links (facebook.com/share/v/..., /share/r/..., fb.watch/...)
  const resolvedUrlPromise = resolveRedirectUrl(url);

  // Engine 1: SnapSave (Ultra-fast direct decoder, handles share links, reels, videos, watch)
  tasks.push(querySnapSave(url, 'Facebook'));

  // Engine 2: SnapSave with resolved canonical URL (if redirect differed)
  tasks.push(
    resolvedUrlPromise.then(resolved => {
      if (resolved && resolved !== url) {
        return querySnapSave(resolved, 'Facebook');
      }
      throw new Error('Same url');
    })
  );

  // Engine 3: yt-dlp local extractor (handles canonical reel/video/watch)
  tasks.push(
    resolvedUrlPromise.then(resolved => queryYtDlp(resolved || url, 'Facebook'))
  );

  // Engine 4: Siputzx Facebook API (HD first)
  tasks.push(
    fetch(`https://api.siputzx.my.id/api/d/facebook?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(3500) })
      .then(r => r.json())
      .then(data => {
        const v = data.data?.hd || data.data?.video || data.data?.normal || data.data?.sd;
        if (v) {
          return {
            success: true,
            source: 'Facebook (Siputzx)',
            title: data.data?.title || 'Facebook Video',
            videoUrl: v,
            thumbnail: data.data?.thumbnail || null
          };
        }
        throw new Error('Siputzx FB empty');
      })
  );

  // Engine 5: GuruAPI Facebook Downloader (HD first)
  tasks.push(
    fetch(`https://api.guruapi.tech/fb/v1/download?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(3500) })
      .then(r => r.json())
      .then(data => {
        const v = data.hd || data.result?.hd || data.video || data.sd || data.result?.sd;
        if (v) {
          return {
            success: true,
            source: 'Facebook (GuruAPI)',
            title: data.title || 'Facebook Video',
            videoUrl: v,
            thumbnail: null
          };
        }
        throw new Error('GuruAPI FB empty');
      })
  );

  // Engine 6: Cobalt Parallel
  tasks.push(queryCobalt(url, 'Facebook'));

  // Engine 7: btch fbdown (HD first)
  tasks.push(
    Promise.race([
      fbdown(url).then(data => {
        if (data.status && (data.HD || data.Normal_video)) {
          return {
            success: true,
            source: data.HD ? 'Facebook (fbdown HD)' : 'Facebook (fbdown)',
            title: 'Facebook Reel / Video',
            videoUrl: data.HD || data.Normal_video,
            thumbnail: null
          };
        }
        throw new Error('fbdown empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
    ])
  );

  // Engine 8: Rahad alldl
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(url, { retries: 0 }).then(r => {
          const p = parseRahadData(r, 'Facebook (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ])
    );
  }

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't extract Facebook video. Make sure the video or reel is public.");
  }
}

async function scrapePinterest(url) {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(`Pinterest HTTP ${res.status}`);
  const finalUrl = res.url || url;
  const html = await res.text();
  const norm = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');

  const rawTitle =
    norm.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    norm.match(/<title>([^<]+)<\/title>/i)?.[1] ||
    'Pinterest Media';
  const title = rawTitle.replace(/\s*[\|\-–]\s*Pinterest.*$/i, '').trim() || 'Pinterest Media';

  const thumbMatch = norm.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || null;
  const videoMeta =
    norm.match(/<meta[^>]+property=["']og:video:secure_url["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    norm.match(/<meta[^>]+property=["']og:video["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    norm.match(/<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/i)?.[1];

  if (videoMeta && /^https?:\/\/.+\.mp4/i.test(videoMeta)) {
    return {
      success: true,
      mediaType: 'video',
      source: 'Pinterest (Video)',
      title,
      videoUrl: videoMeta,
      thumbnail: thumbMatch
    };
  }

  // 1. Direct MP4 streams from embedded Pinterest JSON / HTML
  const mp4Matches = norm.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s<>\\]+\.mp4(?:\?[^"'\s<>\\]*)?/gi) || [];
  if (mp4Matches.length > 0) {
    const preferred =
      mp4Matches.find(u => /1080p/i.test(u)) ||
      mp4Matches.find(u => /720p/i.test(u)) ||
      mp4Matches.find(u => /480p/i.test(u)) ||
      mp4Matches[0];
    return {
      success: true,
      mediaType: 'video',
      source: 'Pinterest (Video)',
      title,
      videoUrl: preferred,
      thumbnail: thumbMatch
    };
  }

  // 2. HLS (.m3u8) Video / Idea Pins -> remux to MP4 buffer via ffmpeg before falling back to photo
  const m3u8Matches = norm.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s<>\\]+\.m3u8(?:\?[^"'\s<>\\]*)?/gi) || [];
  if (m3u8Matches.length > 0) {
    const preferredM3u8 =
      m3u8Matches.find(u => /720p|1080p|hls/i.test(u)) ||
      m3u8Matches[0];
    const hlsRes = await downloadHlsToMp4Buffer(preferredM3u8, finalUrl, title, 'Pinterest (Video HLS)');
    hlsRes.thumbnail = thumbMatch;
    return hlsRes;
  }

  // 3. High-resolution Photo / Wallpaper pins ("orig" object even when width/height precede "url")
  const jsonOrigImg =
    norm.match(/"orig"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/i)?.[1] ||
    norm.match(/https:\/\/i\.pinimg\.com\/originals\/[^"'\s<>\\]+\.(?:jpe?g|png|webp|gif)/i)?.[0];
  const twitterImg = norm.match(/<meta[^>]+name=["']twitter:image:src["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const validPinImg =
    (jsonOrigImg || null) ||
    (thumbMatch && /i\.pinimg\.com/i.test(thumbMatch) && !/pinterest_logo|favicon/i.test(thumbMatch) ? thumbMatch : null) ||
    (twitterImg && /i\.pinimg\.com/i.test(twitterImg) ? twitterImg : null);

  if (validPinImg) {
    return {
      success: true,
      source: 'Pinterest (Photo)',
      mediaType: 'image',
      title,
      videoUrl: validPinImg,
      thumbnail: validPinImg
    };
  }

  throw new Error('No Pinterest media found in page');
}

async function racePinterest(url) {
  // Handle direct pinimg CDN URLs immediately (0ms)
  if (/^https?:\/\/i\.pinimg\.com\//i.test(url)) {
    return {
      success: true,
      source: 'Pinterest (Photo)',
      mediaType: 'image',
      title: 'Pinterest Image',
      videoUrl: url,
      thumbnail: url
    };
  }
  if (/^https?:\/\/v\d*\.pinimg\.com\//i.test(url)) {
    if (/\.m3u8(\?|$)/i.test(url)) {
      return await downloadHlsToMp4Buffer(url, 'https://www.pinterest.com/', 'Pinterest Video', 'Pinterest (Video HLS)');
    }
    return {
      success: true,
      source: 'Pinterest (Video)',
      mediaType: 'video',
      title: 'Pinterest Video',
      videoUrl: url,
      thumbnail: null
    };
  }

  const tasks = [];
  const resolvedUrlPromise = resolveRedirectUrl(url);

  // Engine 1: Local yt-dlp extractor (reliable for Pinterest video pins)
  tasks.push(
    resolvedUrlPromise.then(resolved => queryYtDlp(resolved || url, 'Pinterest'))
  );

  // Engine 2: Direct Pinterest HTML / JSON / HLS / Originals Photo & Video scraper
  tasks.push(
    resolvedUrlPromise.then(resolved => scrapePinterest(resolved || url))
  );

  // Engine 3: btch-downloader (prefers video URL before image URL if both exist)
  tasks.push(
    Promise.race([
      pinterest(url).then(data => {
        const res = data?.result && typeof data.result === 'object' ? data.result : data;
        const vidUrl = res?.video || res?.mp4 || (typeof res?.url === 'string' && /\.mp4/i.test(res.url) ? res.url : null);
        const mediaUrl = vidUrl || res?.url || res?.media || res?.image;
        if (data?.status && mediaUrl && typeof mediaUrl === 'string' && mediaUrl.startsWith('http')) {
          const isImg = !vidUrl && /\.(jpe?g|png|webp)(\?|$)/i.test(mediaUrl);
          return {
            success: true,
            mediaType: isImg ? 'image' : 'video',
            source: 'Pinterest (btch)',
            title: res.title || data.title || (isImg ? 'Pinterest Image' : 'Pinterest Video'),
            videoUrl: mediaUrl,
            thumbnail: res.thumbnail || null
          };
        }
        throw new Error('pinterest empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000))
    ])
  );

  // Engine 5: Rahad all-downloader
  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(url, { retries: 0 }).then(r => {
          const p = parseRahadData(r, 'Pinterest (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
      ])
    );
  }

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't download this Pinterest media.");
  }
}

async function raceCapCut(url) {
  const tasks = [];

  tasks.push(
    Promise.race([
      capcut(url).then(data => {
        if (data.status && (data.video || data.originalVideoUrl)) {
          return {
            success: true,
            source: 'CapCut (btch)',
            title: data.title || 'CapCut Video',
            videoUrl: data.video || data.originalVideoUrl,
            thumbnail: null,
            author: data.author || 'CapCut Creator'
          };
        }
        throw new Error('capcut empty');
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500))
    ])
  );

  if (alldl) {
    tasks.push(
      Promise.race([
        alldl(url, { retries: 0 }).then(r => {
          const p = parseRahadData(r, 'CapCut (Rahad)');
          if (p) return p;
          throw new Error('Rahad empty');
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ])
    );
  }

  try {
    return await raceValid(tasks);
  } catch (e) {
    throw new Error("Couldn't download this CapCut video.");
  }
}

/**
 * Fast HLS (.m3u8) -> MP4 stream remuxer via ffmpeg (used when platforms like Muse.ai serve HLS playlists)
 */
async function downloadHlsToMp4Buffer(m3u8Url, referer = 'https://muse.ai/', title = 'Muse.ai Video', source = 'Muse.ai (HLS)') {
  const tmpId = `awax_hls_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = path.join(os.tmpdir(), `${tmpId}.mp4`);
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-headers', `Referer: ${referer}\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36\r\n`,
      '-i', m3u8Url,
      '-c', 'copy',
      '-bsf:a', 'aac_adtstoasc',
      '-movflags', '+faststart',
      '-fs', '64M',
      tmpPath
    ], { timeout: 60000 });
    if (fs.existsSync(tmpPath)) {
      const stat = fs.statSync(tmpPath);
      if (stat.size > 32768 && stat.size <= 95 * 1024 * 1024) {
        return {
          success: true,
          source,
          title,
          buffer: fs.readFileSync(tmpPath),
          videoUrl: null,
          thumbnail: null
        };
      }
    }
    throw new Error('HLS remux produced empty file');
  } finally {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
  }
}

function titleFromMediaUrl(rawUrl, fallback = 'Muse.ai Video') {
  try {
    const pathname = new URL(rawUrl).pathname || '';
    const last = pathname.split('/').filter(Boolean).pop() || '';
    if (last && /\.(mp4|mov|webm|mkv|m4v|m3u8)$/i.test(last)) {
      const raw = decodeURIComponent(last)
        .replace(/\.(mp4|mov|webm|mkv|m4v|m3u8)$/i, '')
        .replace(/[-_.]+/g, ' ')
        .trim();
      if (raw) return raw.replace(/\b\w/g, c => c.toUpperCase());
    }
  } catch {}
  return fallback;
}

function extractMuseMediaFromHtml(html, fallbackTitle = 'Muse.ai Video') {
  const normalized = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const titleMatch = normalized.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
                     normalized.match(/<title>([^<]+)<\/title>/i);
  const title = (titleMatch?.[1] || fallbackTitle).replace(/[-|]\s*(?:muse\.ai|skiv).*$/i, '').trim() || fallbackTitle;
  const thumbMatch = normalized.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
                     normalized.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
  const thumbnail = thumbMatch?.[1] || null;

  // Prefer explicit MP4 links (highest resolution first) before falling back to HLS .m3u8
  const mp4Candidates = [
    normalized.match(/<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+\.mp4[^"']*)["']/i)?.[1],
    normalized.match(/<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+\.mp4[^"']*)["']/i)?.[1],
    ...(normalized.match(/https?:\/\/(?:[a-zA-Z0-9_-]+\.)?(?:muse\.ai|skiv\.com)\/[^"'\s<>]+\.mp4(?:\?[^"'\s<>]*)?/gi) || []),
    normalized.match(/"(?:video_url|download_url|mp4_url|src|url)"\s*:\s*"(https?:\/\/[^"]+\.mp4[^"]*)"/i)?.[1]
  ].filter(Boolean);

  if (mp4Candidates.length > 0) {
    const bestMp4 =
      mp4Candidates.find(u => /1080|high|hd/i.test(u)) ||
      mp4Candidates.find(u => /720/i.test(u)) ||
      mp4Candidates[0];
    return { kind: 'mp4', url: bestMp4, title, thumbnail };
  }

  const m3u8Candidates = [
    ...(normalized.match(/https?:\/\/(?:[a-zA-Z0-9_-]+\.)?(?:muse\.ai|skiv\.com)\/[^"'\s<>]+\.m3u8(?:\?[^"'\s<>]*)?/gi) || []),
    normalized.match(/"(?:hls_url|m3u8|manifest|src|url)"\s*:\s*"(https?:\/\/[^"]+\.m3u8[^"]*)"/i)?.[1]
  ].filter(Boolean);

  if (m3u8Candidates.length > 0) {
    return { kind: 'm3u8', url: m3u8Candidates[0], title, thumbnail };
  }

  return null;
}

/**
 * Muse.ai / Skiv Fast Video Extractor
 * Supports direct file/CDN streams (0ms overhead), watch/embed pages (MP4 & HLS .m3u8), and yt-dlp fallback.
 */
export async function raceMuse(url) {
  if (!url || typeof url !== 'string') {
    throw new Error('Please provide a valid Muse.ai link.');
  }

  const cleanUrl = url.trim();
  const parsed = new URL(cleanUrl);
  const pathname = parsed.pathname || '';
  const isDirectMedia =
    /\.(mp4|mov|webm|mkv|m4v)(\?.*)?$/i.test(cleanUrl) ||
    pathname.includes('/files/') ||
    /^cdn\.muse\.ai$/i.test(parsed.hostname);

  // 1. Direct file / CDN link: return immediately with 0ms (no blocking HEAD probe)
  if (isDirectMedia && !/\.m3u8(\?.*)?$/i.test(cleanUrl)) {
    return {
      success: true,
      source: 'Muse.ai',
      title: titleFromMediaUrl(cleanUrl),
      videoUrl: cleanUrl,
      thumbnail: null
    };
  }

  if (/\.m3u8(\?.*)?$/i.test(cleanUrl)) {
    return await downloadHlsToMp4Buffer(cleanUrl, 'https://muse.ai/', titleFromMediaUrl(cleanUrl));
  }

  // 2. Watch / Embed / Page link: race direct page + /embed/ page + yt-dlp in parallel
  const slugMatch = pathname.match(/^\/(?:v|e|embed|w|vd|vc)\/([A-Za-z0-9_-]+)/i);
  const pageUrls = [cleanUrl];
  if (slugMatch?.[1]) {
    const embedUrl = `${parsed.origin}/embed/${slugMatch[1]}`;
    if (!pageUrls.includes(embedUrl)) pageUrls.push(embedUrl);
  }

  const tasks = pageUrls.map(async (pageUrl) => {
    const res = await fetch(pageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://muse.ai/'
      },
      signal: AbortSignal.timeout(7000)
    });
    if (!res.ok) throw new Error(`Muse HTTP ${res.status}`);
    const html = await res.text();
    const media = extractMuseMediaFromHtml(html);
    if (!media) throw new Error('No Muse media URL in HTML');
    if (media.kind === 'm3u8') {
      const hlsRes = await downloadHlsToMp4Buffer(media.url, pageUrl, media.title);
      hlsRes.thumbnail = media.thumbnail;
      return hlsRes;
    }
    return {
      success: true,
      source: 'Muse.ai',
      title: media.title,
      videoUrl: media.url,
      thumbnail: media.thumbnail
    };
  });

  // Also race local yt-dlp MuseAI extractor (handles private/dynamic manifests cleanly)
  tasks.push(downloadYtDlpHd(cleanUrl, 'Muse.ai'));

  try {
    return await raceValid(tasks);
  } catch (err) {
    throw new Error("Couldn't extract video from this Muse.ai link. Make sure the video is public.");
  }
}

async function downloadUniversal(url) {
  try {
    return await queryYtDlp(url, 'Universal');
  } catch (e) {}

  try {
    return await querySnapSave(url, 'Universal');
  } catch (e) {}

  try {
    return await queryCobalt(url, 'Video');
  } catch (e) {}

  if (alldl) {
    try {
      const rRes = await Promise.race([
        alldl(url, { retries: 0 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ]);
      const parsed = parseRahadData(rRes, 'Universal Video');
      if (parsed) return parsed;
    } catch (e) {}
  }

  try {
    const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(3000) });
    const data = await res.json();
    if (data.code === 0 && data.data?.play) {
      return {
        success: true,
        source: 'Video Stream',
        title: data.data.title || 'Video',
        videoUrl: data.data.play.startsWith('http') ? data.data.play : `https://www.tikwm.com${data.data.play}`,
        thumbnail: data.data.cover
      };
    }
  } catch (e) {}

  throw new Error('Unsupported video website or private link. Supported: TikTok, Instagram, YouTube, Facebook, Twitter/X, Pinterest, CapCut, Snapchat, Threads, Likee, Kwai, Dailymotion, Vimeo, and direct MP4 URLs.');
}

/**
 * High-Speed Audio Stream Downloader
 * Extracts crystal clear MP3 audio directly from video links
 */
export async function downloadAudio(url) {
  if (!url || typeof url !== 'string') throw new Error('Please provide a valid link');
  const cleanUrl = url.trim();

  // TikTok Direct MP3
  if (/tiktok\.com/i.test(cleanUrl)) {
    try {
      const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}`, { signal: AbortSignal.timeout(3000) });
      const data = await res.json();
      if (data.code === 0 && data.data?.music) {
        return {
          title: data.data.music_info?.title || 'TikTok Audio',
          audioUrl: data.data.music.startsWith('http') ? data.data.music : `https://www.tikwm.com${data.data.music}`,
          mimetype: 'audio/mpeg'
        };
      }
    } catch (e) {}
  }

  // Muse.ai Audio Extraction
  if (/muse\.ai|skiv\.com/i.test(cleanUrl)) {
    try {
      const v = await raceMuse(cleanUrl);
      if (v && v.videoUrl) {
        return {
          title: v.title || 'Muse.ai Audio',
          audioUrl: v.videoUrl,
          mimetype: 'audio/mp4'
        };
      }
    } catch (e) {}
  }

  // Cobalt Parallel Direct MP3 Audio Extraction
  const cobaltTasks = COBALT_SERVERS.map(async srv => {
    const res = await fetch(`${srv}/`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      },
      body: JSON.stringify({
        url: cleanUrl,
        downloadMode: 'audio',
        audioFormat: 'mp3'
      }),
      signal: AbortSignal.timeout(3500)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const aUrl = data.url;
    if (aUrl && typeof aUrl === 'string') {
      return {
        title: 'Audio Stream',
        audioUrl: aUrl,
        mimetype: 'audio/mpeg'
      };
    }
    throw new Error('No audio');
  });

  try {
    return await Promise.any(cobaltTasks);
  } catch (e) {}

  // Fallback to video stream
  const v = await downloadVideo(cleanUrl);
  return {
    title: v.title || 'Audio',
    audioUrl: v.videoUrl,
    mimetype: 'audio/mp4'
  };
}

/**
 * Score how well a song result matches the user's query (0-100).
 * Higher = better match. Considers title words, artist, and penalizes
 * ringtones/previews/covers when the user wants the original.
 */
function scoreSongMatch(query, title, artist, index = 0, total = 1) {
  const q = query.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1);
  const t = (title || '').toLowerCase();
  const a = (artist || '').toLowerCase();
  if (!q.length || !t) return 0;
  let score = 0;
  for (const word of q) {
    if (t.includes(word)) score += 20;
    else if (a.includes(word)) score += 10;
  }
  // Penalize previews, ringtones, covers, remixes unless asked
  const tl = t.toLowerCase();
  if (/ringtone|jio ?tune|preview|30 sec/.test(tl) && !/ringtone|tune/.test(query.toLowerCase())) score -= 30;
  if (/cover|unplugged|remix|dj /.test(tl) && !/cover|remix|unplugged/.test(query.toLowerCase())) score -= 15;
  // Bonus for exact title containment
  if (t.includes(query.toLowerCase().trim())) score += 15;
  // Popularity boost (2026-10-13): JioSaavn/YouTube return popular first,
  // so earlier results get a bonus — user wants the POPULAR song, not obscure matches
  score += Math.max(0, 10 - index * 2);
  return Math.max(0, score);
}

/**
 * Search and download any song / audio by title or singer
 * Powered by high-speed JioSaavn 320kbps CDN + YouTube MP3 extraction
 */
export async function searchAndDownloadSong(query) {
  if (!query || typeof query !== 'string') throw new Error('Please provide a song name.');
  const cleanQ = query.trim();

  // 1. Primary Engine: Official High-Speed JioSaavn Direct Engine (Works 100% globally & Pakistan)
  try {
    const searchUrl = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=5&p=1&q=${encodeURIComponent(cleanQ)}`;
    const sRes = await fetch(searchUrl, {
      signal: AbortSignal.timeout(5000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    });
    if (sRes.ok) {
      const sData = await sRes.json();
      const songs = sData.results || [];
      if (Array.isArray(songs) && songs.length > 0) {
        // Smart match: score all results, pick the best (not blindly [0])
        let top = songs[0];
        let bestScore = -1;
        for (let si = 0; si < songs.length; si++) {
          const s = songs[si];
          const sc = scoreSongMatch(cleanQ, s.title, s.more_info?.singers || s.more_info?.music || '', si, songs.length);
          if (sc > bestScore) { bestScore = sc; top = s; }
        }
        let audioUrl = null;

        // 1.1 Try full 320kbps generateAuthToken FIRST (not the 30s preview)
        if (top.more_info?.encrypted_media_url) {
          try {
            const authRes = await fetch(`https://www.jiosaavn.com/api.php?__call=song.generateAuthToken&url=${encodeURIComponent(top.more_info.encrypted_media_url)}&bitrate=320&_format=json&ctx=android`, {
              signal: AbortSignal.timeout(2500),
              headers: { 'User-Agent': 'Mozilla/5.0' }
            });
            const authData = await authRes.json();
            if (authData.auth_url) {
              audioUrl = authData.auth_url;
            }
          } catch (e) {}
        }

        // 1.2 Fallback: JioTune 30s preview only if full track failed
        if (!audioUrl && top.more_info?.vlink) {
          audioUrl = top.more_info.vlink;
        }

        if (audioUrl) {
          const artist = top.more_info?.singers || top.more_info?.music || top.singers || 'Artist';
          const thumb = top.image ? top.image.replace('150x150', '500x500') : null;
          return {
            title: (top.title || cleanQ).replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'),
            author: artist.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&'),
            duration: top.more_info?.duration ? `${Math.floor(top.more_info.duration / 60)}:${String(top.more_info.duration % 60).padStart(2, '0')}` : '',
            thumbnail: thumb,
            audioUrl: audioUrl,
            source: 'Jio Music'
          };
        }
      }
    }
  } catch (e) {
    console.warn('Official JioSaavn search exception:', e.message);
  }

  // 2. Secondary Engine: YouTube Search via yts
  try {
    const searchRes = await yts(cleanQ);
    const videos = searchRes?.result?.videos || searchRes?.videos || [];
    if (videos && videos.length > 0) {
      // Smart match for YouTube too
      let best = videos[0];
      let bestScore = -1;
      const vids = videos.slice(0, 8);
      for (let vi = 0; vi < vids.length; vi++) {
        const v = vids[vi];
        const sc = scoreSongMatch(cleanQ, v.title, v.author?.name || '', vi, vids.length);
        if (sc > bestScore) { bestScore = sc; best = v; }
      }
      const videoUrl = best.url || `https://www.youtube.com/watch?v=${best.videoId}`;

      // Try btch youtube extractor
      try {
        const dl = await youtube(videoUrl);
        if (dl && (dl.mp3 || dl.audio)) {
          return {
            title: dl.title || best.title,
            author: dl.author || best.author?.name || 'Artist',
            duration: best.timestamp || '',
            thumbnail: dl.thumbnail || best.thumbnail,
            audioUrl: dl.mp3 || dl.audio,
            source: 'YouTube Music'
          };
        }
      } catch (err) {}

      // Try Cobalt audio extraction
      try {
        const cobaltAudio = await downloadAudio(videoUrl);
        if (cobaltAudio?.audioUrl) {
          return {
            title: best.title,
            author: best.author?.name || 'Artist',
            duration: best.timestamp || '',
            thumbnail: best.thumbnail,
            audioUrl: cobaltAudio.audioUrl,
            source: 'Cobalt YouTube'
          };
        }
      } catch (err) {}
    }
  } catch (e) {
    console.warn('YouTube search warning:', e.message);
  }

  throw new Error(`No audio stream found for "${cleanQ}". Try another title.`);
}

/**
 * Search High-Quality Images & Wallpapers
 */
export async function searchImage(query) {
  if (!query || typeof query !== 'string') throw new Error('Please provide a search query.');
  const cleanQ = query.trim();

  try {
    const tokenRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(cleanQ)}&t=h_&iax=images&ia=images`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4500)
    });
    const tokenHtml = await tokenRes.text();
    const vqdMatch = tokenHtml.match(/vqd=([\d-]+)/) || tokenHtml.match(/vqd="([^"]+)"/);
    if (vqdMatch) {
      const vqd = vqdMatch[1];
      const imgRes = await fetch(`https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(cleanQ)}&vqd=${vqd}&f=,,,`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(4500)
      });
      if (imgRes.ok) {
        const data = await imgRes.json();
        const first = data.results?.find(r => r.image && r.image.startsWith('http'));
        if (first) {
          return {
            title: first.title || cleanQ,
            imageUrl: first.image,
            source: first.url
          };
        }
      }
    }
  } catch (e) {
    console.error('DDG image search error:', e.message);
  }

  // High quality fallback
  return {
    title: cleanQ,
    imageUrl: `https://images.unsplash.com/photo-1579546929518-9e396f3cc809?w=800&auto=format&fit=crop&q=80`,
    source: 'Unsplash'
  };
}
