import { describe, it, expect } from 'vitest';
import data from './src/data.json';
import { buildMatches, matchId, ROUNDS, CATS } from './src/scoring.js';
import { adminMessage } from './src/push.js';
import {
  b64u, unb64u, encryptPayload, decryptPayload, vapidAuth, reminderPlan, matchMessage, cardMessage, dailyMessages, windowMessage, warsawClock,
  battleOf, battleReminder, battleResultMessage, correctionMessage, chatBody,
} from './src/push.js';

describe('aes128gcm (RFC 8291)', () => {
  it('matches the RFC 8291 Appendix A test vector', async () => {
    const out = await encryptPayload('When I grow up, I want to be a watermelon',
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', {
        asPublic: unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
        asPrivate: unb64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'),
      });
    expect(b64u(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('round-trips with a freshly generated receiver key pair', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const uaPrivate = unb64u((await crypto.subtle.exportKey('jwk', pair.privateKey)).d);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const msg = JSON.stringify({ title: 'Okno transferowe otwarte 🔁', body: 'Zażółć gęślą jaźń' });
    const out = await encryptPayload(msg, b64u(uaPublic), b64u(auth));
    expect(out.length).toBe(16 + 4 + 1 + 65 + new TextEncoder().encode(msg).length + 1 + 16);
    expect([...out.slice(16, 21)]).toEqual([0, 0, 16, 0, 65]); // rs = 4096, idlen = 65
    expect(out[21]).toBe(4); // keyid = uncompressed sender public key
    expect(await decryptPayload(out, uaPublic, uaPrivate, auth)).toBe(msg);
  });
});

describe('VAPID (RFC 8292)', () => {
  it('builds an ES256 JWT that verifies with the public key', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKey = b64u(await crypto.subtle.exportKey('raw', pair.publicKey));
    const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
    const now = Date.parse('2026-12-20T10:00:00Z');
    const h = await vapidAuth('https://fcm.googleapis.com/fcm/send/abc:def', { publicKey, privateKey, subject: 'https://nierobie.pl/fantasy-dart/' }, now);
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h);
    expect(m).toBeTruthy();
    expect(m[4]).toBe(publicKey);
    const dec = s => JSON.parse(new TextDecoder().decode(unb64u(s)));
    expect(dec(m[1])).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(dec(m[2])).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'https://nierobie.pl/fantasy-dart/' });
    const sig = unb64u(m[3]);
    expect(sig.length).toBe(64);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, sig, new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
});

const ofCat = cat => data.players.filter(p => p.cat === cat).map(p => p.id);
const squad = () => { const picks = CATS.flatMap(c => ofCat(c.id).slice(0, c.picks)); return { picks, captain: picks[0], vice: picks[1] }; };

describe('reminders', () => {
  const lock = '2026-12-12T12:30:00Z';
  const window = { id: 'w1', after: 1, transfers: 2, openedAt: '2026-12-19T23:00:00Z', closeAt: '2026-12-20T12:30:00Z' };
  const s = squad();
  const swapped = { ...s, picks: s.picks.map((p, i) => (i === 9 ? ofCat('deb')[5] : p)) }; // one transfer
  const swapped2 = { ...swapped, picks: swapped.picks.map((p, i) => (i === 8 ? ofCat('long')[5] : p)) }; // two transfers
  const users = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }, { id: 4, name: 'D' }];
  const versions = {
    1: [{ savedAt: '2026-12-10T10:00:00Z', ...s }],
    2: [{ savedAt: '2026-12-10T10:00:00Z', ...s }, { savedAt: '2026-12-20T08:00:00Z', ...swapped }],
    3: [{ savedAt: '2026-12-10T10:00:00Z', ...s }, { savedAt: '2026-12-20T08:00:00Z', ...swapped2 }],
  };
  const at = iso => reminderPlan({ now: Date.parse(iso), lock, window, users, versions, champ: { 1: 'luke-littler' } });

  it('nothing well before the close', () => expect(at('2026-12-20T06:00:00Z')).toEqual([]));

  it('3 h before: users with transfers left (and without a squad), not those who used them all', () => {
    const [r] = at('2026-12-20T09:45:00Z');
    expect(r.key).toBe('push:rem:w1:3h');
    expect(Object.keys(r.messages).map(Number).sort()).toEqual([1, 2, 4]);
    expect(r.messages[1].body).toContain('2 transfery');
    expect(r.messages[2].body).toContain('1 transfer ');
    expect(r.messages[4].body).toContain('Nie masz jeszcze składu');
  });

  it('1 h before uses its own key', () => expect(at('2026-12-20T11:40:00Z')[0].key).toBe('push:rem:w1:1h'));
  it('nothing after the close', () => expect(at('2026-12-20T12:31:00Z')).toEqual([]));

  it('2 h before the lock: users missing a squad or the champion tip', () => {
    const plan = reminderPlan({ now: Date.parse('2026-12-12T11:00:00Z'), lock, window: null, users, versions, champ: { 1: 'luke-littler' } });
    expect(plan).toHaveLength(1);
    expect(plan[0].key).toBe(`push:rem:lock:${lock}`);
    expect(Object.keys(plan[0].messages).map(Number)).toEqual([2, 3, 4]);
    expect(plan[0].messages[4].body).toBe('Nie masz jeszcze składu ani typu na mistrza.');
    expect(plan[0].messages[2].body).toBe('Nie masz jeszcze typu na mistrza.');
  });
});

describe('messages', () => {
  it('a chat message with a shared Kurier Dartowy reads as its title', () => {
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/kurier-2026-12-17 Price dołączył do naszych')).toBe('📰 Kurier Dartowy, 17 grudnia · Price dołączył do naszych');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/kurier-2027-01-03')).toBe('📰 Kurier Dartowy, 3 stycznia');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/punkty-2026-12-17 i kto tu rządzi')).toBe('🏆 Punkty dnia, 17 grudnia · i kto tu rządzi');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/tasma-213 ale mecz')).toBe('📈 Przebieg meczu · ale mecz');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/polmetek-5-cover kto da więcej')).toBe('🌗 Slajd z półmetka · kto da więcej');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/szanse-118-3.2s_-5._2s no to pięknie')).toBe('🎲 Miejsce na koniec: szanse · no to pięknie');
    expect(chatBody('https://nierobie.pl/fantasy-dart/#czat/wyroznienia-2026-12-16')).toBe('🏅 Wyróżnienia dnia, 16 grudnia');
    expect(chatBody('zwykła wiadomość')).toBe('zwykła wiadomość');
  });
  it('special card for a nine-darter, a 170 and an outsider beating a top-8 seed', () => {
    const base = { t180: 0, co100: 0, co170: 0, coPct: 40, avg: 90, nine: 0 };
    const at = '2026-01-01T00:00:00Z';
    const play = (s1, s2, st1 = {}, st2 = {}) => buildMatches(data, { [matchId(1, 0)]: { s1, s2, stats: { p1: { ...base, ...st1 }, p2: { ...base, ...st2 } } } })[0];
    const own = (m, pid) => [{ savedAt: at, picks: [pid], captain: pid, vice: 'x' }];
    let m = play(3, 0, { nine: 1, co170: 1, co100: 1 });
    expect(cardMessage(m, own(m, m.p1))).toMatchObject({ kind: 'nine', tag: 'card-101' });
    expect(cardMessage(m, own(m, m.p2))).toBe(null);
    expect(cardMessage(m, [])).toBe(null);
    m = play(3, 1, {}, { co170: 1, co100: 1 });
    expect(cardMessage(m, own(m, m.p2)).kind).toBe('fish');
    expect(cardMessage(m, own(m, m.p1))).toBe(null);
    // match 101 is seed 1 against an unseeded player: the upset gives the card, the expected win does not
    const byId = Object.fromEntries(data.players.map(p => [p.id, p]));
    expect(byId[m.p1].seed).toBe(1);
    const upset = play(1, 3);
    expect(cardMessage(upset, own(upset, upset.p2))?.kind ?? null).toBe(['out', 'long', 'deb'].includes(byId[upset.p2].cat) ? 'killer' : null);
    expect(cardMessage(upset, own(upset, upset.p1))).toBe(null);
  });
  it('special card Kopciuszek for an underdog winning in rounds 3 to 5, not for a favourite or another round', () => {
    const dog = data.players.find(p => ['out', 'long', 'deb'].includes(p.cat)), fav = data.players.find(p => p.seed === 1);
    const at = '2026-01-01T00:00:00Z', own = pid => [{ savedAt: at, picks: [pid], captain: 'x', vice: 'y' }];
    const m = round => ({ id: 300, round, p1: dog.id, p2: fav.id, start: '2026-12-27T12:00:00Z', s1: 4, s2: 1, done: true, winner: dog.id, stats: null });
    expect(cardMessage(m(3), own(dog.id))).toMatchObject({ kind: 'cinder', title: 'Karta specjalna: Kopciuszek ✨' });
    expect(cardMessage(m(3), own(dog.id)).body).toContain('awansował do 1/8 finału');
    expect(cardMessage(m(5), own(dog.id)).body).toContain('półfinału');
    expect(cardMessage(m(2), own(dog.id)).kind).toBe('killer');
    expect(cardMessage(m(6), own(dog.id)).kind).toBe('killer');
    expect(cardMessage(m(4), own(fav.id))).toBe(null);
    expect(cardMessage({ ...m(4), p1: fav.id, p2: dog.id, winner: fav.id }, own(fav.id))).toBe(null);
  });
  it('match result for an owner, with the captain multiplier', () => {
    const full = { t180: 2, co100: 1, co170: 0, coPct: 50, avg: 101, nine: 0 };
    const matches = buildMatches(data, { [matchId(1, 0)]: { s1: 3, s2: 0, stats: { p1: full, p2: { ...full, avg: 90 } } } });
    const m = matches[0];
    const s = { picks: [m.p1], captain: m.p1, vice: 'x' };
    const msg = matchMessage(m, [{ savedAt: '2026-01-01T00:00:00Z', ...s }]);
    // 3 win + 3 sets + 2×180 + 2 co100 + 3 avg = 13, ×2 for the captain
    expect(msg.body).toMatch(/^Twój kapitan .+: \+26 pkt$/);
    expect(msg.title).toMatch(/ 3:0 /);
    expect(msg.tag).toBe('match-101');
    expect(matchMessage(m, [])).toBe(null);
    expect(matchMessage(m, [{ savedAt: '2026-01-01T00:00:00Z', picks: ['nobody'], captain: 'nobody', vice: 'x' }])).toBe(null);
  });

  it('daily summary with rank movement and the manager of the day', () => {
    const msgs = dailyMessages([
      { id: 1, name: 'Kuba', rank: 1, prevRank: 2, gain: 41, total: 100 },
      { id: 2, name: 'Ola', rank: 2, prevRank: 1, gain: 19, total: 90 },
    ]);
    expect(msgs[2].body).toBe('Jesteś 2. (▼1), +19 pkt. Manager dnia: Kuba +41');
    expect(msgs[1].body).toBe('Jesteś 1. (▲1), +41 pkt. Manager dnia: Ty +41 — masz kartę specjalną Manager dnia ✨');
  });

  it('window opened', () => {
    const msg = windowMessage({ id: 'w1', after: 1, transfers: 2 }, '2026-12-20T12:30:00Z');
    expect(msg.body).toMatch(/^Masz 2 transfery do .*13:30\.$/);
  });

  it('Warsaw clock', () => {
    expect(warsawClock(Date.parse('2026-12-20T00:30:00Z'))).toEqual({ date: '2026-12-20', minutes: 90 });
    expect(ROUNDS[1].n).toBe(64);
  });
});

describe('battles', () => {
  const full = { t180: 2, co100: 1, co170: 0, coPct: 50, avg: 101, nine: 0 };
  const users = [1, 2, 3, 4, 5, 6].map(id => ({ id, name: `M${id}` }));
  const setup = (sides, res) => {
    const m = buildMatches(data, res ? { [matchId(1, 0)]: res } : {})[0];
    const versions = Object.fromEntries(Object.entries(sides).map(([id, s]) => [id, [{ savedAt: '2026-01-01T00:00:00Z', picks: [m[s]], captain: m[s], vice: 'x' }]]));
    return { m: { ...m, planned: '2026-12-20T15:35:00.000Z', plannedExact: false }, versions };
  };
  const at = iso => Date.parse(iso);

  it('needs managers on both sides; the name grows with how many take part', () => {
    expect(battleOf(setup({ 1: 'p1', 2: 'p1' }).m, users, setup({ 1: 'p1', 2: 'p1' }).versions)).toBe(null);
    const { m, versions } = setup({ 1: 'p1', 2: 'p2', 3: 'p1', 4: 'p2' });
    expect(battleOf(m, users, versions)).toMatchObject({ n: 4, name: 'Starcie' });
    const all = setup({ 1: 'p1', 2: 'p2', 3: 'p1', 4: 'p2', 5: 'p1', 6: 'p1' });
    expect(battleOf(all.m, users, all.versions).name).toBe('Wojna totalna');
  });

  it('reminds the managers of a battle of 4+ about 15 minutes before, from their side', () => {
    const { m, versions } = setup({ 1: 'p1', 2: 'p2', 3: 'p1', 4: 'p2' });
    expect(battleReminder(m, users, versions, at('2026-12-20T15:00:00Z'))).toBe(null);
    const msgs = battleReminder(m, users, versions, at('2026-12-20T15:22:00Z'));
    expect(Object.keys(msgs).map(Number).sort()).toEqual([1, 2, 3, 4]);
    expect(msgs[1].title).toBe('⚔️ Za ok. 13 min Starcie');
    expect(msgs[1].body).toMatch(/\. Ty i M3 kontra M2 i M4\.$/);
    expect(msgs[1].url).toBe(`/fantasy-dart/#bitwa-${m.id}`);
    const three = setup({ 1: 'p1', 2: 'p2', 3: 'p1' });
    expect(battleReminder(three.m, users, three.versions, at('2026-12-20T15:22:00Z'))).toBe(null);
  });

  it('the result says whose camp won', () => {
    const { m, versions } = setup({ 1: 'p1', 2: 'p2', 3: 'p1', 4: 'p2' }, { s1: 3, s2: 1, stats: { p1: full, p2: full } });
    const bt = battleOf(m, users, versions);
    const win = battleResultMessage(matchMessage(m, versions[1]), m, bt, 1), lose = battleResultMessage(matchMessage(m, versions[2]), m, bt, 2);
    expect(win.title).toMatch(/^🏆 Bitwa wygrana! /);
    expect(win.body).toMatch(/· Twój obóz górą · karta Zwycięzca bitwy ✨$/);
    expect(lose.title).toMatch(/^💀 Bitwa przegrana: /);
    expect(battleResultMessage(null, m, bt, 5)).toBe(null);
    expect(correctionMessage(null)).toBe(null);
    expect(correctionMessage(win)).toEqual({ ...win, title: `✏️ Korekta: ${win.title}` });
    expect(lose.body).not.toContain('karta');
    // three managers: no battle story, but the winners hear about the card; two managers: nothing changes
    const three = setup({ 1: 'p1', 2: 'p2', 3: 'p1' }, { s1: 3, s2: 1, stats: { p1: full, p2: full } }), bt3 = battleOf(three.m, users, three.versions);
    const w3 = matchMessage(three.m, three.versions[1]), l3 = matchMessage(three.m, three.versions[2]);
    expect(battleResultMessage(w3, three.m, bt3, 1)).toEqual({ ...w3, body: `${w3.body} · karta Zwycięzca bitwy ✨` });
    expect(battleResultMessage(l3, three.m, bt3, 2)).toBe(l3);
    const two = setup({ 1: 'p1', 2: 'p2' }, { s1: 3, s2: 1, stats: { p1: full, p2: full } }), w2 = matchMessage(two.m, two.versions[1]);
    expect(battleResultMessage(w2, two.m, battleOf(two.m, users, two.versions), 1)).toBe(w2);
  });
});

describe('admin push', () => {
  it('needs a title and a body, a known category and a link inside the league', () => {
    expect(adminMessage({ title: 'T', body: 'B' })).toMatchObject({ cat: 'window', msg: { title: 'T', body: 'B', url: '/fantasy-dart/#start' } });
    expect(adminMessage({ title: 'T' }).error).toBeTruthy();
    expect(adminMessage({ title: 'T', body: 'B', cat: 'nope' }).error).toBeTruthy();
    expect(adminMessage({ title: 'T', body: 'B', url: 'https://example.com/' }).error).toBeTruthy();
  });
});
