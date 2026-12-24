// The 3D cabinet of a manager: the special cards around the league's trophy, a dartboard behind. Plain WebGL 1, no
// library and no model files: every shape is computed here. Loaded by index.html (casePaint) when it is first opened;
// a classic script, so it uses the page's own helpers (S, cardModel, drawCard, deckList, loadPic, …).
// The trophy: a dark one "to be won" until the final, then gold with the name in the champion's cabinet only; the
// others have their season card on the plinth.
window.Gablota = (() => {
  let cur = null;   // the open cabinet: { uid, el, stop }
  const TAU = Math.PI * 2, BC = "'Barlow Condensed','Arial Narrow',system-ui,sans-serif";
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---------- matrices (column-major) ----------
  const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };
  const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const scale = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const persp = (f, asp, n, r) => [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (r + n) / (n - r), -1, 0, 0, (2 * r * n) / (n - r), 0];

  const VS = `attribute vec3 p,n;attribute vec2 u;uniform mat4 M,V;varying vec3 w,N;varying vec2 U;
    void main(){vec4 q=M*vec4(p,1.);w=q.xyz;N=mat3(M)*n;U=u;gl_Position=V*q;}`;
  // mode 0 metal, 1 card, 2 floor, 3 printed surface, 4 matt. The room is a function of the direction: two soft windows and a lamp.
  const FS = `precision highp float;varying vec3 w,N;varying vec2 U;uniform vec3 eye,col;uniform float mode,foil,dim;uniform sampler2D T;
    vec3 env(vec3 d){float y=d.y;vec3 c=mix(vec3(.04,.036,.032),vec3(.2,.2,.23),smoothstep(-.5,.9,y));float a=atan(d.x,d.z);
      c+=vec3(2.6,2.4,2.1)*smoothstep(.34,.2,abs(a-.9))*smoothstep(-.3,.05,y)*smoothstep(.95,.6,y);
      c+=vec3(.9,1.1,1.6)*smoothstep(.2,.1,abs(a+1.25))*smoothstep(-.5,0.,y);
      c+=vec3(1.5)*smoothstep(.86,.95,y);c+=vec3(.6,.46,.24)*smoothstep(.25,0.,abs(y+.32))*.5;return c;}
    vec3 hue(float h){return clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);}
    void main(){vec3 n=normalize(N),v=normalize(eye-w);if(dot(n,v)<0.)n=-n;vec3 r=reflect(-v,n);float fr=pow(1.-max(dot(n,v),0.),5.),al=1.;vec3 c;
      if(mode<.5){c=env(r)*mix(col,vec3(1.),fr)+col*vec3(.17,.16,.12)*(.6+.6*max(n.y,0.)+.5*max(dot(n,v),0.));}
      else if(mode<1.5){vec4 t=texture2D(T,U);if(t.a<.35)discard;al=t.a;t.rgb/=max(t.a,.01);float k=dot(v,normalize(vec3(.6,.5,.6)));
        float b=sin((U.x*.9+U.y*1.4+k*2.2)*9.);vec3 h=hue(fract(U.x*.5+U.y*.8+k*1.8));
        c=t.rgb*(.92+.2*max(n.z,0.))+foil*h*smoothstep(.25,1.,b)*(.08+.34*dot(t.rgb,vec3(.33)))+env(r)*(.03+.3*fr);}
      else if(mode<2.5){float d=length(w.xz),g=smoothstep(6.4,.4,d);c=vec3(.055,.05,.055)*g+env(r)*.1*g+vec3(.5,.38,.16)*.17*smoothstep(1.9,.5,d);}
      else if(mode<3.5){vec4 t=texture2D(T,U);if(t.a<.5)discard;c=t.rgb*(.55+.4*max(dot(n,normalize(vec3(.4,.7,.7))),0.))+env(r)*.18;}
      else{c=col*(.25+.75*max(dot(n,normalize(vec3(.4,.8,.6))),0.))+env(r)*.12;}
      c*=dim;c=c/(1.+c*.45);gl_FragColor=vec4(pow(c,vec3(.82)),al);}`;

  // ---------- pictures ----------
  function boardPic() {
    const k = canvas(1024, 1024), x = k.getContext('2d'), nums = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
    x.translate(512, 512); x.fillStyle = '#0f1013'; x.beginPath(); x.arc(0, 0, 510, 0, TAU); x.fill();
    const ring = (a, b, c) => nums.forEach((_, i) => { const s = ((i - .5) * Math.PI) / 10 - Math.PI / 2; x.beginPath(); x.arc(0, 0, b, s, s + Math.PI / 10); x.arc(0, 0, a, s + Math.PI / 10, s, true); x.fillStyle = c[i % 2]; x.fill(); x.strokeStyle = '#8a8f97'; x.lineWidth = 2; x.stroke(); });
    ring(30, 390, ['#15161a', '#d9cba6']); ring(225, 248, ['#b3261e', '#157a45']); ring(368, 392, ['#b3261e', '#157a45']);
    for (const [r, c] of [[32, '#157a45'], [14, '#b3261e']]) { x.beginPath(); x.arc(0, 0, r, 0, TAU); x.fillStyle = c; x.fill(); }
    x.fillStyle = '#e8eaed'; x.font = `700 58px ${BC}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    nums.forEach((q, i) => { const a = (i * Math.PI) / 10 - Math.PI / 2; x.fillText(q, Math.cos(a) * 448, Math.sin(a) * 448); });
    return k;
  }
  function plaquePic(a, b, gold) {
    const k = canvas(1024, 256), x = k.getContext('2d');
    x.fillStyle = gold ? '#c79a35' : '#59606c'; x.fillRect(0, 0, 1024, 256); x.strokeStyle = gold ? '#5a3d08' : '#23272e'; x.lineWidth = 6; x.strokeRect(16, 16, 992, 224); x.fillStyle = gold ? '#2a1a02' : '#0e1013'; x.textAlign = 'center';
    const put = (t, y, s, w) => { do x.font = `${w} ${s}px ${BC}`; while (x.measureText(t).width > 930 && (s -= 4) > 30); x.fillText(t, 512, y); };
    put(a, 122, 104, 800); put(b, 204, 70, 700); return k;
  }
  // A card fills 260 × 392 of a 272 × 408 box (nothing of its edge is cut), stretched to a power of two for the mipmaps.
  const CW = 512, CH = 1024;
  const cardBox = () => { const k = canvas(CW, CH), x = k.getContext('2d'); x.scale(CW / 272, CH / 408); return [k, x]; };
  async function cardPic(u, ev) {
    const M = cardModel(u, ev), src = avatarSrc(M.avatar), hp = M.sp?.hero && P(M.sp.hero);
    const [avp, big] = await Promise.all([src ? loadPic(src[0], src[1]) : null, hp?.img ? loadPic(bigPhoto(hp.img), true) : null]);
    const hero = big || (hp?.img ? await loadPic(hp.img, true) : null), [k, x] = cardBox();
    drawCard(x, M, 6, 8, 1, { av: avp, hero });
    return k;
  }
  function backPic(shape) {
    const [k, x] = cardBox();
    x.beginPath(); SHAPES[shape].forEach(([a, b], i) => x[i ? 'lineTo' : 'moveTo'](6 + a * 260, 8 + b * 392)); x.closePath(); x.fillStyle = '#151a24'; x.fill(); x.lineWidth = 5; x.strokeStyle = '#fbbf24'; x.save(); x.clip(); x.stroke(); x.restore();
    x.strokeStyle = 'rgba(251,191,36,.7)'; x.lineWidth = 3; for (const r of [70, 46]) { x.beginPath(); x.arc(136, 204, r, 0, TAU); x.stroke(); } x.beginPath(); x.arc(136, 204, 18, 0, TAU); x.fillStyle = '#fbbf24'; x.fill();
    return k;
  }

  function open(uid) {
    const u = userById(uid), list = deckList(u), fin = finalDone(), champ = fin && u.rank === 1, dead = { is: false };
    const finalM = S.matches.find(m => m.round === 7), el = document.createElement('div'); el.className = 'case';
    el.innerHTML = `<canvas tabindex="0" role="img" aria-label="Gablota: ${esc(u.name)}. Strzałki obracają scenę."></canvas>
      <div class="case-hd"><b>${esc(u.name)}</b><span class="small muted">${u.hasSquad ? `${champ ? 'Mistrz ligi' : `${u.rank}. miejsce`}, ${fmtPts(u.total)} pkt` : ''}</span></div>
      <button class="story-x" data-act="close" aria-label="Zamknij gablotę">×</button>
      <div class="case-ft"><div><button data-s="-1" aria-label="Poprzednia">‹</button><span aria-live="polite"></span><button data-s="1" aria-label="Następna">›</button></div></div>`;
    const cv = el.querySelector('canvas'), cap = el.querySelector('.case-ft span');
    const gl = cv.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) { cap.textContent = 'Ta przeglądarka nie pokaże grafiki 3D. Karty są na profilu.'; return { uid, el, stop() {}, start() {} }; }

    // what stands where: one place in the ring for each kind of card; the season card of the others (or their player card) goes on the plinth
    const centre = fin && !champ ? Math.max(0, list.findIndex(e => e && e.k === 'season')) : -1;
    const slots = deckPiles(list).filter(p => p[0] !== centre).map(p => ({ p, at: p[0], k: 0 }));
    if (centre >= 0) slots.push({ p: [centre], at: centre, k: 0, mid: true });
    const ring = slots.filter(s => !s.mid).length, R = Math.max(1.5, ring * .235), CUP = centre < 0;
    const stops = [...(CUP ? [-1] : []), ...list.map((_, i) => i)];   // what the arrows go through; -1 = the trophy
    slots.forEach((s, i) => { s.a = (i * TAU) / Math.max(3, ring) + .25 + Math.PI / Math.max(3, ring); });

    // ---------- the program, the shapes ----------
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const un = {}; for (const q of ['M', 'V', 'eye', 'col', 'mode', 'foil', 'dim', 'T']) un[q] = gl.getUniformLocation(pr, q);
    const at = ['p', 'n', 'u'].map(q => gl.getAttribLocation(pr, q)); at.forEach(a => gl.enableVertexAttribArray(a));
    const mesh = (P3, N3, Q, I) => { const b = [P3, N3, Q].map(a => { const o = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, o); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); return o; }), e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW); return { b, e, n: I.length }; };
    const grid = (a, b, f) => { const p = [], n = [], q = [], I = []; for (let i = 0; i <= a; i++) for (let j = 0; j <= b; j++) { const [x, y] = f(i / a, j / b); p.push(...x); n.push(...y); q.push(j / b, i / a); } for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) { const k = i * (b + 1) + j; I.push(k, k + 1, k + b + 1, k + 1, k + b + 2, k + b + 1); } return mesh(p, n, q, I); };
    /** A profile [radius, height] smoothed (Catmull–Rom) and turned around the axis. */
    const lathe = pts => {
      const c = [];
      for (let i = 0; i < pts.length - 1; i++) { const p = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]]; for (let s = 0; s < 8; s++) { const t = s / 8; c.push([0, 1].map(k => .5 * (2 * p[1][k] + (p[2][k] - p[0][k]) * t + (2 * p[0][k] - 5 * p[1][k] + 4 * p[2][k] - p[3][k]) * t * t + (3 * p[1][k] - p[0][k] - 3 * p[2][k] + p[3][k]) * t * t * t))); } }
      c.push(pts[pts.length - 1]); const n = c.length - 1;
      return grid(n, 72, (a, b) => { const i = Math.round(a * n), q = c[i], d = c[Math.min(n, i + 1)], e = c[Math.max(0, i - 1)], dx = d[0] - e[0], dy = d[1] - e[1], l = Math.hypot(dx, dy) || 1, t = b * TAU; return [[q[0] * Math.sin(t), q[1], q[0] * Math.cos(t)], [(dy / l) * Math.sin(t), -dx / l, (dy / l) * Math.cos(t)]]; });
    };
    const cyl = (r1, r2, h) => grid(1, 48, (a, b) => { const t = b * TAU, r = r1 + (r2 - r1) * a; return [[r * Math.sin(t), a * h, r * Math.cos(t)], [Math.sin(t), (r1 - r2) / h, Math.cos(t)]]; });
    const disc = r => grid(1, 64, (a, b) => { const t = b * TAU; return [[a * r * Math.sin(t), 0, a * r * Math.cos(t)], [0, 1, 0]]; });
    const quad = (w, h) => mesh([-w, -h, 0, w, -h, 0, w, h, 0, -w, h, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 1, 1, 1, 1, 0, 0, 0], [0, 1, 2, 0, 2, 3]);
    const G = {
      cup: CUP && lathe([[0, .62], [.4, .62], [.42, .66], [.36, .72], [.16, .8], [.085, .95], [.1, 1.06], [.15, 1.1], [.1, 1.15], [.12, 1.22], [.3, 1.34], [.45, 1.56], [.51, 1.85], [.55, 2.14], [.6, 2.24], [.6, 2.27], [.54, 2.24], [.47, 1.85], [.38, 1.56], [0, 1.4]]),
      ear: CUP && grid(44, 14, (a, b) => { const t = -2.05 + a * 3.9, s = b * TAU, r = .035, n = [Math.cos(t) * Math.cos(s), Math.sin(t) * Math.cos(s), Math.sin(s)]; return [[.55 + Math.cos(t) * .3 + n[0] * r, 1.8 + Math.sin(t) * .34 + n[1] * r, n[2] * r], n]; }),
      base: cyl(.62, .56, .5), lid: disc(.56), floor: disc(8), plaque: quad(.36, .09), board: quad(1.75, 1.75), card: quad(.36, .54), shaft: cyl(.012, .012, .55), barrel: cyl(.03, .024, .3), fly: quad(.09, .12),
    };
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const tex = (pic, old) => {
      const t = old || gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t;
    };
    const X = {};
    const shapeOf = i => (list[i] ? 'plate' : 'shield');
    /** The picture of the card a slot shows now; an answer that comes after another card was chosen is dropped. */
    async function dress(s) { const i = s.at; try { const pic = await cardPic(u, list[i]); if (!dead.is && s.at === i) { s.tx = tex(pic, s.tx); s.shown = i; } } catch (e) { console.error(e); } }
    document.fonts.ready.then(() => Promise.all([`800 60px ${BC}`, `700 30px ${BC}`].map(f => document.fonts.load(f).catch(() => {})))).then(async () => {
      if (dead.is) return;
      X.board = tex(boardPic()); X.plate = tex(backPic('plate')); X.shield = tex(backPic('shield'));
      X.plaque = tex(champ ? plaquePic('MISTRZ LIGI 2026/27', `${u.name} · ${fmtPts(u.total)} pkt`, true) : fin ? plaquePic(`${u.rank}. MIEJSCE`, `${u.name} · ${fmtPts(u.total)} pkt`, true) : plaquePic('DO ZDOBYCIA', finalM?.start ? `finał ${dayNice(finalM.start.slice(0, 10))}` : 'po finale', false));
      for (const s of slots) { if (dead.is) return; await dress(s); }
    });
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.clearColor(.027, .031, .043, 1);

    // ---------- choosing ----------
    const far = R + 6.4, near = R + 2.1;
    let yaw = .25, pit = .13, dist = R + 4.8, vy = 0, sel = -2, idle = 9, last = 0, raf = 0, spots = [];
    const slotOf = i => slots.find(s => s.p.includes(i));
    function choose(i) {   // -2 nothing, -1 the trophy, else a card of the list
      sel = i; idle = 0;
      if (i >= 0) { const s = slotOf(i); if (s.at !== i) { s.at = i; dress(s); } cap.innerHTML = cardCaption(u, list[i], s.p.length > 1 ? ` · ${s.p.indexOf(i) + 1} z ${s.p.length}` : '') + (list[i] ? `<span class="fk-why">${cardWhy(list[i])}</span>` : ''); }
      else if (CUP) cap.innerHTML = champ ? '<b>Puchar ligi</b><span class="muted">Sezon 2026/27</span>' : '<b>Puchar ligi</b><span class="muted">Czeka na mistrza do finału</span>';
      else cap.innerHTML = '<b>Kolekcja sezonu</b><span class="muted">Dotknij karty, żeby ją obejrzeć</span>';
    }
    choose(-2);
    const step = d => { const k = stops.indexOf(sel < 0 ? -1 : sel); choose(stops[(k + d + stops.length + (k < 0 && d < 0 ? 1 : 0)) % stops.length]); };
    el.querySelectorAll('.case-ft button').forEach(b => { b.onclick = () => step(Number(b.dataset.s)); });
    const clampPit = v => Math.min(.75, Math.max(-.02, v)), clampDist = v => Math.min(far, Math.max(near, v));
    const pt = new Map(); let moved = 0, pinch = 0;
    cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); if (!pt.size) moved = 0; pt.set(e.pointerId, [e.clientX, e.clientY]); vy = 0; };
    cv.onpointermove = e => {
      const q = pt.get(e.pointerId); if (!q) return;
      const dx = e.clientX - q[0], dy = e.clientY - q[1]; pt.set(e.pointerId, [e.clientX, e.clientY]); idle = 0;
      if (pt.size > 1) { const [a, b] = [...pt.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) dist = clampDist((dist * pinch) / d); pinch = d; moved = 99; return; }
      moved += Math.abs(dx) + Math.abs(dy); yaw -= dx * .009; vy = -dx * .009; pit = clampPit(pit + dy * .006);
    };
    const up = e => {
      if (!pt.delete(e.pointerId)) return; pinch = 0;
      if (moved >= 7 || pt.size || e.type !== 'pointerup') return;
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const hit = spots.filter(s => Math.abs(x - s.x) < s.h * .68 && Math.abs(y - s.y) < s.h).sort((a, b) => a.z - b.z)[0];
      choose(!hit || hit.s.at === sel ? -2 : hit.s.at);
    };
    cv.onpointerup = up; cv.onpointercancel = up;
    cv.addEventListener('wheel', e => { e.preventDefault(); dist = clampDist(dist + e.deltaY * .004); }, { passive: false });
    cv.onkeydown = e => { const k = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08] }[e.key]; if (k) { e.preventDefault(); yaw += k[0]; pit = clampPit(pit + k[1]); idle = 0; } };
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); if (dead.is) return; stop(); cap.textContent = 'Telefon przerwał grafikę 3D. Zamknij gablotę i otwórz ją jeszcze raz.'; });

    // ---------- drawing ----------
    const put = (m, X4, o) => {
      [3, 3, 2].forEach((n, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, m.b[i]); gl.vertexAttribPointer(at[i], n, gl.FLOAT, false, 0, 0); }); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.e);
      gl.uniformMatrix4fv(un.M, false, X4 instanceof Float32Array ? X4 : new Float32Array(X4)); gl.uniform1f(un.mode, o.m); gl.uniform1f(un.foil, o.f || 0); gl.uniform1f(un.dim, o.d ?? 1); gl.uniform3fv(un.col, o.c || [1, 1, 1]);
      if (o.t) gl.bindTexture(gl.TEXTURE_2D, o.t); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
    };
    function frame(t) {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(.05, (t - last) / 1000 || .016), still = calm(); last = t; idle += dt;
      if (!pt.size) { yaw += vy; vy *= .94; if (!still && sel < 0 && idle > 1.5) yaw += dt * .16; }
      const W = cv.clientWidth, H = cv.clientHeight, q = Math.min(2, devicePixelRatio || 1); if (!W || !H) return;
      if (cv.width !== Math.round(W * q) || cv.height !== Math.round(H * q)) { cv.width = Math.round(W * q); cv.height = Math.round(H * q); }
      gl.viewport(0, 0, cv.width, cv.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const ty = 1.18, cy = Math.cos(pit), eye = [Math.sin(yaw) * cy * dist, ty + Math.sin(pit) * dist + .15, Math.cos(yaw) * cy * dist];
      const V = mul(persp(2.35, W / H, .1, 40), mul(move(0, .1, -dist), mul(rotX(pit), mul(rotY(-yaw), move(0, -ty - .15, 0)))));
      gl.uniformMatrix4fv(un.V, false, V); gl.uniform3fv(un.eye, eye);
      const D = sel < 0 ? 1 : .42, back = -(R + 1.15), bs = -back / 2.65;
      put(G.floor, move(0, 0, 0), { m: 2 });
      if (X.board) put(G.board, mul(mul(rotY(yaw), move(0, 1.75, back)), scale(bs, bs, 1)), { m: 3, t: X.board, d: .42 * (sel < 0 ? 1 : .6) });
      [[-.55, 2.35], [-.42, 2.22], [-.66, 2.2]].forEach(([x, y], i) => {
        const B = mul(mul(rotY(yaw), move(x * bs, 1.75 + (y - 1.75) * bs, back)), rotX(Math.PI / 2 - .12 + i * .05));
        put(G.shaft, B, { m: 0, c: [.7, .7, .75], d: D }); put(G.barrel, mul(B, move(0, .12, 0)), { m: 0, c: [1, .82, .4], d: D });
        for (const a of [0, Math.PI / 2]) put(G.fly, mul(mul(B, move(0, .58, 0)), rotY(a)), { m: 4, c: [.8, .1, .12], d: D });
      });
      put(G.base, move(0, 0, 0), { m: 4, c: [.055, .05, .05], d: D }); put(G.lid, move(0, .5, 0), { m: 4, c: [.07, .06, .055], d: D });
      if (X.plaque) put(G.plaque, mul(move(0, .27, .605), rotX(-.12)), { m: 3, t: X.plaque, d: D * 1.1 });
      if (CUP) { const c = champ ? [1.25, .98, .45] : [.3, .33, .4], M0 = move(0, 0, 0); put(G.base, mul(move(0, .5, 0), scale(.72, .25, .72)), { m: 0, c: champ ? [.7, .52, .2] : [.2, .22, .26], d: D }); put(G.cup, M0, { m: 0, c, d: D }); put(G.ear, M0, { m: 0, c, d: D }); put(G.ear, rotY(Math.PI), { m: 0, c, d: D }); }
      spots = [];
      for (const [i, s] of slots.entries()) {
        const on = s.at === sel; s.k += ((on ? 1 : 0) - s.k) * (still ? 1 : Math.min(1, dt * 6)); const e = s.k * s.k * (3 - 2 * s.k);
        const a = s.mid ? yaw : s.a, bob = still ? 0 : Math.sin(t / 900 + i) * .03, p0 = s.mid ? [0, 1.2 + bob, 0] : [Math.sin(a) * R, 1.02 + bob, Math.cos(a) * R];
        const fd = dist - Math.max(2.65, (2.35 * .42 * H) / W), p1 = [Math.sin(yaw) * cy * fd, ty + .1 + Math.sin(pit) * fd, Math.cos(yaw) * cy * fd], p = p0.map((v, k) => v + (p1[k] - v) * e);
        const da = ((((yaw - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI, sway = still ? 0 : Math.sin(t / 1100) * .3 * (s.mid ? Math.max(e, .6) : e);
        const X4 = mul(move(...p), mul(rotY(a + da * e + sway), rotX(-pit * e))), front = X4[8] * (eye[0] - p[0]) + X4[9] * (eye[1] - p[1]) + X4[10] * (eye[2] - p[2]) > 0;
        const face = front ? s.tx : X[shapeOf(s.at)];
        if (face) put(G.card, X4, { m: 1, t: face, f: list[s.at] ? [.12, .45, .85, 1][cardRarity(list[s.at])] : .08, d: sel < 0 || on ? 1 : .4 });
        const w = V[3] * p[0] + V[7] * p[1] + V[11] * p[2] + V[15];
        if (w > .1) spots.push({ s, z: w, x: (((V[0] * p[0] + V[4] * p[1] + V[8] * p[2] + V[12]) / w + 1) / 2) * W, y: ((1 - (V[1] * p[0] + V[5] * p[1] + V[9] * p[2] + V[13]) / w) / 2) * H, h: ((.54 * 2.35) / w) * (H / 2) });
      }
    }
    const start = () => { if (!raf && !dead.is) { last = 0; raf = requestAnimationFrame(frame); } };
    function stop() { cancelAnimationFrame(raf); raf = 0; dead.is = true; }
    return { uid, el, start, stop() { stop(); gl.getExtension('WEBGL_lose_context')?.loseContext(); } };
  }

  return {
    /** Puts the cabinet of a manager into the slot; the one already open just moves there. */
    mount(slot, uid) {
      if (cur && cur.uid !== uid) this.stop();
      try { cur ||= open(uid); } catch (e) { console.error(e); slot.textContent = 'Gablota się nie otworzyła.'; return; }
      if (cur.el.parentNode !== slot) slot.replaceChildren(cur.el);
      cur.start();
    },
    stop() { if (!cur) return; const c = cur; cur = null; c.stop(); c.el.remove(); },
  };
})();
