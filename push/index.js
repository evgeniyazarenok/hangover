// Сервис пуш-уведомлений «Огурчика» для Yandex Cloud Functions (Node.js 22, без зависимостей).
// Хранит только адрес подписки и время напоминаний. Ползунки и ответы сюда не приходят.
// Пуш уходит пустым: текст подставляет сам телефон.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = process.env.DATA_DIR || '/function/storage/data'; // смонтированный бакет
const ORIGIN = process.env.ORIGIN || 'https://evgeniyazarenok.github.io';
const HOSTS = ['.push.apple.com', 'fcm.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com'];
const MAX_TIMES = 6, MAX_SUBS = 5000, HOUR = 3600000;

const b64 = (x) => Buffer.from(x).toString('base64url');
const subsDir = () => path.join(DIR, 'subs');
const fileFor = (endpoint) => path.join(subsDir(), crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 40) + '.json');

// Ключи для пушей создаются сами при первом запуске и лежат в закрытом бакете.
function keys() {
  const file = path.join(DIR, 'vapid.json');
  if (!fs.existsSync(file)) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.writeFileSync(file, JSON.stringify(privateKey.export({ format: 'jwk' })));
  }
  const jwk = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pub = b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  return { pub, key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }) };
}

function allowed(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 600) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && HOSTS.some((h) => (h[0] === '.' ? u.hostname.endsWith(h) : u.hostname === h));
  } catch (e) { return false; }
}

async function send(endpoint, k) {
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: ORIGIN + '/hangover/' }));
  const sign = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: k.key, dsaEncoding: 'ieee-p1363' });
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `vapid t=${head}.${body}.${b64(sign)}, k=${k.pub}`, TTL: '3600', Urgency: 'normal' },
    signal: AbortSignal.timeout(8000),
  });
  return res.status;
}

// Раз в 5 минут: кому пора, тому пуш.
async function tick() {
  fs.mkdirSync(subsDir(), { recursive: true });
  const now = Date.now(), k = keys();
  const names = fs.readdirSync(subsDir()).filter((n) => n.endsWith('.json'));
  let sent = 0, failed = 0;
  const one = async (name) => {
    const file = path.join(subsDir(), name);
    let item;
    try { item = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return; }
    const due = item.at.filter((t) => t <= now);
    if (!due.length) return;
    let status = 0;
    if (now - Math.max(...due) < 2 * HOUR) { // сильно опоздавшие напоминания не шлём
      try { status = await send(item.endpoint, k); } catch (e) { failed++; return; } // попробуем в следующий раз
      if (status >= 200 && status < 300) sent++; else failed++;
      if (status === 429 || status >= 500) return;
    }
    const left = item.at.filter((t) => t > now);
    if (status === 404 || status === 410 || !left.length) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, JSON.stringify({ endpoint: item.endpoint, at: left }));
  };
  for (let i = 0; i < names.length; i += 20) await Promise.all(names.slice(i, i + 20).map(one));
  console.log(`tick: подписок ${names.length}, отправлено ${sent}, не ушло ${failed}`);
  return { statusCode: 200, body: JSON.stringify({ subs: names.length, sent, failed }) };
}

const reply = (statusCode, data) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  },
  body: data === undefined ? '' : JSON.stringify(data),
});

module.exports.handler = async function (event) {
  const type = event && event.messages && event.messages[0] && event.messages[0].event_metadata;
  if (type && /TimerMessage$/.test(type.event_type)) return tick();

  const method = (event && event.httpMethod) || 'GET';
  if (method === 'OPTIONS') return reply(204);
  if (method === 'GET') return reply(200, { key: keys().pub });
  if (method !== 'POST') return reply(405, { error: 'method' });

  let data;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    if (raw.length > 2000) return reply(413, { error: 'too big' });
    data = JSON.parse(raw);
  } catch (e) { return reply(400, { error: 'json' }); }
  if (!allowed(data && data.endpoint)) return reply(400, { error: 'endpoint' });

  fs.mkdirSync(subsDir(), { recursive: true });
  const file = fileFor(data.endpoint), now = Date.now();
  const at = Array.isArray(data.at)
    ? data.at.filter((t) => Number.isFinite(t) && t > now && t < now + 72 * HOUR).sort((a, b) => a - b).slice(0, MAX_TIMES)
    : [];
  if (!at.length) { fs.rmSync(file, { force: true }); return reply(200, { ok: true, left: 0 }); }
  if (!fs.existsSync(file) && fs.readdirSync(subsDir()).length >= MAX_SUBS) return reply(429, { error: 'full' });
  fs.writeFileSync(file, JSON.stringify({ endpoint: data.endpoint, at }));
  return reply(200, { ok: true, left: at.length });
};
