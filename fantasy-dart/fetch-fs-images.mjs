// Fills `img` for players that have none (no free Wikipedia photo) with their Flashscore headshot (100×100 PNG),
// found by the player's Flashscore id (`fs`, see fetch-flashscore.mjs). Private, non-commercial league.
// Run: node fetch-fs-images.mjs   (only touches players without `img`)
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('./src/data.json', import.meta.url);
const data = JSON.parse(readFileSync(file, 'utf8'));
const BASE = 'https://static.flashscore.com/res/image/data/';

const search = async q => {
  const url = `https://s.livesport.services/api/v2/search/?q=${encodeURIComponent(q)}&lang-id=8&type-ids=3&project-id=8&project-type-id=1&sport-ids=14`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  return (await res.json()).filter(r => r.sport?.id === 14 && r.type?.id === 3);
};

const missing = [];
for (const p of data.players) {
  if (p.img || !p.fs) continue;
  const id = p.fs.split('-').pop();
  const last = p.fs.slice(0, p.fs.length - id.length - 1).replace(/-/g, ' ');
  let hit = null;
  for (const q of [p.name, last, p.name.split(' ').slice(1).join(' ')]) {
    hit = (await search(q)).find(h => h.id === id);
    if (hit) break;
    await new Promise(r => setTimeout(r, 150));
  }
  const img = hit?.images?.find(i => i.variantTypeId === 15) || hit?.images?.[0];
  if (img) { p.img = BASE + img.path; console.log(p.name, '→', p.img); }
  else { missing.push(p.name); console.log(p.name, '→ ?'); }
  await new Promise(r => setTimeout(r, 150));
}
writeFileSync(file, JSON.stringify(data, null, 1) + '\n');
console.log(missing.length ? `\nStill no photo (${missing.length}): ${missing.join(', ')}` : '\nEvery player has a photo.');
