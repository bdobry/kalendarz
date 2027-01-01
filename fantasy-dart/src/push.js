// Web Push for the league (Android/Chrome): VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291) on WebCrypto,
// subscription storage in D1 (`push_subs`), and the notifications themselves. No dependencies.
//
// Secrets: VAPID_PUBLIC = base64url of the raw uncompressed P-256 public key (65 bytes, starts with 0x04),
//          VAPID_PRIVATE = base64url of the raw private scalar d (32 bytes), VAPID_SUBJECT = mailto: or https: URL.
// `node gen-vapid.mjs` prints a fresh pair.
import data from './data.json';
import { WINDOWS, openWindow, squadStatus, versionAt, playerPoints, matchOwners, CAPTAIN_MULT, VICE_MULT, CAP_DREAM, VICE_DREAM, BATTLE_MIN } from './scoring.js';

// ---------- bytes ----------
const enc = new TextEncoder();
export const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const subtle = () => crypto.subtle;

/** Imports a raw P-256 key pair (65-byte public point, optional 32-byte private scalar) as a JWK-backed CryptoKey. */
async function importP256(pub, priv, usage) {
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  if (priv) jwk.d = b64u(priv);
  const algo = usage === 'sign' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'ECDH', namedCurve: 'P-256' };
  const uses = priv ? (usage === 'sign' ? ['sign'] : ['deriveBits']) : (usage === 'sign' ? ['verify'] : []);
  return subtle().importKey('jwk', jwk, algo, true, uses);
}
const hkdf = async (salt, ikm, info, length) => new Uint8Array(await subtle().deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']), length * 8));

// ---------- VAPID (RFC 8292) ----------
/** "vapid t=<ES256 JWT>, k=<public key>" for one push service origin. */
export async function vapidAuth(endpoint, { publicKey, privateKey, subject }, now = Date.now()) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await importP256(unb64u(publicKey), unb64u(privateKey), 'sign');
  // WebCrypto ECDSA signatures are already the raw r||s form JWS wants.
  const sig = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

// ---------- payload encryption (RFC 8291, single aes128gcm record) ----------
/**
 * Encrypts `plaintext` for a subscription (p256dh, auth: base64url). `fixed` ({ asPublic, asPrivate, salt } as bytes)
 * is only for the RFC test vector; normally the sender key pair and salt are fresh for every message.
 */
export async function encryptPayload(plaintext, p256dh, auth, fixed = null) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  let asPublic, asPrivateKey;
  if (fixed) {
    asPublic = fixed.asPublic;
    asPrivateKey = await importP256(fixed.asPublic, fixed.asPrivate, 'derive');
  } else {
    const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPublic = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
    asPrivateKey = pair.privateKey;
  }
  const salt = fixed ? fixed.salt : crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await importP256(uaPublic, null, 'derive');
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, asPrivateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = concat(typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext, new Uint8Array([2])); // 0x02 = last record
  const aes = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, aes, body));
  const rs = 4096;
  const header = concat(salt, new Uint8Array([rs >>> 24, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255, asPublic.length]), asPublic);
  return concat(header, cipher);
}

/** Receiver side of the above (used by the tests to prove the round trip). */
export async function decryptPayload(bytes, uaPublic, uaPrivate, auth) {
  const salt = bytes.slice(0, 16);
  const idlen = bytes[20];
  const asPublic = bytes.slice(21, 21 + idlen);
  const uaKey = await importP256(uaPublic, uaPrivate, 'derive');
  const asKey = await importP256(asPublic, null, 'derive');
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: asKey }, uaKey, 256));
  const ikm = await hkdf(auth, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await subtle().importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: nonce }, aes, bytes.slice(21 + idlen)));
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--; // strip padding, then the 0x02 delimiter
  return new TextDecoder().decode(plain.slice(0, end));
}

// ---------- sending ----------
export const PREF_DEFAULTS = { window: true, reminder: true, mine: true, daily: true, chat: false };
const prefsOf = row => ({ ...PREF_DEFAULTS, ...(() => { try { return JSON.parse(row.prefs || '{}'); } catch { return {}; } })() });
const vapidOf = env => ({ publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE, subject: env.VAPID_SUBJECT || 'https://nierobie.pl/fantasy-dart/' });

/** Sends one message to one subscription row; returns the push service's HTTP status (0 = network error). */
async function sendOne(env, sub, msg) {
  let body, headers;
  // A subscription whose keys cannot be used counts as a failed send; it must not stop the sends to the others.
  try {
    body = await encryptPayload(JSON.stringify(msg), sub.p256dh, sub.auth);
    headers = await sendHeaders(env, sub, msg);
  } catch (err) {
    console.error('push encrypt', err);
    return 0;
  }
  try {
    return (await fetch(sub.endpoint, { method: 'POST', headers, body })).status;
  } catch (err) {
    console.error('push', err);
    return 0;
  }
}
async function sendHeaders(env, sub, msg) {
  const headers = {
    authorization: await vapidAuth(sub.endpoint, vapidOf(env)),
    'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
    ttl: String(msg.ttl ?? 6 * 3600), urgency: 'normal',
  };
  // Topic replaces a still-undelivered message with the same tag (e.g. a phone that is offline).
  if (msg.tag) headers.topic = msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  return headers;
}

/**
 * Sends to every subscription of `userIds` (null = everybody) that has `cat` switched on.
 * `msg` is an object or a function userId => object|null (null skips that user).
 * 404/410 drops the subscription; other failures count up and drop it after 5 in a row.
 */
export async function sendTo(env, userIds, cat, msg) {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return [];
  const { results } = await env.DB.prepare('SELECT id, user_id, endpoint, p256dh, auth, prefs FROM push_subs').all();
  const iso = new Date().toISOString();
  return Promise.all(results
    .filter(s => (!userIds || userIds.includes(s.user_id)) && (cat === 'test' || prefsOf(s)[cat]))
    .map(async s => {
      const m = typeof msg === 'function' ? msg(s.user_id) : msg;
      if (!m) return null;
      const status = await sendOne(env, s, m);
      if (status >= 200 && status < 300) await env.DB.prepare('UPDATE push_subs SET last_ok = ?, fails = 0 WHERE id = ?').bind(iso, s.id).run();
      else if (status === 404 || status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(s.id).run();
      else await env.DB.batch([
        env.DB.prepare('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').bind(s.id),
        env.DB.prepare('DELETE FROM push_subs WHERE id = ? AND fails >= 5').bind(s.id),
      ]);
      return { user: s.user_id, status };
    }));
}
const safe = p => p.catch(err => console.error('push', err));

/** Claims a one-off key in `settings` (atomic); true only for the first caller. */
async function claim(env, key, value) {
  const r = await env.DB.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
  return r.meta.changes === 1;
}

// ---------- formatting ----------
const TZ = 'Europe/Warsaw';
export const fmtWhen = iso => new Date(iso).toLocaleString('pl-PL', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtHM = iso => new Date(iso).toLocaleTimeString('pl-PL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
/** Local date (YYYY-MM-DD) and minutes after midnight in Warsaw. */
export function warsawClock(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const nf = n => Number(n || 0).toLocaleString('pl-PL', { maximumFractionDigits: 1 });
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + nf(Math.abs(n));
const playersById = Object.fromEntries(data.players.map(p => [p.id, p]));
const surname = id => (playersById[id]?.name || id).split(' ').slice(1).join(' ') || id;
const transfersWord = n => (n === 1 ? 'transfer' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'transfery' : 'transferów');
const URLS = { start: '/fantasy-dart/#start', squad: '/fantasy-dart/#sklad', chat: '/fantasy-dart/#czat', rank: '/fantasy-dart/#ranking' };

// ---------- notification builders (pure) ----------
export const windowMessage = (w, closeAt) => ({
  title: 'Okno transferowe otwarte 🔁',
  body: `Masz ${w.transfers} ${transfersWord(w.transfers)} do ${fmtWhen(closeAt)}.`,
  url: URLS.squad, tag: `window-${w.id}`, ttl: 12 * 3600,
});

/** Per-user line after a match: "Littler 3:0 Kist" / "Twój kapitan Littler: +32 pkt". Null for users without a player in it. */
export function matchMessage(m, versions) {
  const v = versionAt(versions || [], m.start);
  if (!v || !m.done) return null;
  const parts = [];
  let sum = 0;
  for (const side of [1, 2]) {
    const pid = side === 1 ? m.p1 : m.p2;
    if (!v.picks.includes(pid)) continue;
    const mult = v.captain === pid ? CAPTAIN_MULT : v.vice === pid ? VICE_MULT : 1;
    const pts = playerPoints(m, side).total * mult;
    sum += pts;
    parts.push({ pid, pts, role: v.captain === pid ? 'c' : v.vice === pid ? 'v' : '' });
  }
  if (!parts.length) return null;
  const one = p => `${{ c: 'Twój kapitan ', v: 'Twój wicekapitan ' }[p.role] || ''}${surname(p.pid)}: ${signed(p.pts)} pkt`;
  const short = p => `${surname(p.pid)}${{ c: ' (K)', v: ' (W)' }[p.role] || ''} ${signed(p.pts)}`;
  const body = parts.length === 1 ? one(parts[0]) : `${parts.map(short).join(', ')} · razem ${signed(sum)} pkt`;
  return { title: `${surname(m.p1)} ${m.s1}:${m.s2} ${surname(m.p2)}`, body, url: URLS.start, tag: `match-${m.id}` };
}

const CARD_KINDS = ['nine', 'cinder', 'killer', 'cap', 'vice', 'fish'];
const CARD_NAMES = { nine: '9-darter', cinder: 'Kopciuszek', killer: 'Pogromca', cap: 'Kapitan marzeń', vice: 'Szara eminencja', fish: 'Big Fish', leader: 'Lider', season: 'Karta sezonu' };
/**
 * The special card a finished match gives a user (the rarest one if both his players earned one), by the same rules
 * as the page: a nine-darter, a 170 checkout, an outsider / long shot / debutant knocking out a top-8 seed or reaching
 * the last 16, the quarter- or the semi-finals (Kopciuszek). Null without one.
 */
export function cardMessage(m, versions) {
  const v = versionAt(versions || [], m.start);
  if (!v || !m.done) return null;
  let best = null;
  for (const side of [1, 2]) {
    const pid = side === 1 ? m.p1 : m.p2, opp = side === 1 ? m.p2 : m.p1;
    if (!v.picks.includes(pid)) continue;
    const st = m.stats?.[`p${side}`] || {}, seed = playersById[opp]?.seed;
    const dog = ['out', 'long', 'deb'].includes(playersById[pid]?.cat);
    const kind = st.nine > 0 ? 'nine'
      : m.winner === pid && dog && m.round >= 3 && m.round <= 5 ? 'cinder'
      : m.winner === pid && dog && seed && seed <= 8 ? 'killer'
      : v.captain === pid && playerPoints(m, side).total * CAPTAIN_MULT >= CAP_DREAM ? 'cap'
      : v.vice === pid && playerPoints(m, side).total * VICE_MULT >= VICE_DREAM ? 'vice'
      : st.co170 > 0 ? 'fish' : null;
    if (kind && (!best || CARD_KINDS.indexOf(kind) < CARD_KINDS.indexOf(best.kind))) best = { kind, pid, opp, round: m.round };
  }
  if (!best) return null;
  const what = { cinder: `${surname(best.pid)} awansował do ${{ 3: '1/8 finału', 4: 'ćwierćfinału', 5: 'półfinału' }[best.round]}`, nine: `${surname(best.pid)} rzucił 9 lotek`, fish: `${surname(best.pid)} zamknął 170`, killer: `${surname(best.pid)} wyrzucił ${surname(best.opp)}`, cap: `Twój kapitan ${surname(best.pid)} dał ${CAP_DREAM}+ pkt`, vice: `Twój wicekapitan ${surname(best.pid)} dał ${VICE_DREAM}+ pkt` }[best.kind];
  return { kind: best.kind, title: `Karta specjalna: ${CARD_NAMES[best.kind]} ✨`, body: `${what}. Karta zostaje w Twojej kolekcji.`, url: URLS.start, tag: `card-${m.id}`, ttl: 12 * 3600 };
}

/**
 * Reminders due at `now`: transfer window closing (~3 h and ~1 h before) for users with transfers left,
 * and ~2 h before the squad lock for users without a squad or a champion tip.
 * Returns [{ key, messages: { userId: msg } }]; `key` is claimed in settings so each goes out once.
 */
export function reminderPlan({ now, lock, window, users, versions, champ }) {
  const plan = [];
  if (window) {
    const left = Date.parse(window.closeAt) - now;
    const stage = left > 0 && left <= 65 * 60e3 ? '1h' : left > 0 && left <= 3 * 3600e3 ? '3h' : null;
    if (stage) {
      const messages = {};
      for (const u of users) {
        const st = squadStatus({ versions: versions[u.id] || [], lock, window, now });
        if (st.mode === 'window' && st.used < st.transfers) {
          const n = st.transfers - st.used;
          messages[u.id] = {
            title: `Okno transferowe zamyka się o ${fmtHM(window.closeAt)}`,
            body: `Masz jeszcze ${n} ${transfersWord(n)} — niewykorzystane przepadają.`, url: URLS.squad, tag: `rem-${window.id}`,
          };
        } else if (st.mode === 'first') {
          messages[u.id] = { title: `Okno transferowe zamyka się o ${fmtHM(window.closeAt)}`, body: 'Nie masz jeszcze składu — ustaw go, żeby zbierać punkty.', url: URLS.squad, tag: `rem-${window.id}` };
        }
      }
      plan.push({ key: `push:rem:${window.id}:${stage}`, messages });
    }
  }
  const toLock = Date.parse(lock) - now;
  if (toLock > 0 && toLock <= 2 * 3600e3) {
    const messages = {};
    for (const u of users) {
      const noSquad = !(versions[u.id] || []).length, noChamp = !champ[u.id];
      if (!noSquad && !noChamp) continue;
      const what = noSquad && noChamp ? 'składu ani typu na mistrza' : noSquad ? 'składu' : 'typu na mistrza';
      messages[u.id] = { title: `Składy blokują się o ${fmtHM(lock)}`, body: `Nie masz jeszcze ${what}.`, url: noSquad ? URLS.squad : URLS.start, tag: 'rem-lock' };
    }
    plan.push({ key: `push:rem:lock:${lock}`, messages });
  }
  return plan;
}

/**
 * A battle: managers of the league on both sides of a match (by the squads that score it), as the page shows it.
 * Null unless both sides have someone. n = how many managers take part; the page tells the story from 4 of them.
 */
export const BATTLE_STORY = 4;
export function battleOf(m, users, versions) {
  if (!m.p1 || !m.p2) return null;
  const o = matchOwners(m, users, versions, m.start, () => null);
  if (!o.p1.length || !o.p2.length) return null;
  const n = new Set([...o.p1, ...o.p2].map(x => x.id)).size;
  return { p1: o.p1, p2: o.p2, n, name: n >= users.length ? 'Wojna totalna' : n >= 5 ? 'Wielka bitwa' : n >= 3 ? 'Starcie' : 'Sprawa honorowa' };
}
const battleUrl = id => `/fantasy-dart/#bitwa-${id}`;
const joinPl = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} i ${l[l.length - 1]}`);
/**
 * ~15 minutes before a battle of 4+ managers (cron every 15 min: a window of 20 min catches each once), a message for
 * each of its managers: { userId: msg }, or null when it is not time. m = { id, p1, p2, start, planned, plannedExact }.
 */
export function battleReminder(m, users, versions, now) {
  const t = Date.parse(m.planned || ''), left = t - now;
  if (!(left > 0 && left <= 20 * 60e3)) return null;
  const bt = battleOf(m, users, versions);
  if (!bt || bt.n < BATTLE_STORY) return null;
  const name = id => users.find(u => u.id === id)?.name || '?';
  const min = Math.max(1, Math.round(left / 60e3)), out = {};
  for (const id of new Set([...bt.p1, ...bt.p2].map(o => o.id))) {
    const inP1 = bt.p1.some(o => o.id === id), inP2 = bt.p2.some(o => o.id === id);
    const mine = inP1 && inP2 ? null : inP1 ? bt.p1 : bt.p2, theirs = mine === bt.p1 ? bt.p2 : bt.p1;
    const who = mine ? `${joinPl(['Ty', ...mine.filter(o => o.id !== id).map(o => name(o.id))])} kontra ${joinPl(theirs.map(o => name(o.id)))}.` : 'Masz obu zawodników, więc wygrywasz tak czy siak.';
    out[id] = { title: `⚔️ Za ${m.plannedExact ? '' : 'ok. '}${min} min ${bt.name}`, body: `${surname(m.p1)} – ${surname(m.p2)}. ${who}`, url: battleUrl(m.id), tag: `battle-${m.id}`, ttl: 1800 };
  }
  return out;
}
/**
 * The result message of a battle of 4+ managers says whose camp won and opens its summary; whoever counted the winner in
 * a battle of BATTLE_MIN+ managers also hears about his "Zwycięzca bitwy" card. Otherwise as it was.
 */
export function battleResultMessage(msg, m, bt, uid) {
  if (!msg || !bt || !m.done) return msg;
  const w = m.s1 > m.s2 ? 'p1' : 'p2', l = w === 'p1' ? 'p2' : 'p1';
  const inW = bt[w].some(o => o.id === uid), inL = bt[l].some(o => o.id === uid);
  const card = inW && bt.n >= BATTLE_MIN ? ' · karta Zwycięzca bitwy ✨' : '';
  if (bt.n < BATTLE_STORY) return card ? { ...msg, body: msg.body + card } : msg;
  if (inW === inL) return { ...msg, body: msg.body + card, url: battleUrl(m.id) };
  return inW ? { ...msg, title: `🏆 Bitwa wygrana! ${msg.title}`, body: `${msg.body} · Twój obóz górą${card}`, url: battleUrl(m.id) }
    : { ...msg, title: `💀 Bitwa przegrana: ${msg.title}`, body: `${msg.body} · Twój obóz poległ`, url: battleUrl(m.id) };
}

/** Per-user summary after a match day, from the standings (rank, prevRank, gain as in /api/state). */
export function dailyMessages(standings) {
  if (!standings.length) return {};
  const gainOf = s => (s.gain ?? s.total);
  const best = [...standings].sort((a, b) => gainOf(b) - gainOf(a))[0];
  const out = {};
  for (const s of standings) {
    const move = s.prevRank == null ? '' : s.prevRank > s.rank ? ` (▲${s.prevRank - s.rank})` : s.prevRank < s.rank ? ` (▼${s.rank - s.prevRank})` : ' (=)';
    out[s.id] = {
      title: 'Po dniu',
      body: `Jesteś ${s.rank}.${move}, ${signed(gainOf(s))} pkt. Manager dnia: ${best.id === s.id ? 'Ty' : best.name} ${signed(gainOf(best))}${best.id === s.id && gainOf(best) > 0 ? ' — masz kartę specjalną Manager dnia ✨' : ''}`,
      url: URLS.rank, tag: 'daily', ttl: 10 * 3600,
    };
  }
  return out;
}

// ---------- triggers (called from worker.js) ----------
/** A transfer window just opened: tell everybody. */
export const pushWindowOpened = (env, w) => safe(sendTo(env, null, 'window', windowMessage(w, data.roundStart[w.after + 1])));

/** The result message of a match saved again with another score or other points. */
export const correctionMessage = msg => msg && { ...msg, title: `✏️ Korekta: ${msg.title}` };

/**
 * A result was entered: tell the owners of its players (by the squad version that scores it). `again`: the match had
 * a result already and this one is the 'same' (nobody hears twice) or a 'fix' (they hear it as a correction).
 */
export const pushResult = (env, league, m, again = null) => safe((async () => {
  const bt = battleOf(m, league.users, league.versions);
  if (again !== 'same') await sendTo(env, league.users.map(u => u.id), 'mine', uid => {
    const msg = battleResultMessage(matchMessage(m, league.versions[uid]), m, bt, uid);
    return again === 'fix' ? correctionMessage(msg) : msg;
  });
  // A special card is announced once, also when the result is saved again (stats filled in later, a correction).
  const cards = {};
  for (const u of league.users) {
    const c = cardMessage(m, league.versions[u.id]);
    if (c && await claim(env, `push:card:${m.id}:${u.id}:${c.kind}`, new Date().toISOString())) cards[u.id] = c;
  }
  if (Object.keys(cards).length) await sendTo(env, Object.keys(cards).map(Number), 'mine', uid => cards[uid]);
})());

/** The leader's card was just stored for these users: tell each of them (it happens once per user). */
export const pushLeaderCard = (env, userIds) => safe(sendTo(env, userIds, 'mine', {
  title: `Karta specjalna: ${CARD_NAMES.leader} ✨`, body: 'Kończysz dzień na 1. miejscu w lidze. Karta zostaje w Twojej kolekcji.', url: URLS.start, tag: 'card-leader', ttl: 12 * 3600,
}));

/** The season card was just stored after the final: each user hears his place. cards = [{ user, data: { rank, of, pts } }] */
export const pushSeasonCard = (env, cards) => {
  const by = Object.fromEntries(cards.map(c => [c.user, c.data]));
  return safe(sendTo(env, cards.map(c => c.user), 'mine', uid => ({
    title: `${CARD_NAMES.season} ✨`, body: `Koniec MŚ: ${by[uid].rank}. miejsce z ${by[uid].of}, ${String(by[uid].pts).replace('.', ',')} pkt. Karta zostaje w Twojej kolekcji.`,
    url: URLS.start, tag: 'card-season', ttl: 48 * 3600,
  })));
};

/** New league chat message: everybody who opted in except the author, at most one every 10 minutes per user. */
const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
/** A chat message as a notification: a shared picture of a match day (a link to its day) reads as its title, not as an address. */
const DAY_PIC = { kurier: '📰 Kurier Dartowy', punkty: '🏆 Punkty dnia', wyroznienia: '🏅 Wyróżnienia dnia' };
export const chatBody = text => {
  const tape = text.match(/https?:\/\/\S*#czat\/tasma-\d+/);
  if (tape) { const rest = text.replace(tape[0], '').trim(); return `📈 Przebieg meczu${rest ? ` · ${rest}` : ''}`.slice(0, 140); }
  const half = text.match(/https?:\/\/\S*#czat\/polmetek-\d+-[a-z]+/);
  if (half) { const rest = text.replace(half[0], '').trim(); return `🌗 Slajd z półmetka${rest ? ` · ${rest}` : ''}`.slice(0, 140); }
  const odds = text.match(/https?:\/\/\S*#czat\/szanse-[\w.-]+/);
  if (odds) { const rest = text.replace(odds[0], '').trim(); return `🎲 Miejsce na koniec: szanse${rest ? ` · ${rest}` : ''}`.slice(0, 140); }
  const m = text.match(/https?:\/\/\S*#czat\/(kurier|punkty|wyroznienia)-(\d{4})-(\d\d)-(\d\d)/);
  if (!m) return text.slice(0, 140);
  const rest = text.replace(m[0], '').trim();
  return `${DAY_PIC[m[1]]}, ${Number(m[4])} ${MONTHS_GEN[Number(m[3]) - 1]}${rest ? ` · ${rest}` : ''}`.slice(0, 140);
};
export const pushChat = (env, author, text, now) => safe((async () => {
  const { results } = await env.DB.prepare('SELECT user_id, prefs FROM push_subs WHERE user_id <> ?').bind(author.id).all();
  const iso = new Date(now).toISOString(), cutoff = new Date(now - 10 * 60e3).toISOString();
  const allowed = [];
  for (const user_id of new Set(results.filter(r => prefsOf(r).chat).map(r => r.user_id))) {
    const r = await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value < ?")
      .bind(`push:chat:${user_id}`, iso, cutoff).run();
    if (r.meta.changes) allowed.push(user_id);
  }
  if (allowed.length) await sendTo(env, allowed, 'chat', { title: `${author.name} na czacie`, body: chatBody(text), url: URLS.chat, tag: 'chat' });
})());

/** Test message to my own subscriptions; returns the push services' statuses. */
/**
 * A one-off message from the admin to everyone with `cat` switched on (default: the transfer window's category). Only a
 * link inside the league is allowed; the result lists each subscription's push-service status.
 */
export function adminMessage(b) {
  const title = String(b.title || '').trim(), body = String(b.body || '').trim();
  const cat = b.cat || 'window', url = b.url || URLS.start;
  if (!title || !body) return { error: 'Podaj "title" i "body".' };
  if (title.length > 80 || body.length > 240) return { error: 'Za długi tytuł (80) albo treść (240).' };
  if (!Object.hasOwn(PREF_DEFAULTS, cat)) return { error: `Nieznana kategoria: ${cat}.` };
  if (!/^\/fantasy-dart\//.test(url)) return { error: 'Link musi prowadzić do /fantasy-dart/.' };
  return { cat, msg: { title, body, url, tag: String(b.tag || 'admin').slice(0, 32), ttl: 12 * 3600 } };
}
export const pushAdmin = (env, cat, msg) => sendTo(env, null, cat, msg);
export const pushTest = (env, me) => sendTo(env, [me.id], 'test', { title: 'Fantasy Dart 🎯', body: `Działa! Powiadomienia dla: ${me.name}.`, url: URLS.start, tag: 'test', ttl: 600 });

/** Cron (every 15 min): reminders, and the summary of a match day once it is over. */
/** snap = the league snapshot (src/league.js), valid at `now`; state() = the whole state for nobody in particular. */
export async function pushCron(env, now, { snap, state }) {
  if (!env.VAPID_PUBLIC) return;
  const any = await env.DB.prepare('SELECT 1 FROM push_subs LIMIT 1').first();
  if (!any) return;
  const { lock, window, versions, champ } = snap.private;
  for (const r of reminderPlan({ now, lock, window, users: snap.standings, versions, champ })) {
    // Claiming "1h" also covers "3h" that we never got to (no 3 h reminder an hour before).
    if (r.key.endsWith(':1h')) await claim(env, r.key.replace(/:1h$/, ':3h'), 'skipped');
    if (await claim(env, r.key, new Date(now).toISOString())) await sendTo(env, Object.keys(r.messages).map(Number), 'reminder', uid => r.messages[uid]);
  }
  // ~15 min before a battle of 4+ managers: its managers (once per match).
  for (const json of snap.matches) {
    if (!json.includes('"done":false')) continue;
    const m = JSON.parse(json), msgs = battleReminder(m, snap.standings, versions, now);
    if (msgs && Object.keys(msgs).length && await claim(env, `push:battle:${m.id}`, new Date(now).toISOString())) await sendTo(env, Object.keys(msgs).map(Number), 'mine', uid => msgs[uid]);
  }
  // The summary of a match day once every match planned for it has a result (often entered the next morning),
  // not between 1:00 and 7:00 Warsaw time; only for the newest day, and once per day.
  const clock = warsawClock(now);
  if (clock.minutes < 60 || clock.minutes >= 420) {
    const day = snap.lastDay;
    if (day?.over && now - Date.parse(day.key + 'T06:00:00Z') < 3 * 864e5 && await claim(env, `push:daily:${day.key}`, new Date(now).toISOString())) {
      const msgs = dailyMessages((await state()).standings);
      await sendTo(env, null, 'daily', uid => msgs[uid] || null);
    }
  }
}

// ---------- API: /api/push/* ----------
export async function pushRoute(route, body, me, env, json, fail) {
  if (route === 'GET /api/push/key') return json({ key: env.VAPID_PUBLIC || null });
  if (!me) return fail('Zaloguj się ponownie.', 401);
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
  if (route === 'POST /api/push/subscribe') {
    const { p256dh, auth } = body.keys || {};
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || typeof p256dh !== 'string' || typeof auth !== 'string') return fail('Zła subskrypcja.');
    if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return fail('Zła subskrypcja.');
    await env.DB.prepare(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, prefs, created_at, fails) VALUES (?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(endpoint) DO UPDATE SET prefs = CASE WHEN push_subs.user_id = excluded.user_id THEN push_subs.prefs ELSE excluded.prefs END,
        user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, fails = 0`)
      .bind(me.id, endpoint, p256dh, auth, JSON.stringify(PREF_DEFAULTS), new Date().toISOString()).run();
    const row = await env.DB.prepare('SELECT prefs FROM push_subs WHERE endpoint = ?').bind(endpoint).first();
    return json({ ok: true, prefs: prefsOf(row) });
  }
  if (route === 'POST /api/push/prefs') {
    const prefs = Object.fromEntries(Object.keys(PREF_DEFAULTS).map(k => [k, body.prefs?.[k] == null ? PREF_DEFAULTS[k] : !!body.prefs[k]]));
    const r = await env.DB.prepare('UPDATE push_subs SET prefs = ? WHERE endpoint = ? AND user_id = ?').bind(JSON.stringify(prefs), endpoint, me.id).run();
    if (!r.meta.changes) return fail('Nie znaleziono subskrypcji — włącz powiadomienia ponownie.', 404);
    return json({ ok: true, prefs });
  }
  if (route === 'POST /api/push/unsubscribe') {
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(endpoint, me.id).run();
    return json({ ok: true });
  }
  if (route === 'POST /api/push/test') {
    if (!env.VAPID_PUBLIC) return fail('Brak kluczy VAPID na serwerze.', 500);
    const results = (await pushTest(env, me)).filter(Boolean);
    if (!results.length) return fail('Brak subskrypcji na tym koncie — włącz powiadomienia.', 404);
    return json({ ok: true, results });
  }
  return fail('Not found', 404);
}
