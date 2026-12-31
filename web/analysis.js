// Listening code: pitch, tuning, chords, key. No page code in here.
(root => {
const SH = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FL = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const mod = n => ((n % 12) + 12) % 12;
const hz = m => 440 * 2 ** ((m - 69) / 12);
const toMidi = f => 69 + 12 * Math.log2(f / 440);

// low string to high string, MIDI notes. shift = how far chord shapes sound from standard names
const TUNINGS = [
  ['Standard', [40,45,50,55,59,64], 0], ['Drop D', [38,45,50,55,59,64], 0],
  ['DADGAD', [38,45,50,55,57,62], 0], ['Double drop D', [38,45,50,55,59,62], 0],
  ['Open D', [38,45,50,54,57,62], 0], ['Open D minor', [38,45,50,53,57,62], 0],
  ['Open G', [38,43,50,55,59,62], 0], ['Open E', [40,47,52,56,59,64], 0],
  ['Open A', [40,45,52,57,61,64], 0], ['Open C', [36,43,48,55,60,64], 0],
  ['CGDGCD', [36,43,50,55,60,62], 0], ['FACGCE', [41,45,48,55,60,64], 0],
  ['Half step down', [39,44,49,54,58,63], -1], ['Whole step down', [38,43,48,53,57,62], -2],
  ['C# standard', [37,42,47,52,56,61], -3], ['C standard', [36,41,46,51,55,60], -4],
  ['Drop C#', [37,44,49,54,58,63], -1], ['Drop C', [36,43,48,53,57,62], -2], ['Drop B', [35,42,47,52,56,61], -3],
].map(([name, notes, shift]) => ({ name, notes, shift }));

function matchTuning(midis) {
  const s = [...new Set(midis)].sort((a, b) => a - b);
  if (s.length !== 6) return null;
  const same = (t, k) => t.notes.every((n, i) => n + k === s[i]);
  const exact = TUNINGS.find(t => same(t, 0));
  if (exact) return { tuning: exact, capo: 0 };
  for (let k = 1; k <= 7; k++) { const t = TUNINGS.find(t => t.shift === 0 && same(t, k)); if (t) return { tuning: t, capo: k }; }
  return { tuning: { name: 'Custom', notes: s, shift: 0 }, capo: 0 };
}

// YIN pitch, on a buffer at any rate. Returns Hz or 0.
function pitch(buf, sr) {
  const D = Math.max(1, Math.round(sr / 12000)), n = Math.floor(buf.length / D), r = sr / D, x = new Float32Array(n);
  let e = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < D; j++) s += buf[i * D + j]; x[i] = s / D; e += x[i] * x[i]; }
  if (Math.sqrt(e / n) < 0.0006) return 0;
  const maxT = Math.min(Math.floor(r / 58), n >> 1), W = n - maxT, d = new Float32Array(maxT + 1);
  let run = 0, best = 0;
  d[0] = 1;
  for (let t = 1; t <= maxT; t++) {
    let s = 0; for (let i = 0; i < W; i++) { const q = x[i] - x[i + t]; s += q * q; }
    run += s; d[t] = run ? s * t / run : 1;
  }
  for (let t = Math.floor(r / 1200); t < maxT; t++) if (d[t] < 0.12) { while (t + 1 < maxT && d[t + 1] < d[t]) t++; best = t; break; }
  if (!best) return 0;
  const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
  return r / (best + (den ? (a - c) / (2 * den) : 0));
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
      for (let k = i; k < i + h; k++) { const q = k + h, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[k] - tr; im[q] = im[k] - ti; re[k] += tr; im[k] += ti;
        const c = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = c; } }
  }
}

const QUAL = [['', [0,4,7], 0], ['m', [0,3,7], 0], ['7', [0,4,7,10], .05], ['maj7', [0,4,7,11], .055], ['m7', [0,3,7,10], .05],
  ['sus2', [0,2,7], .05], ['sus4', [0,5,7], .05], ['5', [0,7], .03], ['dim', [0,3,6], .06]];
const STATES = [];
for (let r = 0; r < 12; r++) for (const [q, iv, pen] of QUAL) { const v = new Float32Array(12); iv.forEach(i => v[mod(r + i)] = 1 / Math.sqrt(iv.length)); STATES.push({ r, q, iv, pen, v }); }

const MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88], MIN = [6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function corr(a, b) { const m = v => v.reduce((x, y) => x + y) / 12, ma = m(a), mb = m(b); let n = 0, p = 0, q = 0; for (let i = 0; i < 12; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; p += x * x; q += y * y; } return n / Math.sqrt(p * q || 1); }
function findKey(ch) {
  let best = { s: -2 };
  for (let r = 0; r < 12; r++) { const rot = [...ch.slice(r), ...ch.slice(0, r)];
    for (const [minor, p] of [[false, MAJ], [true, MIN]]) { const s = corr(rot, p); if (s > best.s) best = { s, root: r, minor }; } }
  return best;
}
const flats = k => k && (k.minor ? [0,2,3,5,7,10] : [1,3,5,8,10]).includes(k.root);
const noteName = (pc, k) => (flats(k) ? FL : SH)[mod(pc)];
const keyName = k => k ? noteName(k.root, k) + (k.minor ? ' minor' : ' major') : '';
const chordName = (c, k, t = 0) => noteName(c.root + t, k) + c.q + (c.bass != null && c.bass !== c.root ? '/' + noteName(c.bass + t, k) : '');

async function chords(data, sr, rest = () => 0) {
  // quarter rate, then 4096-point frames
  const D = 4, T = 48, h = new Float32Array(T + 1); let hs = 0;
  for (let i = 0; i <= T; i++) { const x = i - T / 2, c = .2; h[i] = (x ? Math.sin(Math.PI * c * x) / (Math.PI * x) : c) * (.5 - .5 * Math.cos(2 * Math.PI * (i + .5) / (T + 1))); hs += h[i]; }
  const N = 4096, H = 1024, n = Math.floor(data.length / D), r = sr / D, x = new Float32Array(n + N);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j <= T; j++) s += h[j] * (data[i * D + j - T / 2] || 0); x[i + N / 2] = s / hs; if (!(i % 60000)) await rest(); }
  const F = Math.floor(n / H), win = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));
  const peaks = [], rms = new Float32Array(F); let sn = 0, cs = 0;
  for (let f = 0; f < F; f++) {
    const re = new Float32Array(N), im = new Float32Array(N); let e = 0;
    for (let i = 0; i < N; i++) { const v = x[f * H + i]; re[i] = v * win[i]; e += re[i] * re[i]; }
    rms[f] = Math.sqrt(e / N); fft(re, im);
    const hi = Math.min(N / 2 - 2, Math.floor(2200 * N / r)), m = new Float32Array(hi + 2); let mx = 0;
    for (let i = 0; i < hi + 2; i++) { m[i] = Math.hypot(re[i], im[i]); if (m[i] > mx) mx = m[i]; }
    const P = [];
    for (let i = Math.ceil(62 * N / r); i <= hi; i++) if (m[i] > m[i - 1] && m[i] >= m[i + 1] && m[i] > mx * .015) {
      const a = m[i - 1], b = m[i], c = m[i + 1], d = .5 * (a - c) / (a - 2 * b + c || 1), md = toMidi((i + d) * r / N);
      P.push([md, b]); if (md > 48) { const w = b, a2 = 2 * Math.PI * md; sn += w * Math.sin(a2); cs += w * Math.cos(a2); }
    }
    peaks.push(P); if (!(f % 40)) await rest();
  }
  const tune = Math.atan2(sn, cs) / (2 * Math.PI);           // semitones away from A440
  const top = [...rms].sort((a, b) => b - a)[Math.floor(F * .05)] || 0;
  const LO = 36, K = 49, B = 74, dict = [];
  for (let k = 0; k < K; k++) { const row = []; for (let q = 1; q <= 9; q++) { const b = k + Math.round(12 * Math.log2(q)); if (b < B) row.push([b, .72 ** (q - 1)]); } dict.push(row); }
  const raw = [], bass = new Int8Array(F).fill(-1);
  for (let f = 0; f < F; f++) {
    const y = new Float32Array(B), a = new Float32Array(K).fill(1), ch = new Float32Array(12); raw.push(ch);
    if (rms[f] < top * .03 || rms[f] < 1e-5) continue;
    for (const [md, v] of peaks[f]) { const b = Math.round(md - tune) - LO; if (b >= 0 && b < B) y[b] += v ** .7; }
    for (let it = 0; it < 40; it++) {
      const z = new Float32Array(B); for (let k = 0; k < K; k++) for (const [b, w] of dict[k]) z[b] += w * a[k];
      for (let k = 0; k < K; k++) { let p = 0, q = 1e-6; for (const [b, w] of dict[k]) { p += w * y[b]; q += w * z[b]; } a[k] *= p / q; }
    }
    let mx = 0; const ym = Math.max(...y); for (let k = 0; k < K; k++) mx = Math.max(mx, a[k]);
    for (let k = 0; k < K; k++) if (a[k] > mx * .08) { ch[(k + LO) % 12] += a[k] * (k > 36 ? .5 : 1); if (bass[f] < 0 && k < 22 && a[k] > mx * .15 && y[k] > ym * .3) bass[f] = (k + LO) % 12; }
    if (!(f % 60)) await rest();
  }
  const S = STATES.length, total = new Array(12).fill(0), back = []; let sc = new Float32Array(S + 1);
  for (let f = 0; f < F; f++) {
    const c = new Float32Array(12), bs = new Float32Array(12); let e = 0;
    for (let g = Math.max(0, f - 2); g <= Math.min(F - 1, f + 2); g++) { for (let i = 0; i < 12; i++) c[i] += raw[g][i]; if (bass[g] >= 0) bs[bass[g]] += .2; }
    for (let i = 0; i < 12; i++) { total[i] += c[i]; e += c[i] * c[i]; } e = Math.sqrt(e);
    const em = new Float32Array(S + 1), quiet = e < 1e-9;
    for (let s = 0; s < S; s++) { const t = STATES[s]; let d = 0; if (!quiet) for (let i = 0; i < 12; i++) d += c[i] * t.v[i]; em[s] = quiet ? 0 : 10 * (d / e - t.pen + .07 * bs[t.r]); }
    em[S] = quiet ? 10 : 5;
    let bi = 0; for (let s = 1; s <= S; s++) if (sc[s] > sc[bi]) bi = s;
    const ns = new Float32Array(S + 1), bk = new Uint8Array(S + 1);
    for (let s = 0; s <= S; s++) { const stay = sc[s] >= sc[bi] - 5; bk[s] = stay ? s : bi; ns[s] = (stay ? sc[s] : sc[bi] - 5) + em[s]; }
    const base = Math.max(...ns); for (let s = 0; s <= S; s++) ns[s] -= base;
    sc = ns; back.push(bk);
  }
  const path = new Array(F); let s = 0; for (let i = 1; i <= S; i++) if (sc[i] > sc[s]) s = i;
  for (let f = F - 1; f >= 0; f--) { path[f] = s; s = back[f][s]; }
  let seg = []; for (let f = 0; f < F; f++) { const l = seg[seg.length - 1]; if (l && l.s === path[f]) l.b = f + 1; else seg.push({ s: path[f], a: f, b: f + 1 }); }
  const sec = H / r, out = [];
  for (const g of seg) { const l = out[out.length - 1], len = (g.b - g.a) * sec;
    if (l && (g.s === l.s || len < .4 || (g.s === S && len < 1.2))) l.b = g.b; else out.push(g); }
  const key = total.some(v => v) ? findKey(total) : null;
  return { key, cents: Math.round(tune * 100), chords: out.filter(g => g.s < S).map(g => {
    const t = STATES[g.s], cnt = new Array(12).fill(0); let all = 0; for (let f = g.a; f < g.b; f++) if (bass[f] >= 0) { cnt[bass[f]]++; all++; }
    const b = cnt.indexOf(Math.max(...cnt)), slash = all && b !== t.r && t.iv.some(i => mod(t.r + i) === b) && cnt[b] / all > .8;
    return { t: g.a * sec, d: (g.b - g.a) * sec, root: t.r, q: t.q, bass: slash ? b : null }; }) };
}

// ---- tab: which notes, then where on the neck ----
const LO_ = 36, K_ = 49, B_ = 74, DICT = [];
for (let k = 0; k < K_; k++) { const row = []; for (let q = 1; q <= 9; q++) { const b = k + Math.round(12 * Math.log2(q)); if (b < B_) row.push([b, .72 ** (q - 1)]); } DICT.push(row); }
const HARM = [12, 19, 24, 28, 31, 34, 36];
const HN = {}, hann = n => HN[n] ??= Float32Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
function lowRate(data) { const n = data.length >> 2, x = new Float32Array(n), T = 24, h = []; let hs = 0; for (let i = 0; i <= T; i++) { const c = i - T / 2, v = (c ? Math.sin(Math.PI * .22 * c) / (Math.PI * c) : .22) * (.5 - .5 * Math.cos(2 * Math.PI * (i + .5) / (T + 1))); h.push(v); hs += v; } for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j <= T; j++) s += h[j] * (data[i * 4 + j - 12] || 0); x[i] = s / hs; } return x; }
// how strongly each semitone from C2 is sounding in x[a..b]
function notesIn(x, r, a, b, tune) {
  const N = 4096, n = Math.max(0, Math.min(N, b - a)), out = new Float32Array(K_); if (n < 500) return out;
  const re = new Float32Array(N), im = new Float32Array(N), w = hann(n); for (let i = 0; i < n; i++) re[i] = (x[a + i] || 0) * w[i] / n * N; fft(re, im);
  const hi = Math.floor(2200 * N / r), m = new Float32Array(hi + 2), y = new Float32Array(B_); let mx = 0; for (let i = 0; i < hi + 2; i++) { m[i] = Math.hypot(re[i], im[i]); if (m[i] > mx) mx = m[i]; }
  for (let i = Math.ceil(62 * N / r); i <= hi; i++) if (m[i] > m[i - 1] && m[i] >= m[i + 1] && m[i] > mx * .03) { const p = m[i - 1], c = m[i + 1], d = .5 * (p - c) / (p - 2 * m[i] + c || 1), k = Math.round(toMidi((i + d) * r / N) - tune) - LO_; if (k >= 0 && k < B_) y[k] = Math.max(y[k], m[i]); }
  const v = new Float32Array(K_).fill(1); for (let it = 0; it < 50; it++) { const z = new Float32Array(B_); for (let k = 0; k < K_; k++) for (const [b, w] of DICT[k]) z[b] += w * v[k]; for (let k = 0; k < K_; k++) { let p = 0, q = 1e-6; for (const [b, w] of DICT[k]) { p += w * y[b]; q += w * z[b]; } v[k] *= p / q; } }
  for (let k = 0; k < K_; k++) out[k] = y[k] > mx * .04 ? v[k] : 0; return out;
}
async function onsets(data, sr, rest) {
  const N = 1024, H = 480, F = Math.floor(data.length / H), w = hann(N), fl = new Float32Array(F), en = new Float32Array(F); let prev = new Float32Array(200), pk = 0;
  for (let i = 0; i < data.length; i += 7) pk = Math.max(pk, Math.abs(data[i])); pk = pk || 1;
  for (let f = 0; f < F; f++) { const re = new Float32Array(N), im = new Float32Array(N), c = new Float32Array(200); let e = 0; for (let i = 0; i < N; i++) { const v = (data[f * H + i - N / 2] || 0) / pk; re[i] = v * w[i]; e += v * v; } en[f] = Math.sqrt(e / N); fft(re, im); let s = 0; for (let i = 2; i < 200; i++) { c[i] = Math.log1p(20 * Math.hypot(re[i], im[i])); const d = c[i] - prev[i]; if (d > 0) s += d; } fl[f] = s / 200; prev = c; if (!(f % 150)) await rest(); }
  const out = [], top = [...fl].sort((a, b) => b - a)[Math.floor(F * .02)] || 0;
  for (let f = 0; f < F; f++) { let mean = 0, c = 0, max = true; for (let g = Math.max(0, f - 25); g < Math.min(F, f + 12); g++) { mean += fl[g]; c++; if (Math.abs(g - f) <= 5 && fl[g] > fl[f]) max = false; } if (max && fl[f] > mean / c * 1.7 + top * .12 && Math.max(en[f], en[Math.min(F - 1, f + 3)]) > .012 && (!out.length || f * H / sr - out[out.length - 1] > .085)) out.push(f * H / sr); }
  return { on: out, en, fl };
}
const spots = (m, o) => o.strings.map((s, i) => [i, m - s - o.capo]).filter(([, f]) => f >= 0 && f <= 22 - o.capo);
// lead line: one note at a time, then the easiest path along the neck
async function lead(data, sr, o, rest) {
  const H = 720, F = Math.floor(data.length / H), raw = new Float32Array(F), { on, en } = await onsets(data, sr, rest);
  for (let f = 0; f < F; f++) { const a = f * H - 2048; if ((en[Math.round(f * H / 480)] || 0) > .012) { const p = pitch(data.subarray(Math.max(0, a), Math.max(0, a) + 4096), sr); raw[f] = p ? toMidi(p) : 0; } if (!(f % 60)) await rest(); }
  let s = 0, c = 0; for (const m of raw) if (m) { s += Math.sin(2 * Math.PI * m); c += Math.cos(2 * Math.PI * m); } const tune = Math.atan2(s, c) / (2 * Math.PI);
  const md = raw.map((_, i) => { const v = [...raw.subarray(Math.max(0, i - 2), i + 3)].sort((a, b) => a - b); return v[v.length >> 1]; });
  const jump = t => { const f = Math.round(t * sr / 480), a = Math.min(...[2, 3, 4, 5].map(k => en[Math.max(0, f - k)])), b = Math.max(...[1, 2, 3, 4].map(k => en[Math.min(en.length - 1, f + k)])); return b > a * 1.35; }, hits = new Set(on.filter(jump).map(t => Math.round(t * sr / H))), ns = []; let cur = null, off = 0;
  for (let f = 0; f < F; f++) { const m = md[f] ? md[f] - tune : 0;
    if (cur && (!m || (hits.has(f) && f - cur.a > 4))) { if (!m || hits.has(f)) { cur.b = f; ns.push(cur); cur = null; off = 0; } }
    if (!m) continue;
    if (!cur) { cur = { a: f, b: f, v: [m] }; continue; }
    const sv = [...cur.v].sort((a, b) => a - b), c0 = sv[sv.length >> 1];
    if (Math.abs(m - c0) > .62) { if (++off >= 4) { cur.b = f - 3; ns.push(cur); cur = { a: f - 3, b: f, v: [m] }; off = 0; } } else { off = 0; cur.v.push(m); if (cur.v.length > 40) cur.v.shift(); } }
  if (cur) { cur.b = F; ns.push(cur); }
  let out = ns.filter(n => (n.b - n.a) * H / sr >= .06).map(n => { const v = n.v.sort((a, b) => a - b); return { t: n.a * H / sr, d: (n.b - n.a) * H / sr, m: Math.round(v[v.length >> 1]) }; });
  out = out.filter((n, i) => { const p = out[i - 1]; if (p && p.m === n.m && n.t - p.t - p.d < .05 && !on.some(t => jump(t) && Math.abs(t - n.t) < .05)) { p.d = n.t + n.d - p.t; return false; } return true; });
  if (o.piano) return out.map(n => ({ t: n.t, d: n.d, n: [[-1, 0, n.m]] }));
  const cand = out.map(n => { const c = spots(n.m, o); return c.length ? c : [[n.m < o.strings[0] + o.capo ? 0 : 5, n.m - o.strings[n.m < o.strings[0] + o.capo ? 0 : 5] - o.capo]]; }); let pr = null; const bk = [];
  cand.forEach((cs, i) => { const cost = cs.map(([s, f]) => { const u = f * .09 + (f > 12 ? 1 : 0); if (!pr) return [u, -1]; let b = [1e9, 0]; cand[i - 1].forEach(([ps, pf], j) => { const mv = f && pf ? Math.max(0, Math.abs(f - pf) - 2) + Math.abs(f - pf) * .25 : .4, v = pr[j] + mv + Math.abs(s - ps) * .3; if (v < b[0]) b = [v, j]; }); return [b[0] + u, b[1]]; }); pr = cost.map(c => c[0]); bk.push(cost.map(c => c[1])); });
  if (pr) { let j = pr.indexOf(Math.min(...pr)); for (let i = out.length - 1; i >= 0; i--) { out[i].n = [[...cand[i][j], out[i].m]]; j = bk[i][j]; } }
  return out.map(({ t, d, n }) => ({ t, d, n })).filter(e => e.n[0][1] >= 0);
}
const MORE = { add9: [0,2,4,7], 9: [0,2,4,10], 6: [0,4,7,9], m6: [0,3,7,9], m9: [0,2,3,10], maj9: [0,2,4,11], aug: [0,4,8], '+': [0,4,8], dim7: [0,3,6,9], m7b5: [0,3,6,10], '7sus4': [0,5,7,10], sus: [0,5,7], madd9: [0,2,3,7], M7: [0,4,7,11], min: [0,3,7], maj: [0,4,7] };
const chordNotes = c => MORE[c.q] || QUAL.find(q => q[0] === c.q)?.[1] || [0, 4, 7];
// best playable shape for a chord, given what was heard
function shape(c, sal, o) {
  const iv = MORE[c.q] || QUAL.find(q => q[0] === c.q)?.[1]; if (!iv) return null; const pcs = new Set(iv.map(i => mod(c.root + i))), mx = Math.max(...sal) || 1, want = c.bass ?? c.root; if (c.bass != null) pcs.add(mod(c.bass)); let best = null;
  for (let w = 0; w <= 9; w++) for (let lowS = 0; lowS < 4; lowS++) {
    const fr = [], used = new Set(); let sc = 0;
    for (let s = 0; s < 6; s++) { if (s < lowS) { fr.push(-1); continue; } let b = [-.05, -1];
      for (const f of w ? [0, w, w + 1, w + 2, w + 3] : [0, 1, 2, 3]) { const m = o.strings[s] + o.capo + f; if (!pcs.has(mod(m)) || (s === lowS && mod(m) !== want)) continue; const v = Math.min(1, (sal[m - LO_] || 0) / mx * 1.6) * (used.has(m) ? 0 : 1) + .22 - f * .03 - (w > 1 && !f ? .12 : 0); if (v > b[0]) b = [v, f]; }
      if (b[1] < 0) sc -= .3; else { used.add(o.strings[s] + o.capo + b[1]); sc += b[0]; } fr.push(b[1]); }
    const on = fr.filter(f => f > 0), min = Math.min(...on), fing = on.length > 4 || on.filter(f => f === min).length > 2 ? 1 + on.filter(f => f > min).length : on.length;
    if (fr[lowS] < 0 || fing > 4) continue; const got = new Set(fr.map((f, s) => f < 0 ? -1 : mod(o.strings[s] + o.capo + f))); sc -= [...pcs].filter(p => !got.has(p)).length * .8 + w * .16 + fing * .05;
    if (!best || sc > best.sc) best = { sc, fr };
  }
  return best?.fr;
}
async function rhythm(data, sr, o, rest) {
  const x = lowRate(data), r = sr / 4, { on } = await onsets(data, sr, rest), tune = (o.cents || 0) / 100, end = data.length / sr, out = [];
  const shapes = o.piano ? [] : o.chords.map(c => { const a = Math.round((c.t + .05) * r), L = Math.round(c.d * r), sum = new Float32Array(K_); for (let k = 0; k < 4; k++) notesIn(x, r, a + Math.round(L * k / 4), a + Math.round(L * k / 4) + 4096, tune).forEach((v, i) => sum[i] += v); return shape(c, sum, o); });
  for (let i = 0; i < on.length; i++) {
    const t = on[i], nx = on[i + 1] ?? end, A = Math.round((t + .015) * r), aft = notesIn(x, r, A, Math.min(A + 4096, Math.round(nx * r)), tune), pv = i ? on[i - 1] : 0, bE = Math.round((t - .012) * r), bef = notesIn(x, r, Math.max(Math.round((pv + .015) * r), bE - 4096), bE, tune);
    let mx = 0; const up = aft.map((v, k) => { const u = Math.max(0, v - bef[k] * .9); if (u > mx) mx = u; return u; }); if (!mx) continue; await rest();
    let ns = [...up].map((v, k) => [k + LO_, v]).filter(n => n[1] > mx * .3), d = Math.min(nx - t, 1.5);
    if (o.piano) { ns = [...aft].map((v, k) => [k + LO_, v, up[k]]).filter(n => n[2] > mx * .22); out.push({ t, d, n: ns.slice(0, 8).map(n => [-1, 0, n[0]]) }); continue; }
    const ci = o.chords.findIndex(c => t >= c.t - .12 && t < c.t + c.d - .12), sh = shapes[ci];
    // overtones of a lower note, or of one still ringing, are not notes he played
    const wide = ns.length >= 3, over = (m, l, from) => HARM.some(h => h >= from && Math.abs(m - l - h) <= (h > 24 ? 1 : 0)), big = Math.max(...aft), keep = [];
    for (const q of ns) if (!keep.some(k => over(q[0], k[0], 12)) && !aft.some((v, k) => v > big * .3 && over(q[0], k + LO_, 24))) keep.push(q);
    ns = keep;
    const used = new Set(), pos = sh ? Math.max(0, ...sh) : 2, n = [];
    for (const [m] of ns.sort((a, b) => a[0] - b[0])) { const c = spots(m, o).filter(q => !used.has(q[0])).sort((a, b) => { const k = ([s, f]) => (sh && sh[s] === f ? -5 : 0) + (f ? Math.abs(f - pos) * .5 : .2) + f * .1; return k(a) - k(b); })[0]; if (c && c[1] < 16) { used.add(c[0]); n.push([...c, m]); } }
    if (n.length) out.push({ t, d, n, ci, wide: wide && ns.length > 1 });
  }
  o.chords.forEach((c, i) => { const e = out.filter(v => v.ci === i), sh = shapes[i]; if (sh && e.filter(v => v.wide).length * 2 >= e.length) e.forEach(v => v.n = sh.map((f, s) => [s, f, o.strings[s] + o.capo + f]).filter(q => q[1] >= 0)); });
  return out.map(({ t, d, n }) => ({ t, d, n }));
}
// written out as lines of tab. o: { grid, beats, div, mono } for bars, or no grid for free time. at = where each note group sits, for tapping
function tabLines(ev, strings, o, width, k) {
  const names = strings.map(m => noteName(m, k)), pad = Math.max(...names.map(n => n.length)), cells = []; if (!ev.length) return [];
  const col = n => { const c = new Array(6).fill(''); n.forEach(([s, f]) => { if (s >= 0) c[s] = String(f); }); const w = Math.max(1, ...c.map(v => v.length)); return c.map(v => v.padEnd(w, '-')); };
  if (o.grid) { const u = 480 / o.div, per = o.beats * o.div, sn = snap(ev, o.grid, o.div, o.mono), slot = new Map(sn.map(e => [Math.round(e.p / u), e])), bars = Math.floor(Math.max(...slot.keys()) / per) + 1;
    for (let b = 0; b < bars; b++) { const c = { l: new Array(6).fill(''), at: [], bar: b + 1 }; for (let q = 0; q < per; q++) { const v = slot.get(b * per + q); if (v) { const x = col(v.n); c.at.push({ x: c.l[0].length, w: x[0].length, e: v.src }); c.l = c.l.map((l, i) => l + x[i] + (x[0].length < 2 ? '-' : '')); } else c.l = c.l.map(l => l + (per > 12 && q % 2 && !slot.get(b * per + q - 1) ? '-' : '--')); } c.l = c.l.map(l => l + '|'); cells.push(c); } }
  else ev.forEach((e, i) => { const g = i + 1 < ev.length ? Math.max(1, Math.min(6, Math.round((ev[i + 1].t - e.t) / .15))) : 2, x = col(e.n); cells.push({ at: [{ x: 0, w: x[0].length, e: [e] }], l: x.map(l => l + '-'.repeat(g)) }); });
  const lines = []; let cur = null; for (const c of cells) { if (!cur || (cur.l[0].length + c.l[0].length > width - pad - 1 && cur.l[0])) { cur = { l: new Array(6).fill(''), at: [], bar: c.bar }; lines.push(cur); } c.at.forEach(p => cur.at.push({ ...p, x: p.x + cur.l[0].length })); c.l.forEach((v, i) => cur.l[i] += v); }
  return lines.map(l => ({ bar: l.bar, at: l.at.map(p => ({ ...p, x: p.x + pad + 1 })), text: [5, 4, 3, 2, 1, 0].map(s => names[s].padEnd(pad) + '|' + l.l[s]).join('\n') }));
}
const tabText = (...a) => tabLines(...a).map(l => l.text).join('\n\n');
const tab = async (data, sr, o, rest = () => 0) => {
  const ev = await (o.lead ? lead : rhythm)(data, sr, o, rest); let mx = 1e-6;
  for (const e of ev) { let p = 0; for (let i = Math.max(0, Math.round((e.t - .01) * sr)), z = i + sr * .1; i < z && i < data.length; i++) p = Math.max(p, Math.abs(data[i])); e.v = p; mx = Math.max(mx, p); }
  ev.forEach(e => e.v = Math.round(42 + 74 * (e.v / mx) ** .6)); return ev;
};

// ---- bars: find the pulse in free playing, or measure against a known tempo ----
async function findGrid(data, sr, o, rest = () => 0) {
  const { on, en, fl } = await onsets(data, sr, rest), F = fl.length, H = 480 / sr; if (on.length < 4) return null;
  const env = new Float32Array(F); let sd = 0; for (let i = 0; i < F; i++) { let m = 0, c = 0; for (let j = Math.max(0, i - 20); j < Math.min(F, i + 21); j++) { m += fl[j]; c++; } env[i] = Math.max(0, fl[i] - m / c); }
  const near = new Float32Array(F); for (const t of on) { const f = Math.round(t / H); for (let k = -3; k <= 3; k++) if (f + k >= 0 && f + k < F) near[f + k] = Math.max(near[f + k], env[Math.min(F - 1, Math.max(0, f))] * Math.exp(-k * k / 3)); }
  for (const v of near) sd += v * v; sd = Math.sqrt(sd / F) || 1; for (let i = 0; i < F; i++) near[i] /= sd;
  const sum = l => { let a = 0; for (let i = 0; i + l < F; i++) a += near[i] * Math.max(near[i + l], .6 * near[i + l - 1], .6 * (near[i + l + 1] || 0)); return a / (F - l); };
  let cand; const pre = l => { l = Math.max(1, Math.round(l)); return Math.exp(-.5 * (Math.log2(60 / (l * H) / 104) / .5) ** 2) * (sum(l) + .5 * sum(2 * l) + .25 * sum(4 * l)); };
  if (o.bpm) cand = [60 / o.bpm / H]; else { const v = []; for (let l = 32; l <= 112; l++) v.push([pre(l), l]); const pk = v.filter(([x], i) => x >= (v[i - 1]?.[0] ?? 0) && x >= (v[i + 1]?.[0] ?? 0)).sort((x, y) => y[0] - x[0]).slice(0, 4).map(x => x[1]);
    cand = []; for (const p of pk) for (const m of [1, .5, 2, 2 / 3, 1.5, .75, 4 / 3]) { const l = p * m; if (l >= 32 && l <= 115 && !cand.some(c => Math.abs(c / l - 1) < .035)) cand.push(l); } }
  const n = o.beats || 4, first = on[0], str = on.map(t => { const f = Math.round(t / H); return Math.sqrt(Math.max(en[Math.min(F - 1, f + 3)], en[Math.min(F - 1, f + 6)] || 0)); }), sm = str.reduce((x, y) => x + y), ch = (o.chords || []).slice(1).filter(c => c.d > .5).map(c => on.reduce((x, y) => Math.abs(y - c.t) < Math.abs(x - c.t) ? y : x));
  const fit = b => { const n = b.length, mx = (n - 1) / 2, my = b.reduce((x, y) => x + y) / n; let a = 0, c = 0; b.forEach((t, i) => { a += (i - mx) * (t - my); c += (i - mx) ** 2; }); return [a / c, my - a / c * mx]; };
  let best = null;
  for (const P of cand) {
    const lo = Math.round(P * .6), hi = Math.round(P * 1.6), sc = new Float32Array(F), bk = new Int32Array(F).fill(-1), tight = o.bpm ? 500 : 250;
    for (let i = 0; i < F; i++) { let b = 0, bj = -1; for (let j = Math.max(0, i - hi); j <= i - lo; j++) { const v = sc[j] - tight * Math.log((i - j) / P) ** 2; if (v > b) { b = v; bj = j; } } sc[i] = near[i] + b; bk[i] = bj; } await rest();
    let e = F - 1; for (let i = Math.max(0, F - Math.round(P)); i < F; i++) if (sc[i] > sc[e]) e = i;
    let bt = []; for (let i = e; i >= 0; i = bk[i]) bt.unshift(i * H); if (bt.length < 3) continue;
    bt = bt.map(t => { const h = on.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a); return Math.abs(h - t) < .035 ? h : t; });
    let [per, t0] = fit(bt); const dev = Math.max(...bt.map((t, i) => Math.abs(t - t0 - i * per))), steady = !!o.bpm || dev < Math.min(.07, per * .12);
    if (o.bpm) { per = 60 / o.bpm; t0 = bt.reduce((a, t, i) => a + t - i * per, 0) / bt.length; }
    let B = null; if (!steady) { B = bt.map((t, i) => { const a = Math.max(0, i - 3), z = Math.min(bt.length, i + 4), [p, q] = fit(bt.slice(a, z)); return q + p * (i - a); }); per = (B[B.length - 1] - B[0]) / (B.length - 1); t0 = B[0]; }
    const at0 = i => { if (!B) return t0 + i * per; const f = Math.floor(i), g = k => k < 0 ? B[0] + k * (B[1] - B[0]) : k >= B.length ? B[B.length - 1] + (k - B.length + 1) * per : B[k]; return g(f) + (i - f) * (g(f + 1) - g(f)); };
    const inv = t => { if (!B) return (t - t0) / per; let i = 0; while (i < B.length - 1 && B[i + 1] <= t) i++; if (t < B[0]) return (t - B[0]) / (B[1] - B[0]); return i + (t - B[i]) / (at0(i + 1) - B[i]); };
    const pos = on.map(inv), cp = ch.map(inv), near1 = (x, m) => Math.abs(x * m - Math.round(x * m)) / m * per, bell = d => Math.exp(-d * d / .0013);
    for (const s of [0, 1 / 2, 1 / 3, 2 / 3, 1 / 4, 3 / 4]) {
      let A = 0; pos.forEach((p, i) => { const x = p - s; A += str[i] / sm * Math.max(bell(near1(x, 1)), .72 * bell(near1(x, 2)), .42 * bell(near1(x, 4)), .42 * bell(near1(x, 3))); });
      const x0 = pos[0] - s, fb = Math.round(x0);
      for (let k = fb; k < fb + n; k++) { let C = 0; cp.forEach(p => { const y = (p - s - k) / n; C += bell(Math.abs(y - Math.round(y)) * n * per); }); C = cp.length ? C / cp.length : 0;
        const score = A + .9 * C * Math.min(1, cp.length / 3) + (k === fb && Math.abs(x0 - fb) * per < .05 ? .22 : 0) - .22 * Math.log2(60 / per / 104) ** 2;
        if (!best || score > best.score) best = { score, per, B, k: k + s, at: at0 }; }
    }
  }
  if (!best) return null; let { per, B, at, k } = best; if (at(k) > first + per * .2) k -= n;   // a pick-up: start a bar earlier
  const z = at(k); if (!B) return { bpm: 60 / per, t0: z, map: null };
  const map = []; for (let i = k; i < B.length + 1; i++) map.push(at(i) - z); return { bpm: 60 / per, t0: z, map };
}
// seconds <-> beats, with the first downbeat at 0
const beatAt = (g, t) => { const m = g.map; if (!m) return t * g.bpm / 60; if (t < 0) return t / (m[1] - m[0]); for (let i = 1; i < m.length; i++) if (t < m[i]) return i - 1 + (t - m[i - 1]) / (m[i] - m[i - 1]); return m.length - 1 + (t - m[m.length - 1]) * g.bpm / 60; };
const timeAt = (g, b) => { const m = g.map; if (!m) return b * 60 / g.bpm; const i = Math.floor(b); if (i < 0) return b * (m[1] - m[0]); return i < m.length - 1 ? m[i] + (b - i) * (m[i + 1] - m[i]) : m[m.length - 1] + (b - m.length + 1) * 60 / g.bpm; };
// snap to sixteenths, or to triplets when the playing clearly swings. ticks are 480 to a beat
function division(lists, g) { let a = 0, b = 0, n = 0; for (const ev of lists) for (const e of ev) { const p = beatAt(g, e.t), f = p - Math.floor(p); if (Math.min(f, 1 - f) < .09) continue; n++; a += Math.abs(p * 4 - Math.round(p * 4)) / 4; b += Math.abs(p * 3 - Math.round(p * 3)) / 3; } return n > 5 && b < a * .6 ? 3 : 4; }
function snap(ev, g, div, mono) {
  const u = 480 / div, out = []; for (const e of ev) { let p = Math.max(0, Math.round(beatAt(g, e.t) * div)) * u; const l = out[out.length - 1];
    if (l && p <= l.p) { if (!mono) { for (const n of e.n) if (!l.n.some(q => n[0] >= 0 ? q[0] === n[0] : q[2] === n[2])) l.n = [...l.n, n]; l.src.push(e); continue; } if (Math.abs(beatAt(g, e.t) * 480 - l.p) < u * .8 && e.d < .12) { l.src.push(e); continue; } p = l.p + u; }
    out.push({ p, end: Math.round(beatAt(g, e.t + e.d) * div) * u, n: e.n, v: e.v || 90, src: [e] }); }
  out.forEach((e, i) => { const nx = out[i + 1]?.p ?? Infinity; if (mono ? nx - e.end <= u : true) e.end = Math.min(nx, mono ? nx : Math.max(e.end, e.p + 480)); e.end = Math.max(e.p + u, Math.min(e.end, nx, e.p + 480 * 8)); }); return out;
}
function midiFile({ name, grid, beats, tracks, marks = [] }) {
  const vl = n => { const b = [n & 127]; while (n >>= 7) b.unshift(n & 127 | 128); return b; }, u32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255], str = s => [...new TextEncoder().encode(s)], meta = (t, d) => [255, t, ...vl(d.length), ...d];
  const chunk = ev => { ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let l = 0; const d = []; for (const [t, , m] of ev) { d.push(...vl(t - l), ...m); l = t; } d.push(0, 255, 47, 0); return [...str('MTrk'), ...u32(d.length), ...d]; };
  const tempo = s => { const u = Math.round(s * 1e6); return meta(81, [u >> 16, u >> 8 & 255, u & 255]); }, head = [[0, 0, meta(3, str(name))], [0, 1, meta(88, [beats, 2, 24, 8])], [0, 1, tempo(grid.map ? grid.map[1] - grid.map[0] : 60 / grid.bpm)]];
  if (grid.map) for (let i = 1; i < grid.map.length - 1; i++) head.push([i * 480, 1, tempo(grid.map[i + 1] - grid.map[i])]);
  for (const m of marks) head.push([Math.max(0, Math.round(beatAt(grid, m) * 480)), 2, meta(6, str('Mark'))]);
  const T = tracks.map((t, i) => { const e = [[0, 0, meta(3, str(t.name))]]; for (const x of t.ev) for (const m of new Set(x.n.map(q => q[2]))) e.push([x.p, 2, [144 | i, m, x.v]], [x.end, 1, [128 | i, m, 0]]); return chunk(e); });
  return new Uint8Array([...str('MThd'), 0, 0, 0, 6, 0, 1, 0, T.length + 1, 480 >> 8, 480 & 255, ...chunk(head), ...T.flat()]);
}

// "F#m7/C#" -> chord parts, or null
function parseChord(s) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)([^/\s]*)(?:\/([A-Ga-g])([#b♯♭]?))?\s*$/.exec(s); if (!m) return null;
  const pc = (l, a) => mod(SH.indexOf(l.toUpperCase()) + (/[#♯]/.test(a) ? 1 : /[b♭]/.test(a) ? -1 : 0));
  return { root: pc(m[1], m[2] || ''), q: m[3] || '', bass: m[4] ? pc(m[4], m[5] || '') : null };
}
root.Riff = { chordNotes, shape, tab, tabText, tabLines, spots, findGrid, beatAt, timeAt, division, snap, midiFile, TUNINGS, matchTuning, pitch, chords, chordName, keyName, noteName, parseChord, toMidi, hz };
})(typeof window === 'undefined' ? globalThis : window);
