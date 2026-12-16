// Draws the Fantasy Dart logo (a dartboard with its 20 segment pulled out) and writes every icon the app uses:
// logo.svg (favicon, login screen), icon-*.png, maskable-*.png, apple-touch-icon.png and the monochrome badge-96.png.
// Usage, from the repo root: node fantasy-dart/gen-icons.mjs   (rasterises with the installed Google Chrome via Playwright)
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = new URL('../public/fantasy-dart/icons/', import.meta.url);
const RED = '#ff5a5f', GREEN = '#34d399', WHITE = '#e8eaed', DARK = '#0d1014';
const f = n => +n.toFixed(2);
const pt = (cx, cy, r, a) => [f(cx + r * Math.sin(a * Math.PI / 180)), f(cy - r * Math.cos(a * Math.PI / 180))];
// A ring sector between radii r1 < r2 and angles a1 < a2 (degrees, 0 = up, clockwise).
function seg(cx, cy, r1, r2, a1, a2) {
  const [x1, y1] = pt(cx, cy, r2, a1), [x2, y2] = pt(cx, cy, r2, a2);
  if (!r1) return `M${cx},${cy} L${x1},${y1} A${r2},${r2} 0 0 1 ${x2},${y2} Z`;
  const [x3, y3] = pt(cx, cy, r1, a2), [x4, y4] = pt(cx, cy, r1, a1);
  return `M${x1},${y1} A${r2},${r2} 0 0 1 ${x2},${y2} L${x3},${y3} A${r1},${r1} 0 0 0 ${x4},${y4} Z`;
}
const wedge = (cx, cy, R, a1, a2, bands) => bands.map(([r1, r2, c]) => `<path d="${seg(cx, cy, r1 * R, r2 * R, a1, a2)}" fill="${c}" stroke="${DARK}" stroke-width="5" stroke-linejoin="round"/>`).join('');

// The mark on a 512 grid; `scale` shrinks it around the centre (maskable icons keep it inside the safe zone).
function mark(scale = 1) {
  const cx = 256, cy = 288, R = 172, n = 10, s = 360 / n;
  let g = '';
  for (let i = 1; i < n; i++) {
    const a1 = -s / 2 + i * s, hi = i % 2 ? '#3d4652' : '#4a5361', lo = i % 2 ? '#20252d' : '#2a3039';
    g += wedge(cx, cy, R, a1, a1 + s, [[.86, 1, hi], [.6, .86, lo], [.47, .6, hi], [.2, .47, lo]]);
  }
  return `<g transform="translate(${f(256 * (1 - scale))} ${f(256 * (1 - scale))}) scale(${scale})">${g}
    <circle cx="${cx}" cy="${cy}" r="${.2 * R}" fill="${GREEN}" stroke="${DARK}" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="${.1 * R}" fill="${RED}"/>
    <g filter="url(#sh)">${wedge(cx, cy - 44, R, -s / 2, s / 2, [[.86, 1, RED], [.6, .86, WHITE], [.47, .6, GREEN], [.2, .47, WHITE]])}</g></g>`;
}
const icon = ({ scale = 1, rx = 0 } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs><radialGradient id="bg" cx="50%" cy="42%" r="70%"><stop offset="0" stop-color="#1a2027"/><stop offset=".6" stop-color="#0d1014"/><stop offset="1" stop-color="#07090b"/></radialGradient>
  <filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="10" stdDeviation="7" flood-color="#000" flood-opacity=".5"/></filter></defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)"/>${mark(scale)}</svg>`;
// Notification badge: Android paints only its alpha, so it is a white silhouette on transparent.
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96"><rect width="96" height="96" fill="#000"/>
  <circle cx="48" cy="54" r="34" fill="#fff"/><path d="${seg(48, 54, 0, 40, -21, 21)}" fill="#000"/><path d="${seg(48, 44, 9, 34, -15, 15)}" fill="#fff"/>
  <circle cx="48" cy="54" r="19" fill="none" stroke="#000" stroke-width="4"/><circle cx="48" cy="54" r="5" fill="#000"/></mask></defs>
  <rect width="96" height="96" fill="#fff" mask="url(#m)"/></svg>`;

const logo = icon({ rx: 112 });
writeFileSync(new URL('logo.svg', OUT), logo + '\n');

const browser = await chromium.launch({ channel: 'chrome' });
async function png(svg, size, name) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<!DOCTYPE html><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: new URL(name, OUT).pathname, omitBackground: name.startsWith('badge') });
  await page.close();
}
await png(icon(), 192, 'icon-192.png');
await png(icon(), 512, 'icon-512.png');
await png(icon({ scale: .8 }), 192, 'maskable-192.png');
await png(icon({ scale: .8 }), 512, 'maskable-512.png');
await png(icon({ scale: .9 }), 180, 'apple-touch-icon.png');
await png(badge, 96, 'badge-96.png');
await browser.close();
console.log('icons written to', OUT.pathname);
