// Fetches free-licence page thumbnails for players that have an English Wikipedia article.
import fs from 'node:fs';
const w = fs.readFileSync('wiki/wc2027.wiki', 'utf8');
const lines = w.split('\n');
const qs = lines.findIndex(l => l.startsWith('===List of qualifiers==='));
const qe = lines.findIndex((l, i) => i > qs && l.startsWith('==Schedule=='));
const titles = {}; // display name -> article title
for (let i = qs; i < qe; i++) {
  const m = lines[i].match(/\{\{flagathlete\|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\|[A-Z]{3}\}\}/);
  if (m) titles[(m[2] || m[1]).trim()] = m[1].trim();
}
const all = Object.values(titles);
const images = {};
for (let i = 0; i < all.length; i += 40) {
  const batch = all.slice(i, i + 40);
  const url = 'https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=160&pilicense=free&titles=' + encodeURIComponent(batch.join('|'));
  const r = await (await fetch(url, { headers: { 'user-agent': 'fantasy-darts-hobby/1.0' } })).json();
  const back = {}; // resolved title -> requested title
  for (const t of batch) back[t] = t;
  for (const n of r.query.normalized || []) back[n.to] = back[n.from] || n.from;
  for (const n of r.query.redirects || []) back[n.to] = back[n.from] || n.from;
  for (const p of Object.values(r.query.pages)) if (p.thumbnail) images[back[p.title] || p.title] = p.thumbnail.source;
}
const byName = {};
for (const [name, title] of Object.entries(titles)) if (images[title]) byName[name] = images[title];
fs.writeFileSync('wiki/images.json', JSON.stringify(byName, null, 1));
console.log('articles', all.length, 'with free image', Object.keys(byName).length);
