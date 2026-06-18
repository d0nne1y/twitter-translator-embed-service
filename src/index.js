import 'dotenv/config';
import express from 'express';
import fetch from 'node-fetch';
import he from 'he';
import {
  Client,
  GatewayIntentBits,
  Partials,
  Events
} from 'discord.js';

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const PORT = Number(process.env.PORT || 10000);
const TARGET_LANG = (process.env.TARGET_LANG || 'pl').toLowerCase();
const IGNORE_LANGS = (process.env.IGNORE_LANGS || 'en,pl')
  .split(',')
  .map((x) => x.trim().toLowerCase())
  .filter(Boolean);
const DELETE_ORIGINAL_MESSAGE = String(process.env.DELETE_ORIGINAL_MESSAGE || 'true') === 'true';
const SELF_BASE_URL = (process.env.SELF_BASE_URL || '').replace(/\/$/, '');
const SHOW_RAW_LINK = String(process.env.SHOW_RAW_LINK || 'true') === 'true';
const DEEPL_API_KEY = process.env.DEEPL_API_KEY || '';

const cache = new Map();

function htmlEscape(input = '') {
  return he.encode(String(input), { useNamedReferences: true });
}

function textClean(input = '') {
  return String(input)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+$/g, '')
    .trim();
}

function truncate(input = '', max = 240) {
  const value = String(input || '').trim();
  if (value.length <= max) return value;
  return value.slice(0, max - 1).trimEnd() + '…';
}

function getTweetIdFromText(text) {
  const regex = /https?:\/\/(?:www\.)?(?:x\.com|twitter\.com|fxtwitter\.com|fixupx\.com|vxtwitter\.com)\/([^\s/]+)\/status(?:es)?\/(\d+)/i;
  const match = text.match(regex);
  if (!match) return null;
  return { username: match[1], id: match[2] };
}

function languageLabel(code) {
  const map = {
    en: 'Angielski',
    pl: 'Polski',
    es: 'Hiszpański',
    pt: 'Portugalski',
    fr: 'Francuski',
    de: 'Niemiecki',
    it: 'Włoski',
    ar: 'Arabski',
    tr: 'Turecki',
    nl: 'Niderlandzki',
    ca: 'Kataloński',
    unknown: 'Nieznany'
  };
  return map[code] || code.toUpperCase();
}

async function fetchTweet(id) {
  const cached = cache.get(`tweet:${id}`);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.data;

  const urls = [
    `https://api.fxtwitter.com/status/${id}`, 
    `https://api.vxtwitter.com/Twitter/status/${id}`
  ];

  let lastError;
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 DiscordBot' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const data = normalizeTweet(json, id);
      if (data?.text || data?.media?.length) {
        cache.set(`tweet:${id}`, { ts: Date.now(), data });
        return data;
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Nie udało się pobrać tweeta');
}

function normalizeTweet(json, id) {
  const t = json.tweet || json;
  const author = t.author || t.user || {};
  const mediaRaw = t.media?.all || t.media?.photos || t.media?.videos || t.media || [];
  const mediaArray = Array.isArray(mediaRaw) ? mediaRaw : [];

  const media = mediaArray.map((m) => {
    const type = m.type || (m.url?.includes('.mp4') ? 'video' : 'photo');
    const url = m.url || m.media_url_https || m.media_url || m.thumbnail_url || m.image;
    const thumbnail = m.thumbnail_url || m.thumb || m.image || m.url;
    const videoUrl = m.url || m.video_url || m.source || m.variants?.[0]?.url;
    return {
      type: type === 'animated_gif' ? 'video' : type,
      url,
      thumbnail,
      videoUrl
    };
  }).filter((m) => m.url || m.videoUrl || m.thumbnail);

  const text = t.text || t.full_text || t.description || '';
  const lang = (t.lang || t.language || json.lang || 'unknown').toLowerCase();
  const handle = author.screen_name || author.username || t.author?.screen_name || '';
  const name = author.name || handle || 'X';
  const avatar = author.avatar_url || author.avatar || author.profile_image_url_https || '';
  const url = t.url || `https://x.com/${handle || 'i'}/status/${id}`;

  return {
    id: String(t.id || id),
    text: textClean(text),
    lang,
    author: { name, handle, avatar },
    url,
    media,
    stats: {
      likes: t.likes || t.favorite_count,
      replies: t.replies || t.reply_count,
      retweets: t.retweets || t.retweet_count,
      views: t.views || t.view_count
    },
    createdAt: t.created_at || t.createdAt || ''
  };
}

async function translateText(text, sourceLang) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  if (IGNORE_LANGS.includes(sourceLang)) return clean;

  const cacheKey = `tr:${sourceLang}:${TARGET_LANG}:${clean}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 24 * 60 * 60 * 1000) return cached.data;

  if (DEEPL_API_KEY && !DEEPL_API_KEY.includes('twoj') && !DEEPL_API_KEY.includes('twój')) {
    try {
      const apiHost = DEEPL_API_KEY.endsWith(':fx')
        ? 'https://api-free.deepl.com/v2/translate'
        : 'https://api.deepl.com/v2/translate';
      const params = new URLSearchParams();
      params.set('auth_key', DEEPL_API_KEY);
      params.set('text', clean);
      params.set('target_lang', TARGET_LANG.toUpperCase());
      if (sourceLang && sourceLang !== 'unknown') params.set('source_lang', sourceLang.toUpperCase());
      const res = await fetch(apiHost, { method: 'POST', body: params });
      if (res.ok) {
        const json = await res.json();
        const out = json.translations?.[0]?.text;
        if (out) {
          cache.set(cacheKey, { ts: Date.now(), data: out });
          return out;
        }
      }
    } catch (e) {
      console.warn('DeepL failed, fallback:', e.message);
    }
  }

  // Bezkluczowy fallback. Nie jest idealny, ale działa awaryjnie.
  try {
    const url = 'https://api.mymemory.translated.net/get?' + new URLSearchParams({
      q: clean,
      langpair: `${sourceLang === 'unknown' ? 'auto' : sourceLang}|${TARGET_LANG}`
    });
    const res = await fetch(url);
    const json = await res.json();
    const out = json.responseData?.translatedText;
    if (out) {
      cache.set(cacheKey, { ts: Date.now(), data: out });
      return he.decode(out);
    }
  } catch (e) {
    console.warn('Fallback translate failed:', e.message);
  }

  return clean;
}

function getPrimaryImage(tweet) {
  const photo = tweet.media.find((m) => m.type === 'photo' && m.url);
  const video = tweet.media.find((m) => m.type === 'video');
  return photo?.url || video?.thumbnail || tweet.author.avatar || '';
}

function getVideoUrl(tweet) {
  const video = tweet.media.find((m) => m.type === 'video');
  return video?.videoUrl || video?.url || '';
}

function getFxUrl(tweet, usernameFromPath = '') {
  const handle = tweet.author.handle || usernameFromPath || 'i';
  return `https://fxtwitter.com/${handle}/status/${tweet.id}`;
}

async function buildTranslatedPayload(id, usernameFromPath = '') {
  const tweet = await fetchTweet(id);
  const translated = await translateText(tweet.text, tweet.lang);
  const shouldTranslate = !IGNORE_LANGS.includes(tweet.lang);
  return { tweet, translated, shouldTranslate, fxUrl: getFxUrl(tweet, usernameFromPath) };
}

function renderHtml({ tweet, translated, shouldTranslate, fxUrl }) {
  const title = `${tweet.author.name}${tweet.author.handle ? ` (@${tweet.author.handle})` : ''}`;
  const description = truncate(translated || tweet.text || 'Tweet', 260);
  const image = getPrimaryImage(tweet);
  const video = getVideoUrl(tweet);
  const canonical = `${SELF_BASE_URL}/x/${encodeURIComponent(tweet.author.handle || 'i')}/status/${tweet.id}`;

  const meta = [];
  meta.push(['og:type', video ? 'video.other' : 'article']);
  meta.push(['og:title', title]);
  meta.push(['og:description', description]);
  meta.push(['og:url', canonical]);
  meta.push(['theme-color', shouldTranslate ? '#00AEEF' : '#5865F2']);
  if (image) {
    meta.push(['og:image', image]);
    meta.push(['twitter:image', image]);
  }
  if (video) {
    meta.push(['og:video', video]);
    meta.push(['og:video:secure_url', video]);
    meta.push(['og:video:type', 'video/mp4']);
    meta.push(['twitter:card', 'player']);
    meta.push(['twitter:player', video]);
  } else {
    meta.push(['twitter:card', 'summary_large_image']);
  }

  const metaTags = meta.map(([k, v]) => {
    const attr = k.startsWith('og:') ? 'property' : 'name';
    return `<meta ${attr}="${htmlEscape(k)}" content="${htmlEscape(v || '')}">`;
  }).join('\n');

  const bodyText = htmlEscape(translated || tweet.text || '');
  const original = shouldTranslate ? `<details><summary>Oryginał</summary><p>${htmlEscape(tweet.text)}</p></details>` : '';
  const mediaHtml = tweet.media.map((m) => {
    if (m.type === 'photo') return `<img src="${htmlEscape(m.url)}" alt="media">`;
    if (m.type === 'video') return `<video controls poster="${htmlEscape(m.thumbnail || '')}" src="${htmlEscape(m.videoUrl || m.url || '')}"></video>`;
    return '';
  }).join('');

  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${metaTags}
<title>${htmlEscape(title)}</title>
<style>
body{background:#0f1117;color:#f2f4f8;font-family:Inter,Arial,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;line-height:1.45}.card{border:1px solid #303645;border-radius:16px;padding:18px;background:#151923}.author{font-weight:700}.handle{color:#9aa4b2}.media{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-top:16px}.media img,.media video{width:100%;border-radius:12px}a{color:#5cb8ff}.muted{color:#9aa4b2;font-size:13px}</style>
</head>
<body>
<div class="card">
  <div class="author">${htmlEscape(title)}</div>
  <p>${bodyText.replace(/\n/g, '<br>')}</p>
  ${original}
  <div class="media">${mediaHtml}</div>
  <p class="muted"><a href="${htmlEscape(tweet.url)}">Otwórz na X</a> • <a href="${htmlEscape(fxUrl)}">FxTwitter</a></p>
</div>
</body>
</html>`;
}

const app = express();
app.get('/', (req, res) => {
  res.type('html').send(`<h2>Twitter Translator Embed Service działa</h2><p>Użyj /x/:user/status/:id</p>`);
});
app.get('/health', (req, res) => res.json({ ok: true }));
app.get('/x/:user/status/:id', async (req, res) => {
  try {
    const payload = await buildTranslatedPayload(req.params.id, req.params.user);
    res.set('Cache-Control', 'public, max-age=300');
    res.type('html').send(renderHtml(payload));
  } catch (err) {
    console.error('Embed route error:', err);
    res.status(500).type('html').send(`<h1>Nie udało się wygenerować embeda</h1><pre>${htmlEscape(err.message)}</pre>`);
  }
});
app.listen(PORT, () => console.log(`HTTP działa na porcie ${PORT}`));

if (!DISCORD_TOKEN) {
  console.warn('Brak DISCORD_TOKEN — działa tylko serwis webowy.');
} else {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    partials: [Partials.Channel]
  });

  client.once(Events.ClientReady, (c) => {
    console.log(`Bot zalogowany jako ${c.user.tag}`);
    console.log(`SELF_BASE_URL: ${SELF_BASE_URL || '(brak)'}`);
    console.log(`Tłumaczenie na: ${TARGET_LANG}`);
    console.log(`Ignorowane języki: ${IGNORE_LANGS.join(', ')}`);
  });

  client.on(Events.MessageCreate, async (message) => {
    try {
      if (message.author.bot || !message.content) return;
      const hit = getTweetIdFromText(message.content);
      if (!hit) return;
      if (!SELF_BASE_URL) {
        await message.reply('Brakuje SELF_BASE_URL w Renderze.');
        return;
      }
      const embedUrl = `${SELF_BASE_URL}/x/${encodeURIComponent(hit.username)}/status/${hit.id}`;
      if (DELETE_ORIGINAL_MESSAGE && message.deletable) {
        await message.delete().catch(() => null);
      }
      if (SHOW_RAW_LINK) {
        await message.channel.send(embedUrl);
      } else {
        await message.channel.send(`<${embedUrl}>`);
      }
    } catch (err) {
      console.error('Message handler error:', err);
      await message.channel.send('Wystąpił błąd przy obsłudze tego wpisu.').catch(() => null);
    }
  });

  client.login(DISCORD_TOKEN);
}
