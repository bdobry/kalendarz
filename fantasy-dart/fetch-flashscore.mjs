// Adds each player's Flashscore slug ("littler-luke-0URN6Xks") to src/data.json as `fs`,
// so the app can link a match to https://www.flashscore.pl/mecz/dart/<fs1>/<fs2>/.
// Run: node fetch-flashscore.mjs   (only fills players that have no `fs` yet)
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('./src/data.json', import.meta.url);
const data = JSON.parse(readFileSync(file, 'utf8'));
const norm = s => s.replace(/ł/g, 'l').replace(/Ł/g, 'L').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

const search = async q => {
  const url = `https://s.livesport.services/api/v2/search/?q=${encodeURIComponent(q)}&lang-id=8&type-ids=3&project-id=8&project-type-id=1&sport-ids=14`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  return (await res.json()).filter(r => r.sport?.id === 14 && r.type?.id === 3);
};

const missing = [];
for (const p of data.players) {
  if (p.fs) continue;
  const parts = p.name.split(' ');
  let hits = await search(p.name);
  if (!hits.length) hits = await search(parts.slice(1).join(' '));
  const want = norm(p.name);
  // Nicknames: same surname, one first name starts with the other ("Cam" / "Cameron").
  const first = norm(parts[0]);
  const nick = h => { const [hl, ...hf] = h.name.split(' '); const f = norm(hf.join(' ')); return norm(hl) === norm(parts.slice(1).join(' ')) && (f.startsWith(first) || first.startsWith(f)); };
  const hit = hits.find(h => norm(h.name) === want) || hits.filter(nick).length === 1 && hits.find(nick) || (hits.length === 1 ? hits[0] : null);
  if (hit) { p.fs = `${hit.url}-${hit.id}`; console.log(p.name, '→', p.fs, norm(hit.name) === want ? '' : `(only hit: ${hit.name})`); }
  else { missing.push(p.name); console.log(p.name, '→ ?', hits.map(h => h.name).join(' | ')); }
  await new Promise(r => setTimeout(r, 150));
}
writeFileSync(file, JSON.stringify(data, null, 1) + '\n');
console.log(missing.length ? `\nMissing (${missing.length}): ${missing.join(', ')}` : '\nAll players have fs.');
