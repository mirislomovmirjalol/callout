/* The overlay backdrop: a dusty street in an FPS, drawn in SVG. Not part of the product UI. */
(function () {
  const lerp = (a, b, t) => a + (b - a) * t;
  // left wall plane: x from 0 to 620 recedes toward the vanishing point
  const Lt = (x) => 40 + x * (330 / 620), Lb = (x) => 890 - x * (372 / 620);
  const Rt = (x) => 30 + (1600 - x) * (340 / 600), Rb = (x) => 900 - (1600 - x) * (380 / 600);
  const L = (x, t) => [x, lerp(Lt(x), Lb(x), t)];
  const R = (x, t) => [x, lerp(Rt(x), Rb(x), t)];
  const pts = (a) => a.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
  const rr = (s) => { let a = s; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; };

  let svg = `<svg class="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f9cc4"/><stop offset=".7" stop-color="#cfd9d2"/><stop offset="1" stop-color="#ecd9b2"/></linearGradient>
    <linearGradient id="wl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a77f4f"/><stop offset="1" stop-color="#d1b080"/></linearGradient>
    <linearGradient id="wr" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#77573a"/><stop offset="1" stop-color="#b3935f"/></linearGradient>
    <linearGradient id="gr" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#9c7f55"/><stop offset=".6" stop-color="#c3a577"/><stop offset="1" stop-color="#dcc597"/></linearGradient>
    <linearGradient id="beam" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6d8" stop-opacity=".22"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></linearGradient>
    <radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#120c06" stop-opacity=".62"/></radialGradient>
    <radialGradient id="dark" cx=".5" cy=".6" r=".7"><stop offset="0" stop-color="#4a3c2c"/><stop offset="1" stop-color="#14100b"/></radialGradient>
    <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4b4f55"/><stop offset=".5" stop-color="#2b2e33"/><stop offset="1" stop-color="#1b1d20"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .25  0 0 0 0 .18  0 0 0 0 .1  0 0 0 .5 0"/></filter>
    <filter id="rough" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="3" seed="9"/><feDisplacementMap in="SourceGraphic" scale="5"/></filter>
    <filter id="haze"><feGaussianBlur stdDeviation="1.6"/></filter>
    <filter id="soft"><feGaussianBlur stdDeviation="6"/></filter>
    <clipPath id="cl"><polygon points="${pts([[0, Lt(0)], [620, Lt(620)], [620, Lb(620)], [0, Lb(0)]])}"/></clipPath>
    <clipPath id="cr"><polygon points="${pts([[1600, Rt(1600)], [1000, Rt(1000)], [1000, Rb(1000)], [1600, Rb(1600)]])}"/></clipPath>
  </defs>
  <rect width="1600" height="900" fill="url(#sky)"/>
  <g filter="url(#haze)" opacity=".9">
    <path d="M0 470 L0 420 L90 418 L90 395 L170 395 L170 430 L260 430 L260 405 L340 405 L340 440 L420 440 L420 470z" fill="#c9b08a"/>
    <path d="M1180 470 L1180 430 L1260 430 L1260 400 L1350 400 L1350 425 L1440 425 L1440 390 L1530 390 L1530 440 L1600 440 L1600 470z" fill="#c2a67d"/>
    <path d="M520 470 L520 410 L610 410 L610 385 L690 385 L690 470z M910 470 L910 395 L980 395 L980 365 L1070 365 L1070 470z" fill="#d3bd96"/>
    <rect x="1010" y="270" width="16" height="130" fill="#d7c29d"/><ellipse cx="1018" cy="270" rx="13" ry="16" fill="#d7c29d"/><rect x="1016" y="244" width="4" height="14" fill="#d7c29d"/>
  </g>`;

  // ground
  svg += `<polygon points="0,900 0,${Lb(0)} 620,${Lb(620)} 1000,${Rb(1000)} 1600,${Rb(1600)} 1600,900" fill="url(#gr)"/>`;
  // paving lines converging to the vanishing point
  const vp = [800, 478];
  for (let i = -9; i <= 9; i++) { const x = 800 + i * 210; svg += `<line x1="${vp[0] + i * 12}" y1="${vp[1] + 44}" x2="${x}" y2="900" stroke="#7d6340" stroke-opacity=".28" stroke-width="${1 + Math.abs(i) * 0.05}"/>`; }
  for (let k = 1; k < 9; k++) { const y = 522 + Math.pow(k / 9, 2.1) * 380; svg += `<line x1="0" y1="${y}" x2="1600" y2="${y}" stroke="#7d6340" stroke-opacity=".16" stroke-width="${1 + k * 0.2}"/>`; }
  svg += `<g filter="url(#rough)" opacity=".5"><ellipse cx="760" cy="790" rx="300" ry="40" fill="#a88a5c" opacity=".6"/><ellipse cx="1060" cy="640" rx="150" ry="22" fill="#d9c18f"/><ellipse cx="420" cy="620" rx="130" ry="18" fill="#8c7048"/></g>`;

  // far end wall with the dark doorway
  svg += `<rect x="610" y="404" width="388" height="124" fill="#bf9f6b"/><rect x="610" y="404" width="388" height="124" filter="url(#grain)" opacity=".5"/>
    <path d="M770 528 V462 Q770 428 806 428 Q842 428 842 462 V528z" fill="url(#dark)"/><rect x="788" y="470" width="36" height="58" fill="#2b2118" opacity=".9"/>
    <rect x="662" y="436" width="46" height="62" fill="#5b4430"/><rect x="668" y="442" width="34" height="50" fill="#2a1f15"/><line x1="685" y1="442" x2="685" y2="492" stroke="#5b4430" stroke-width="3"/>
    <rect x="900" y="448" width="64" height="80" fill="#8f7149" opacity=".6"/>
    <rect x="600" y="398" width="410" height="10" fill="#a68757"/>`;

  // left wall
  svg += `<g clip-path="url(#cl)"><polygon points="${pts([[0, Lt(0)], [620, Lt(620)], [620, Lb(620)], [0, Lb(0)]])}" fill="url(#wl)"/>`;
  // plaster patches and brick showing through
  const r = rr(11);
  for (let i = 0; i < 22; i++) { const x = r() * 600, t = r() * 0.9; const a = L(x, t), w = 30 + r() * 80, h = (Lb(x) - Lt(x)) * (0.03 + r() * 0.07); svg += `<rect x="${a[0]}" y="${a[1]}" width="${w * (1 - x / 760)}" height="${h}" fill="${r() > 0.5 ? '#8f6c43' : '#dcc08f'}" opacity="${0.18 + r() * 0.18}" filter="url(#rough)"/>`; }
  // courses
  for (let t = 0.08; t < 1; t += 0.085) svg += `<polyline points="${pts([L(0, t), L(620, t)])}" stroke="#6f5233" stroke-opacity=".12" fill="none"/>`;
  // arched doorway
  const dx0 = 150, dx1 = 330;
  const dp = [L(dx0, 1), L(dx0, 0.46)]; const ac = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI * (1 - i / 10); const x = (dx0 + dx1) / 2 + Math.cos(a) * (dx1 - dx0) / 2; const [, y0] = L(x, 0.46); const hy = Math.sin(a) * 46 * (1 - x / 900); ac.push([x, y0 - hy]); }
  const door = [L(dx0, 1), ...ac, L(dx1, 1)];
  svg += `<polygon points="${pts(door)}" fill="url(#dark)"/>`;
  svg += `<polygon points="${pts([L(dx0 - 10, 1), ...ac.map((p) => [p[0] + (p[0] < 240 ? -10 : 10), p[1] - 8]), L(dx1 + 10, 1)])}" fill="none" stroke="#8c6a40" stroke-width="9" stroke-opacity=".7"/>`;
  svg += `<polygon points="${pts([L(dx0 + 20, 1), L(dx0 + 20, 0.62), L(dx0 + 80, 0.6), L(dx0 + 80, 1)])}" fill="#3a2b1d" opacity=".9"/>`;
  svg += `<polygon points="${pts([L(dx0 + 96, 1), L(dx0 + 96, 0.75), L(dx0 + 150, 0.72), L(dx0 + 150, 1)])}" fill="#53402a"/>`;
  // window with shutters
  const wx0 = 405, wx1 = 470;
  svg += `<polygon points="${pts([L(wx0, 0.3), L(wx1, 0.3), L(wx1, 0.46), L(wx0, 0.46)])}" fill="#251c13"/>
    <polygon points="${pts([L(wx0 - 28, 0.28), L(wx0, 0.28), L(wx0, 0.48), L(wx0 - 28, 0.48)])}" fill="#5d7a6e"/>
    <polygon points="${pts([L(wx1, 0.28), L(wx1 + 24, 0.28), L(wx1 + 24, 0.48), L(wx1, 0.48)])}" fill="#4f6a5f"/>`;
  // wall shade near ground, sun patch
  svg += `<polygon points="${pts([L(0, 0.9), L(620, 0.9), L(620, 1), L(0, 1)])}" fill="#3a2a18" opacity=".22"/></g>`;

  // right wall
  svg += `<g clip-path="url(#cr)"><polygon points="${pts([[1600, Rt(1600)], [1000, Rt(1000)], [1000, Rb(1000)], [1600, Rb(1600)]])}" fill="url(#wr)"/>`;
  const r2 = rr(23);
  for (let i = 0; i < 20; i++) { const x = 1000 + r2() * 600, t = r2() * 0.9; const a = R(x, t); svg += `<rect x="${a[0]}" y="${a[1]}" width="${30 + r2() * 90}" height="${(Rb(x) - Rt(x)) * (0.03 + r2() * 0.06)}" fill="${r2() > 0.5 ? '#4e3724' : '#a98a5c'}" opacity="${0.2 + r2() * 0.2}" filter="url(#rough)"/>`; }
  for (let t = 0.08; t < 1; t += 0.085) svg += `<polyline points="${pts([R(1000, t), R(1600, t)])}" stroke="#2b1c10" stroke-opacity=".14" fill="none"/>`;
  // stencilled B and a wooden gate
  svg += `<polygon points="${pts([R(1080, 0.78), R(1180, 0.78), R(1180, 1), R(1080, 1)])}" fill="#4a3522"/><polyline points="${pts([R(1130, 0.78), R(1130, 1)])}" stroke="#2c1f13" stroke-width="3" fill="none"/>`;
  svg += `<text x="1120" y="${R(1120, 0.35)[1] + 30}" font-family="Onest" font-weight="700" font-size="${44}" fill="#e6d3a2" opacity=".78" transform="skewY(-6)">B</text>`;
  // crates
  const crate = (x, w, t0, t1) => { const a = R(x, t0), b = R(x + w, t0), c = R(x + w, t1), d = R(x, t1); return `<polygon points="${pts([a, b, c, d])}" fill="#9c7440"/><polygon points="${pts([a, b, c, d])}" fill="none" stroke="#3d2916" stroke-width="3"/>` + [0.33, 0.66].map((k) => `<polyline points="${pts([R(x, lerp(t0, t1, k)), R(x + w, lerp(t0, t1, k))])}" stroke="#4d3520" stroke-width="2.5" fill="none"/>`).join('') + `<polyline points="${pts([a, c])}" stroke="#5b4026" stroke-width="3" fill="none"/>`; };
  svg += crate(1240, 140, 0.62, 1) + crate(1390, 120, 0.7, 1) + crate(1290, 100, 0.44, 0.62) + crate(1150, 80, 0.82, 1);
  svg += `<ellipse cx="1520" cy="${R(1520, 0.9)[1]}" rx="46" ry="14" fill="#2a2a2c"/><rect x="1474" y="${R(1520, 0.9)[1] - 120}" width="92" height="120" rx="14" fill="#414548"/><ellipse cx="1520" cy="${R(1520, 0.9)[1] - 120}" rx="46" ry="14" fill="#5b6065"/><line x1="1474" x2="1566" y1="${R(1520, 0.9)[1] - 80}" y2="${R(1520, 0.9)[1] - 80}" stroke="#2a2d30" stroke-width="4"/><line x1="1474" x2="1566" y1="${R(1520, 0.9)[1] - 40}" y2="${R(1520, 0.9)[1] - 40}" stroke="#2a2d30" stroke-width="4"/>`;
  svg += `<polygon points="${pts([R(1000, 0.9), R(1600, 0.9), R(1600, 1), R(1000, 1)])}" fill="#1b120a" opacity=".3"/></g>`;

  // shadow cast by the left wall on the street, wires, sunbeam
  svg += `<polygon points="0,${Lb(0)} 620,${Lb(620)} 700,${Lb(620) + 28} 360,900 0,900" fill="#2c1e10" opacity=".22"/>`;
  svg += `<path d="M0 90 Q400 190 800 175 T1600 80" stroke="#1d1710" stroke-width="2" fill="none" opacity=".7"/><path d="M0 140 Q380 210 760 214 T1600 150" stroke="#1d1710" stroke-width="1.5" fill="none" opacity=".6"/>`;
  svg += `<polygon points="0,0 520,0 1180,900 560,900" fill="url(#beam)" opacity=".5" filter="url(#soft)"/>`;
  const r3 = rr(5); for (let i = 0; i < 26; i++) svg += `<circle cx="${300 + r3() * 900}" cy="${200 + r3() * 500}" r="${0.8 + r3() * 1.8}" fill="#fff4d6" opacity="${0.15 + r3() * 0.35}"/>`;
  svg += `<rect width="1600" height="900" filter="url(#grain)" opacity=".35"/><rect width="1600" height="900" fill="url(#vig)"/>`;

  // viewmodel: a rifle held low on the right, muzzle toward the street
  svg += `<g transform="translate(960 590) rotate(13) scale(1.5)">
    <ellipse cx="260" cy="150" rx="330" ry="26" fill="#000" opacity=".3" filter="url(#soft)"/>
    <rect x="0" y="-12" width="52" height="20" rx="3" fill="#17181a"/>
    <rect x="48" y="-7" width="170" height="11" fill="#2d3035"/>
    <polygon points="118,-26 130,-26 128,-6 120,-6" fill="#1a1b1d"/>
    <rect x="214" y="-28" width="150" height="9" rx="4" fill="#2a2d31"/>
    <path d="M214 -18 H366 V28 H214 Q206 28 206 20 V -10 Q206 -18 214 -18z" fill="#865a34"/>
    <path d="M214 -18 H366 V-6 H214z" fill="#a8774a" opacity=".7"/>
    <polygon points="364,-24 520,-24 528,-8 528,32 364,32" fill="#3a3d42"/>
    <polygon points="364,-24 520,-24 524,-14 364,-14" fill="#5b5f66" opacity=".8"/>
    <rect x="404" y="-6" width="52" height="12" rx="2" fill="#15161a"/>
    <polygon points="470,-34 500,-34 504,-24 466,-24" fill="#1d1f22"/>
    <polygon points="528,-10 700,10 700,46 528,34" fill="#7b5230"/>
    <polygon points="528,-10 700,10 700,18 528,0" fill="#9b6d42" opacity=".7"/>
    <path d="M392 30 L458 30 L492 130 Q494 140 482 142 L448 142 Q436 142 432 130 Z" fill="#17181a"/>
    <path d="M520 32 L560 32 L578 112 L540 118 Z" fill="#1f1d1c"/>
    <path d="M262 4 Q240 20 252 64 L310 68 Q344 52 340 18 Z" fill="#c68d6b"/>
    <path d="M262 4 Q300 -4 340 14 L346 40 Q300 30 262 40Z" fill="#242a2f"/>
    <path d="M236 30 Q250 80 236 120 L300 128 L330 70Z" fill="#2c3338"/>
  </g>`;
  svg += `</svg>`;
  window.CALLOUT_SCENE = svg;
})();
