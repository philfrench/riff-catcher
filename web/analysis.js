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

const TW = {};
function fft(re, im) {
  const n = re.length; let tw = TW[n]; if (!tw) { const c = new Float32Array(n / 2), d = new Float32Array(n / 2), r = new Uint32Array(n); for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); d[i] = -Math.sin(2 * Math.PI * i / n); } for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; r[i] = j; } tw = TW[n] = { c, d, r }; }
  const { c, d, r } = tw; for (let i = 1; i < n; i++) { const j = r[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2, st = n >> 1; len <= n; len <<= 1, st >>= 1) { const h = len >> 1; for (let i = 0; i < n; i += len) for (let k = i, q = i + h, t = 0; t < n / 2; k++, q++, t += st) { const wr = c[t], wi = d[t], a = re[q], b = im[q], x = a * wr - b * wi, y = a * wi + b * wr; re[q] = re[k] - x; im[q] = im[k] - y; re[k] += x; im[k] += y; } }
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

async function chords(data, sr, rest = () => 0, o = {}) {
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
  const sg = o.song, hang = sg ? 11 : 5, wide = sg ? 4 : 2; if (sg) for (let f = 0; f < F; f++) { let m = 0; for (let i = 0; i < 12; i++) m = Math.max(m, raw[f][i]); if (m) for (let i = 0; i < 12; i++) raw[f][i] = Math.sqrt(raw[f][i] / m); }
  const S = STATES.length, total = new Array(12).fill(0), back = []; let sc = new Float32Array(S + 1);
  for (let f = 0; f < F; f++) {
    const c = new Float32Array(12), bs = new Float32Array(12); let e = 0;
    for (let g = Math.max(0, f - wide); g <= Math.min(F - 1, f + wide); g++) { for (let i = 0; i < 12; i++) c[i] += raw[g][i]; if (bass[g] >= 0) bs[bass[g]] += 1 / (2 * wide + 1); }
    for (let i = 0; i < 12; i++) { total[i] += c[i]; e += c[i] * c[i]; } e = Math.sqrt(e);
    const em = new Float32Array(S + 1), quiet = e < 1e-9;
    for (let s = 0; s < S; s++) { const t = STATES[s]; let d = 0; if (!quiet) for (let i = 0; i < 12; i++) d += c[i] * t.v[i]; em[s] = quiet ? 0 : 10 * (d / e - t.pen * (sg ? 1.7 : 1) - (sg && (t.q === '5' || t.q === 'dim') ? .1 : 0) + (sg ? .12 : .07) * bs[t.r]); }
    em[S] = quiet ? 10 : 5;
    let bi = 0; for (let s = 1; s <= S; s++) if (sc[s] > sc[bi]) bi = s;
    const ns = new Float32Array(S + 1), bk = new Uint8Array(S + 1);
    for (let s = 0; s <= S; s++) { const stay = sc[s] >= sc[bi] - hang; bk[s] = stay ? s : bi; ns[s] = (stay ? sc[s] : sc[bi] - hang) + em[s]; }
    const base = Math.max(...ns); for (let s = 0; s <= S; s++) ns[s] -= base;
    sc = ns; back.push(bk);
  }
  const path = new Array(F); let s = 0; for (let i = 1; i <= S; i++) if (sc[i] > sc[s]) s = i;
  for (let f = F - 1; f >= 0; f--) { path[f] = s; s = back[f][s]; }
  let seg = []; for (let f = 0; f < F; f++) { const l = seg[seg.length - 1]; if (l && l.s === path[f]) l.b = f + 1; else seg.push({ s: path[f], a: f, b: f + 1 }); }
  const sec = H / r, out = [];
  for (const g of seg) { const l = out[out.length - 1], len = (g.b - g.a) * sec;
    if (l && (g.s === l.s || len < (sg ? .8 : .4) || (g.s === S && len < 1.2))) l.b = g.b; else out.push(g); }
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
  for (let k = 0; k < K_; k++) out[k] = y[k] > mx * .04 ? v[k] : 0; out.y = y; return out;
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
const OPEN = { G: '320003', C: 'x32010', D: 'xx0232', E: '022100', A: 'x02220', Em: '022000', Am: 'x02210', Dm: 'xx0231', F: '133211', G7: '320001', C7: 'x32310', D7: 'xx0212', E7: '020100', A7: 'x02020', B7: 'x21202', Em7: '022030', Am7: 'x02010', Dm7: 'xx0211', Cmaj7: 'x32000', Dmaj7: 'xx0222', Gmaj7: '320002', Amaj7: 'x02120', Emaj7: '021100', Fmaj7: 'xx3210', Dsus2: 'xx0230', Dsus4: 'xx0233', Asus2: 'x02200', Asus4: 'x02230', Esus4: '022200', Cadd9: 'x32030', E5: '022xxx', A5: 'x022xx', D5: 'xx023x' };
const BARE = { '': ['022100', 'x02220'], m: ['022000', 'x02210'], 7: ['020100', 'x02020'], m7: ['020000', 'x02010'], maj7: ['021100', 'x02120'], sus4: ['022200', 'x02230'], sus2: [null, 'x02200'], 5: ['022xxx', 'x022xx'], dim: [null, 'x0121x'] };
// the shape people really use, when the strings are a standard tuning at any pitch
function usual(c, o) { const d = o.strings[0] - 40; if ([40,45,50,55,59,64].some((v, i) => o.strings[i] !== v + d) || (c.bass != null && c.bass !== c.root)) return; const r = mod(c.root - d - o.capo), p = (t, k) => [...t].map(v => v === 'x' ? -1 : +v + k), op = OPEN[SH[r] + c.q]; if (op) return p(op, 0); const b = BARE[c.q]; if (!b) return; const e = mod(r - 4), a = mod(r - 9); return b[0] && e <= a ? p(b[0], e) : p(b[1], a); }
function shape(c, sal, o) {
  if (!sal.some(v => v > 0)) { const u = usual(c, o); if (u) return u; }
  const iv = MORE[c.q] || QUAL.find(q => q[0] === c.q)?.[1]; if (!iv) return null; const pcs = new Set(iv.map(i => mod(c.root + i))), mx = Math.max(...sal), want = mod(c.bass ?? c.root); if (c.bass != null) pcs.add(mod(c.bass)); const own = new Set(pcs), pool = []; if (mx > 0) sal.forEach((v, k) => { if (v > mx * .45 && k < 32) pcs.add(mod(k + LO_)); });
  let lo = -1; if (mx > 0) for (let k = 0; k < 30 && lo < 0; k++) if (sal[k] > mx * .3 && k + LO_ >= o.strings[0] + o.capo && pcs.has(mod(k + LO_))) lo = k + LO_;
  const heardPc = p => !(mx > 0) || [...sal].some((v, k) => v > mx * .2 && mod(k + LO_) === p), S = m => mx > 0 ? Math.min(1, (sal[m - LO_] || 0) / mx * 1.6) : .3; let top = 200; if (mx > 0) { top = 0; sal.forEach((v, k) => { if (v > mx * .07) top = k + LO_; }); }
  for (let w = 0; w <= 10; w++) for (let low = 0; low < 4; low++) {
    let beam = [{ fr: new Array(low).fill(-1), got: new Set(), sc: 0 }];
    for (let s = low; s < 6; s++) { const nx = [], base = o.strings[s] + o.capo;
      for (const q of beam) { if (s > low) nx.push({ fr: [...q.fr, -1], got: q.got, sc: q.sc - (base > top + 2 || q.hush ? 0 : .16), hush: base > top + 2 || q.hush });
        for (const f of w ? [0, w, w + 1, w + 2, w + 3] : [0, 1, 2, 3]) { const m = base + f; if (!pcs.has(mod(m)) || (s === low && mod(m) !== want && m !== lo) || m < lo || q.hush || m > top + 2) continue; const nu = !q.got.has(m); nx.push({ fr: [...q.fr, f], got: nu ? new Set(q.got).add(m) : q.got, sc: q.sc + (nu ? S(m) * (q.got.has(m - 12) || q.got.has(m - 24) ? .3 : 1) : 0) + (s === low && m === lo ? .4 : 0) + .1 - (f && w > 1 ? 0 : f * .012) - (w > 1 && !f ? .03 : 0), hush: false }); } }
      beam = nx.sort((a, b) => b.sc - a.sc).slice(0, 24); if (!beam.length) break; }
    for (const q of beam) { const on = q.fr.filter(f => f > 0), min = Math.min(...on), opened = q.fr.some((f, s) => f === 0 && s > q.fr.findIndex(v => v > 0)), bar = on.length > 1 && !opened && on.filter(f => f === min).length > 1, fing = bar ? 1 + on.filter(f => f > min).length : on.length; if (fing > 4 || q.fr.filter(f => f >= 0).length < 2) continue;
      const pc = new Set([...q.got].map(mod)); let sc = q.sc - [...pcs].filter(p => !pc.has(p)).reduce((a, p) => a + (heardPc(p) ? .5 : .1), 0) - fing * .07 - (on.length ? (min > 1 ? min : 0) * (fing < 2 ? .03 : .13) : 0); sc -= [...pc].filter(p => !own.has(p)).length * .25; pool.push({ sc, fr: q.fr, ms: [...q.got], ease: fing * .02 + (on.length ? (min > 1 ? min : 0) * (fing < 2 ? .007 : .014) : 0) + (on.length && Math.max(...on) > 5 && q.fr.includes(0) ? .07 : 0) + (mod(o.strings[low] + o.capo + q.fr[low]) === want ? 0 : .06) + q.fr.slice(low).filter((f, i, a) => f < 0 && a.slice(i).some(v => v >= 0)).length * .05 + [...pc].filter(p => !own.has(p)).length * .03 + q.fr.slice(low).filter(f => f < 0).length * .02 }); }
  }
  if (!pool.length) return undefined; pool.sort((a, b) => b.sc - a.sc); if (!(mx > 0)) return pool.map(q => ({ fr: q.fr, k: q.sc - q.ease * 9 - (q.fr.some(f => f === 0) ? 0 : .12) - (q.fr.length && q.fr.findIndex(f => f >= 0) > 2 ? .1 : 0) })).sort((a, b) => b.k - a.k)[0].fr; if (!sal.y) return pool[0].fr;
  // of the likely ones, take the shape whose notes, overtones and all, best explain what was heard
  const y = sal.y.map(v => v ** .6); let yy = 1e-9; for (const v of y) yy += v * v; let best = null; const seen = new Set();
  for (const q of pool.slice(0, 400)) { const key = q.fr.join(); if (seen.has(key)) continue; seen.add(key); const ms = q.ms.map(m => m - LO_).filter(k => k >= 0 && k < K_), a = ms.map(() => 1); let z;
    for (let it = 0; it <= 25; it++) { z = new Float32Array(B_); ms.forEach((k, i) => { for (const [b, w] of DICT[k]) z[b] += w ** .8 * a[i]; }); if (it < 25) ms.forEach((k, i) => { let p = 0, r = 1e-6; for (const [b, w] of DICT[k]) { p += w ** .8 * y[b]; r += w ** .8 * z[b]; } a[i] *= p / r; }); }
    let e = 0; for (let b = 0; b < B_; b++) e += (y[b] - z[b]) ** 2; const am = Math.max(...a), idle = a.filter(v => v < am * .12).length, sc = e / yy + q.ease + idle * .03 - q.sc * .02; if (!best || sc < best.sc) best = { sc, fr: q.fr }; }
  return best.fr;
}
async function rhythm(data, sr, o, rest) {
  const x = lowRate(data), r = sr / 4, { on } = await onsets(data, sr, rest), tune = (o.cents || 0) / 100, end = data.length / sr, out = [], low = [];
  const full = [], shapes = o.piano ? [] : o.chords.map((c, ci) => { const a = Math.round((c.t + .05) * r), L = Math.round(c.d * r), sum = new Float32Array(K_); for (let k = 0; k < 4; k++) notesIn(x, r, a + Math.round(L * k / 4), a + Math.round(L * k / 4) + 4096, tune).forEach((v, i, all) => { sum[i] += v; if (!i) for (let b = 0; b < B_; b++) (sum.y ??= new Float32Array(B_))[b] += all.y?.[b] || 0; }); const big = Math.max(...sum); let k = 0; sum.forEach((v, i) => { if (v > big * .25 && !sum.some((u, j) => u > big * .25 && j < i && i - j === 12)) k++; }); full[ci] = k > 1; return o.song ? shape(c, new Float32Array(K_), o) : shape(c, sum, o); });
  for (let i = 0; i < on.length; i++) {
    const t = on[i], nx = on[i + 1] ?? end, A = Math.round((t + .015) * r), aft = notesIn(x, r, A, Math.min(A + 4096, Math.round(nx * r)), tune), pv = i ? on[i - 1] : 0, bE = Math.round((t - .012) * r), bef = notesIn(x, r, Math.max(Math.round((pv + .015) * r), bE - 4096), bE, tune);
    let mx = 0; const up = aft.map((v, k) => { const u = Math.max(0, v - bef[k] * .9); if (u > mx) mx = u; return u; }); if (!mx) continue; await rest();
    let ns = [...up].map((v, k) => [k + LO_, v]).filter(n => n[1] > mx * .3), d = Math.min(nx - t, 1.5);
    if (o.piano) { ns = [...aft].map((v, k) => [k + LO_, v, up[k]]).filter(n => n[2] > mx * .22); out.push({ t, d, n: ns.slice(0, 8).map(n => [-1, 0, n[0]]) }); continue; }
    const ci = o.chords.findIndex(c => t >= c.t - .12 && t < c.t + c.d - .12), sh = shapes[ci];
    // overtones of a lower note, or of one still ringing, are not notes he played
    const wide = ns.length >= 3, over = (m, l, from) => HARM.some(h => h >= from && Math.abs(m - l - h) <= (h > 24 ? 1 : 0)), big = Math.max(...aft), keep = [];
    for (const q of ns) if (!keep.some(k => over(q[0], k[0], 12)) && !aft.some((v, k) => v > big * .3 && over(q[0], k + LO_, 24))) keep.push(q);
    const ring = []; let ua = 0, aa = 1e-9; aft.forEach((v, k) => { aa += v; ua += up[k]; if (v > big * .25 && !ring.some(q => over(k + LO_, q, 12))) ring.push(k + LO_); }); const all = ring.length > 2 && ua > aa * .5;
    ns = keep;
    for (const [m] of ns) if (m < o.strings[0] + o.capo) low.push(m);
    const used = new Set(), pos = sh ? Math.max(0, ...sh) : 2, n = [];
    for (const [m] of ns.sort((a, b) => a[0] - b[0])) { const c = spots(m, o).filter(q => !used.has(q[0])).sort((a, b) => { const k = ([s, f]) => (sh && sh[s] === f ? -5 : 0) + (f ? Math.abs(f - pos) * .5 : .2) + f * .1; return k(a) - k(b); })[0]; if (c && c[1] < 16) { used.add(c[0]); n.push([...c, m]); } }
    if (n.length) out.push({ t, d, n, ci, wide: (wide && ns.length > 1) || all });
  }
  o.chords.forEach((c, i) => { const e = out.filter(v => v.ci === i), sh = shapes[i]; const hits = {}; e.forEach(v => new Set(v.n.map(q => q[2])).forEach(m => hits[m] = (hits[m] || 0) + 1)); const one = e.length > 2 && full[i] && Math.max(...Object.values(hits)) >= e.length * .6;
    if (sh && (o.song || one || e.filter(v => v.wide).length * 2 >= e.length)) e.forEach(v => v.n = sh.map((f, s) => [s, f, o.strings[s] + o.capo + f]).filter(q => q[1] >= 0)); });
  const res = out.map(({ t, d, n }) => ({ t, d, n })), md = low.sort((a, b) => a - b)[low.length >> 1]; if (low.length >= 3 && low.length > on.length * .1 && low.filter(m => m === md).length * 2 > low.length) res.low = md; return res;
}
// written out as lines of tab. o: { grid, beats, div, mono } for bars, or no grid for free time. at = where each note group sits, for tapping
function tabLines(ev, strings, o, width, k) {
  o = o || {}; const names = strings.map(m => noteName(m, k)), pad = Math.max(...names.map(n => n.length)), cells = []; if (!ev.length) return [];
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
  for (const [t, n] of marks) head.push([Math.max(0, Math.round(beatAt(grid, t) * 480)), 2, meta(6, str(n))]);
  const T = tracks.map((t, i) => { const e = [[0, 0, meta(3, str(t.name))]]; for (const x of t.ev) for (const m of new Set(x.n.map(q => q[2]))) e.push([x.p, 2, [144 | i, m, x.v]], [x.end, 1, [128 | i, m, 0]]); return chunk(e); });
  return new Uint8Array([...str('MThd'), 0, 0, 0, 6, 0, 1, 0, T.length + 1, 480 >> 8, 480 & 255, ...chunk(head), ...T.flat()]);
}

// ---- clean up: slice at each hit and put the slices on the bars. Nothing is stretched or re-pitched ----
function attack(d, sr, t) { // the steepest rise near a rough onset
  const H = Math.round(sr * .0015), i0 = Math.max(0, Math.round((t - .03) * sr)), n = Math.round(.055 * sr / H), e = new Float32Array(n + 2); for (let k = 0; k < n + 2; k++) { let s = 0; for (let j = 0; j < H; j++) { const v = d[i0 + k * H + j] || 0; s += v * v; } e[k] = Math.sqrt(s / H); }
  let b = -1, bi = 0; for (let k = 2; k < n; k++) { const v = Math.max(e[k], e[k + 1]) - Math.max(e[k - 1], e[k - 2]); if (v > b) { b = v; bi = k; } } return (i0 + bi * H) / sr;
}
async function cleanUp(d, sr, g, o, rest = () => 0) { // o: bpm, div, tight 0..1
  const { on } = await onsets(d, sr, rest), pre = Math.round(.004 * sr), xf = Math.round(.003 * sr), A = [], per = 60 / o.bpm;
  const lv = (x, n) => { let e = 1e-9; const i = Math.round(x * sr); for (let j = i; j < i + n; j++) e += (d[j] || 0) ** 2; return Math.sqrt(e / n); }, W = Math.round(.02 * sr);
  for (const t of on) { const a = attack(d, sr, t); if (A.length && a < A[A.length - 1].a + .05 || lv(a + .002, W) < lv(a - .024, W) * 1.08) continue; const b = beatAt(g, a), q = Math.max(0, Math.round(b * o.div) / o.div), l = A[A.length - 1]; if (l && q <= l.q) continue; const T = (q + (1 - o.tight) * (b - q)) * per; if (l && T - l.T < .05) continue; A.push({ a, q, T: Math.max(0, T) + .004 }); }
  if (!A.length) return null; const S = A.map(x => Math.max(0, Math.round(x.a * sr) - pre)), D = A.map(x => Math.round(x.T * sr) - pre), out = new Float32Array(D[D.length - 1] + d.length - S[S.length - 1]);
  for (let i = S[0] - 1, j = D[0] - 1 + xf; i >= 0 && j >= 0; i--, j--) out[j] = d[i + xf] || 0;
  let moved = 0;
  for (let i = 0; i < S.length; i++) {
    const last = i === S.length - 1, L = (last ? d.length : S[i + 1]) - S[i], need = last ? L : D[i + 1] - D[i] + xf, p = new Float32Array(need), n = Math.min(L, need); p.set(d.subarray(S[i], S[i] + n)); moved += Math.abs((D[i] - S[i]) / sr - (A[i].q * per - timeAt(g, A[i].q)));
    if (need > L) { // carry the ring on by repeating its last few cycles, matched so it doesn't click
      const w = Math.min(480, L >> 2), lo = Math.round(.012 * sr), hi = Math.min(Math.round(.045 * sr), (L >> 1) - w); let P = lo, b = -1; if (hi > lo) for (let k = lo; k < hi; k += 2) { let x = 0, y = 1e-9, z = 1e-9; for (let j = 0; j < w; j += 2) { const u = p[L - 1 - j], v = p[L - 1 - j - k]; x += u * v; y += u * u; z += v * v; } const c = x / Math.sqrt(y * z); if (c > b) { b = c; P = k; } }
      for (let j = L; j < need; j++) { const f = 1 - (j - L) / (sr * .25); p[j] = j - P >= 0 ? p[j - P] * (j - L > sr * .1 ? Math.max(0, f) ** (1 / 400) : 1) : 0; } if (need - L > sr * .1) for (let j = L; j < need; j++) p[j] *= Math.max(0, 1 - (j - L) / (need - L)); }
    for (let j = 0; j < need; j++) { const k = D[i] + j; if (k < 0 || k >= out.length) continue; if (j < xf) out[k] = out[k] * (1 - j / xf) + p[j] * j / xf; else out[k] = p[j]; } if (!(i % 40)) await rest();
  }
  return { data: out, slices: S.length, moved: moved / S.length };
}

// ---- take the backing out of a lead recorded off the phone's speaker. ref is exactly what was played, so find how it
// reached the mic (delay, speaker and room), subtract that, then duck what little is left where the backing was loud ----
// small steps, so the browser can optimise each one
function kMul(yr, yi, xr, xi, hr, hi) { for (let k = 0; k < yr.length; k++) { const a = xr[k], b = xi[k], c = hr[k], d = hi[k]; yr[k] += a * c - b * d; yi[k] += a * d + b * c; } }
function kPow(s, pc, xr, xi) { for (let k = 0; k < s.length; k++) s[k] += pc[k] * (xr[k] * xr[k] + xi[k] * xi[k]); }
function kErr(E, e, ei, first) { for (let k = 0; k < E.length; k++) { const p = e[k] * e[k] + ei[k] * ei[k]; E[k] = first ? p : .8 * E[k] + .2 * p; } }
function kStep(gr, gi, xr, xi, e, ei, pc, s, E, hr, hi) { for (let k = 0; k < gr.length; k++) { const a = xr[k], b = xi[k], m = pc[k] / (s[k] * .5 + 2 * E[k] + 1e-9); gr[k] = m * (a * e[k] + b * ei[k]); gi[k] = m * (b * e[k] - a * ei[k]); const q = 1 - Math.min(.9, m * (a * a + b * b) * .5), v = q * pc[k] + 2e-5 * (hr[k] * hr[k] + hi[k] * hi[k]); pc[k] = v > 1e-7 ? v : 1e-7; } }
function kHalf(gr, gi, B) { const M = gr.length; for (let i = 0; i < B; i++) { gr[i] /= M; gi[i] = 0; } gr.fill(0, B); gi.fill(0, B); }
function kAdd(hr, hi, gr, gi) { for (let k = 0; k < hr.length; k++) { hr[k] += gr[k]; hi[k] += gi[k]; } }
function kNeg(a) { for (let k = 0; k < a.length; k++) a[k] = -a[k]; }
function kTail(tl, er, ei) { for (let k = 0; k < tl.length; k++) { const p = er[k] * er[k] + ei[k] * ei[k], q = tl[k] * .8; tl[k] = p > q ? p : q + 1e-20; } }
function kDuck(g, pg, sr, si, tl, lk) { const n = g.length, L = n - 1; for (let k = 0; k < n; k++) { let a = 1e-12, b = 0; for (let j = k ? k - 1 : 0, z = k < L ? k + 1 : L; j <= z; j++) { a += sr[j] * sr[j] + si[j] * si[j]; b += tl[j]; } const r = 1 - lk[k] * b / a * 1.6, v = Math.max(.12, r > 0 ? Math.sqrt(r) : 0), w = pg[k] * .55; g[k] = v > w ? v : w; } }
function kWhite(aR, aI, a, b, c, d, lo, hi) { for (let k = lo; k < hi; k++) { const x = a[k] * c[k] + b[k] * d[k], y = b[k] * c[k] - a[k] * d[k], m = Math.pow(x * x + y * y, .375) + 1e-9; aR[k] += x / m; aI[k] += y / m; } }
async function unbleed(mic, ref, sr, rest = () => 0) {
  // a whisper of noise: true digital silence makes the maths crawl
  const dz = a => { const b = new Float32Array(a.length); let s = 1; for (let i = 0; i < b.length; i++) { s = s * 16807 % 2147483647; b[i] = a[i] + (s / 2147483647 - .5) * 2e-6; } return b; }; mic = dz(mic); ref = dz(ref);
  const n = mic.length, out = Float32Array.from(mic); let er = 0; for (const v of ref) er += v * v; if (n < sr * 2 || er / n < 1e-8) return null;
  // 1. delay, from the whitened cross-correlation
  const N = 32768, R2 = N >> 1, acR = new Float64Array(N), acI = new Float64Array(N), get = (a, o, w) => { const re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N; i++) re[i] = (a[o + i] || 0) * w[i]; fft(re, im); return [re, im]; }, W = hann(N);
  for (let o = 0; o + N / 2 < n; o += R2) { const [a, b] = get(mic, o, W), [c, d] = get(ref, o, W); kWhite(acR, acI, a, b, c, d, Math.round(150 * N / sr), Math.round(7000 * N / sr)); await rest(); }
  const re = Float32Array.from(acR), im = Float32Array.from(acI); for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; } for (let k = 0; k < N; k++) im[k] = -im[k]; fft(re, im);
  let lag = 0, pk = 0, sq = 0; const mxl = Math.round(.4 * sr); for (let i = 0; i < mxl; i++) { const v = Math.abs(re[i]); sq += v * v; if (v > pk) { pk = v; lag = i; } } const sharp = pk / Math.sqrt(sq / mxl); if (sharp < 9) return { lag: null, sharp };
  // step back to where the sound first arrives, not the loudest reflection
  for (let i = Math.max(0, lag - 240); i < lag; i++) if (Math.abs(re[i]) > pk * .6) { lag = i; break; }
  // 2. the path itself, a partitioned filter that keeps adapting, run twice so the start is clean too
  const B = 1024, M = 2048, P = 5, off = Math.max(0, lag - 96), Hr = Array.from({ length: P }, () => new Float32Array(M)), Hi = Array.from({ length: P }, () => new Float32Array(M)), Pw = new Float32Array(M), echo = new Float32Array(n), Pc = Array.from({ length: P }, () => new Float32Array(M).fill(1)), Ee = new Float32Array(M);
  for (let pass = 0; pass < (n > sr * 15 ? 2 : 3); pass++) {
    const Xr = [], Xi = []; for (let o = 0; o < n; o += B) {
      const xr = new Float32Array(M), xi = new Float32Array(M); for (let i = 0; i < M; i++) { const j = o - B + i - off; xr[i] = j >= 0 ? ref[j] || 0 : 0; } fft(xr, xi); Xr.unshift(xr); Xi.unshift(xi); if (Xr.length > P) { Xr.pop(); Xi.pop(); }
      const yr = new Float32Array(M), yi = new Float32Array(M); for (let p = 0; p < Xr.length; p++) kMul(yr, yi, Xr[p], Xi[p], Hr[p], Hi[p]); kNeg(yi); fft(yr, yi);
      const e = new Float32Array(M), ei = new Float32Array(M); for (let i = 0; i < B && o + i < n; i++) { const y = yr[B + i] / M; echo[o + i] = y; e[B + i] = mic[o + i] - y; } fft(e, ei);
      // Kalman step: trust the error less where the lead itself is loud
      kErr(Ee, e, ei, !o && !pass); const den = new Float32Array(M); for (let p = 0; p < Xr.length; p++) kPow(den, Pc[p], Xr[p], Xi[p]);
      for (let p = 0; p < Xr.length; p++) { const gr = new Float32Array(M), gi = new Float32Array(M); kStep(gr, gi, Xr[p], Xi[p], e, ei, Pc[p], den, Ee, Hr[p], Hi[p]); fft(gr, gi); kHalf(gr, gi, B); fft(gr, gi); kAdd(Hr[p], Hi[p], gr, gi); }
      if (!((o / B) % 24)) await rest();
    }
  }
  let em = 0, ee = 0; for (let i = 0; i < n; i++) { out[i] = mic[i] - echo[i]; em += mic[i] ** 2; ee += echo[i] ** 2; } const share = 10 * Math.log10(ee / (em + 1e-12) + 1e-9);
  // 3. residual: in each band, how much of the echo is typically left over, then duck by that much only
  const F = 2048, Hp = 512, w = hann(F), bands = 40, be = k => Math.min(bands - 1, Math.floor(bands * Math.log2(1 + k / 6) / Math.log2(1 + F / 12))), nf = Math.floor((n - F) / Hp) + 1; if (nf < 4) return { lag, share, data: out, sharp };
  const spec = (a, o) => { const re = new Float32Array(F), im = new Float32Array(F); for (let i = 0; i < F; i++) re[i] = a[o + i] * w[i]; fft(re, im); return [re, im]; }, bp = ([a, b]) => { const v = new Float32Array(bands); for (let k = 1; k < F / 2; k++) v[be(k)] += a[k] * a[k] + b[k] * b[k]; return v; }, ratio = Array.from({ length: bands }, () => []);
  for (let f = 0; f < nf; f += 2) { const a = bp(spec(out, f * Hp)), b = bp(spec(echo, f * Hp)); for (let k = 0; k < bands; k++) if (b[k] > 1e-7) ratio[k].push(a[k] / b[k]); if (!(f % 80)) await rest(); }
  const leak = ratio.map(r => r.length > 20 ? Math.min(.25, r.sort((x, y) => x - y)[Math.floor(r.length * .08)] * 2.2) : .05), y = new Float32Array(n), nm = new Float32Array(n); let pg = null, tail = null;
  const lk = Float32Array.from({ length: F / 2 + 1 }, (_, k) => leak[be(k)]), tl = new Float32Array(F / 2 + 1); pg = new Float32Array(F / 2 + 1);
  for (let f = 0; f < nf; f++) { const o = f * Hp, S = spec(out, o), E = spec(echo, o), g = new Float32Array(F / 2 + 1); kTail(tl, E[0], E[1]); kDuck(g, pg, S[0], S[1], tl, lk); pg = g;
    for (let k = 0; k < F; k++) { const q = g[k <= F / 2 ? k : F - k]; S[0][k] *= q; S[1][k] *= -q; } fft(S[0], S[1]); for (let i = 0; i < F; i++) { y[o + i] += S[0][i] / F * w[i]; nm[o + i] += w[i] * w[i]; } if (!(f % 60)) await rest(); }
  for (let i = 0; i < n; i++) if (nm[i] > .3) y[i] /= nm[i]; else y[i] = out[i];
  return { lag, share, data: y, sharp };
}
// ---- a capo that turns the song into easy open shapes ----
const EASY = { G: 0, C: 0, D: 0, Em: 0, Am: 0, E: 0, A: 0, Dm: .1, G7: .2, C7: .4, D7: .1, E7: .1, A7: .1, B7: .35, Em7: 0, Am7: 0, Dm7: .2, Cmaj7: 0, Dmaj7: .1, Amaj7: .2, Gmaj7: .2, Dsus2: 0, Dsus4: 0, Asus2: 0, Asus4: 0, Esus4: .1, Gsus4: .3, Csus2: .3, F: .65, Fmaj7: .15 };
function capoIdeas(list, shift = 0) { // list: chords with lengths
  const all = list.reduce((a, c) => a + c.d, 0) || 1, out = []; for (let k = 0; k <= 7; k++) { let cost = k * .035; const un = new Map(); for (const c of list) { const sn = SH[mod(c.root - k - shift)], n = ({ 'A#': 'Bb', 'D#': 'Eb', 'G#': 'Ab' }[sn] || sn) + c.q, v = EASY[n] ?? (c.q === '5' ? .3 : 1); cost += v * c.d / all; un.set(n, v); } const hard = [...un.values()].filter(v => v > .6).length; out.push({ capo: k, cost: cost + hard * .08, shapes: [...un.keys()], hard }); }
  return out.sort((a, b) => a.cost - b.cost);
}

// ---- sections: which runs of bars belong together ----
function findSections(chords, g, dur, loud) { // loud(t0, t1) -> level in dB
  const n = Math.max(1, Math.round(beatAt(g, dur) / g.beats)), T = b => timeAt(g, b * g.beats), F = [];
  for (let b = 0; b < n; b++) { const h = []; for (const [a, z] of [[b, b + .5], [b + .5, b + 1]]) { const v = new Float32Array(12); for (const c of chords) { const w = Math.min(c.t + c.d, T(z)) - Math.max(c.t, T(a)); if (w > 0) { v[c.root] += w; for (const i of chordNotes(c)) v[mod(c.root + i)] += w; } } h.push(v); } F.push({ h, e: loud(T(b), T(b + 1)) }); }
  const cs = (a, b) => { let x = 0, y = 1e-9, z = 1e-9; for (let i = 0; i < 12; i++) { x += a[i] * b[i]; y += a[i] ** 2; z += b[i] ** 2; } return x / Math.sqrt(y * z); }, bar = (a, b) => { const c = (cs(F[a].h[0], F[b].h[0]) + cs(F[a].h[1], F[b].h[1])) / 2; return c > .93 ? 1 : c > .8 ? .5 : 0; };
  const sim = (a, b, u) => { let s = 0, k = 0, d = 0; for (let i = 0; i < u && a + i < n && b + i < n; i++) { s += bar(a + i, b + i); d += F[b + i].e - F[a + i].e; k++; } return k ? [s / k, Math.abs(d / k)] : [0, 0]; }, same = (a, b, u) => { const [s, d] = sim(a, b, u); return s >= .5 && d < 5; };
  if (n < 6) return [{ a: 0, b: n, k: 0 }]; let best = null;
  for (const o of [0, 2]) { const st = []; if (o) st.push(0); for (let b = o; b < n; b += 4) st.push(b); if (st.length > 1 && n - st[st.length - 1] < 2) st.pop(); const full = st.filter(b => b >= o && b + 4 <= n); let v = 0, j = 0; full.forEach((b, i) => { if (i) v += Math.max(...full.slice(0, i).map(a => sim(a, b, 4)[0])) ** 3; }); v /= Math.max(1, full.length - 1); let je = 0, oe = 0, jn = 0, on = 0; for (let b = 1; b < n; b++) { const q = Math.abs(F[b].e - F[b - 1].e); if (st.includes(b)) { je += q; jn++; } else { oe += q; on++; } } v += .06 * Math.min(3, je / Math.max(1, jn) - oe / Math.max(1, on)) - (o ? .08 : 0); if (!best || v > best.v) best = { v, st }; }
  const seg = []; best.st.forEach((a, i) => { const b = best.st[i + 1] ?? n, p = seg[seg.length - 1]; if (p && p.ll > 2 && b - a >= 2 && same(p.la, a, Math.min(4, b - a))) { p.b = b; p.la = a; p.ll = b - a; return; } const m = seg.find(q => b - a >= 2 && q.b - q.a >= 4 && same(q.a, a, Math.min(4, b - a))); seg.push({ a, b, la: a, ll: b - a, k: m ? m.k : seg.length ? Math.max(...seg.map(q => q.k)) + 1 : 0 }); });
  return seg.map(({ a, b, k }) => ({ a, b, k, e: F.slice(a, b).reduce((x, f) => x + f.e, 0) / (b - a) }));
}
function nameSections(seg) {
  const ks = [...new Set(seg.map(s => s.k))], count = k => seg.filter(s => s.k === k).length, lvl = k => { const q = seg.filter(s => s.k === k); return q.reduce((a, s) => a + s.e, 0) / q.length; }, name = {}; if (ks.length < 2) return seg.map(() => 'Whole idea');
  const f = seg[0], intro = ks.length > 2 && count(f.k) === 1 && f.b - f.a <= 4 ? f.k : null, verse = ks.find(k => k !== intro), rest = ks.filter(k => k !== intro && k !== verse); if (intro != null) name[intro] = 'Intro'; name[verse] = 'Verse';
  const ch = rest.slice().sort((a, b) => lvl(b) + 2 * count(b) - lvl(a) - 2 * count(a))[0]; name[ch] = 'Chorus'; const l = seg[seg.length - 1]; for (const k of rest) if (k !== ch) name[k] = k === l.k && count(k) === 1 ? 'Outro' : Object.values(name).includes('Bridge') ? 'Part ' + String.fromCharCode(65 + k) : 'Bridge';
  return seg.map(s => name[s.k]);
}

// ---- the key: its chords, and where a progression tends to go next ----
const DEG = { maj: [[0,'','I'],[2,'m','ii'],[4,'m','iii'],[5,'','IV'],[7,'','V'],[9,'m','vi'],[11,'dim','vii°']], min: [[0,'m','i'],[2,'dim','ii°'],[3,'','III'],[5,'m','iv'],[7,'m','v'],[7,'','V'],[8,'','VI'],[10,'','VII']] };
const GO = { maj: { I: 'IV.9 vi.85 V.8 ii.5 iii.45', ii: 'V1 IV.5 vi.4 I.4', iii: 'vi.9 IV.9 ii.4', IV: 'V.95 I.9 ii.5 vi.5', V: 'I1 vi.8 IV.7 iii.2', vi: 'IV1 V.7 ii.6 I.5 iii.4', 'vii°': 'I1 iii.5 vi.4' }, min: { i: 'VI.9 VII.9 iv.8 III.6 v.5', 'ii°': 'V1 i.6 v.5', III: 'VII.8 VI.8 iv.6 i.5', iv: 'i.8 V.8 VII.7 VI.5', v: 'VI.8 i.8 iv.5', V: 'i1 VI.7 iv.3', VI: 'VII1 III.7 i.7 iv.5', VII: 'i1 III.7 VI.7' } };
const WHY = { I: 'comes home', i: 'comes home', V: 'builds, wants to go home', v: 'a softer pull home', IV: 'opens it up', iv: 'sinks a little', vi: 'turns it wistful', ii: 'a gentle lift', iii: 'soft and in between', III: 'brightens it', VI: 'big and wide', VII: 'pushes forward', 'vii°': 'tense', 'ii°': 'tense' };
const SPICE = { maj: [[5,'m','bittersweet, outside the key'],[10,'','a rockier step, outside the key'],[4,'','dramatic, leads to the minor'],[8,'','cinematic, outside the key']], min: [[5,'','a brighter lift, outside the key'],[1,'','dark and heavy, outside the key'],[0,'','ends it bright, outside the key']] };
const fam = q => /^(m(?!aj)|min)/.test(q) ? 'm' : /dim|m7b5/.test(q) ? 'dim' : '';
function keyChords(key, used) { return DEG[key.minor ? 'min' : 'maj'].map(([o, q, rn]) => { const root = mod(key.root + o); return { root, q, rn, used: used.some(c => c.root === root && (fam(c.q) === q || /^(5|sus)/.test(c.q))) }; }); }
function nextChords(key, used, from) {
  const md = key.minor ? 'min' : 'maj', ks = keyChords(key, used), f = from && (ks.find(c => c.root === from.root && c.q === fam(from.q)) || ks.find(c => c.root === from.root)), go = (GO[md][f?.rn] || (key.minor ? 'i1 VII.8 VI.7' : 'I1 IV.8 V.7')).split(' ').map(s => { const m = /^([iv°]+|[IV]+)(.*)$/.exec(s); return [m[1], +m[2]]; });
  const top = go.map(([rn, w]) => ({ c: ks.find(c => c.rn === rn), w })).filter(x => x.c).map(x => ({ ...x.c, w: x.w + (x.c.used ? 0 : .12) })).sort((a, b) => b.w - a.w).slice(0, 3).map(c => ({ root: c.root, q: c.q, rn: c.rn, why: WHY[c.rn], fresh: !c.used }));
  const sp = SPICE[md].map(([o, q, why]) => ({ root: mod(key.root + o), q, why, fresh: true })).filter(c => !used.some(u => u.root === c.root && fam(u.q) === c.q) && !(from && from.root === c.root)); const pick = f?.rn === 'IV' ? 0 : f?.rn === 'I' && md === 'maj' ? 1 : f?.rn === 'V' && md === 'maj' ? 3 : 0; if (sp.length) top.push(sp[pick % sp.length]); return top;
}
// "F#m7/C#" -> chord parts, or null
function parseChord(s) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)([^/\s]*)(?:\/([A-Ga-g])([#b♯♭]?))?\s*$/.exec(s); if (!m) return null;
  const pc = (l, a) => mod(SH.indexOf(l.toUpperCase()) + (/[#♯]/.test(a) ? 1 : /[b♭]/.test(a) ? -1 : 0));
  return { root: pc(m[1], m[2] || ''), q: m[3] || '', bass: m[4] ? pc(m[4], m[5] || '') : null };
}
const chordsIn = (d, sr, o, rest) => chords(d, sr, rest, o || {});
const keyOf = cs => { if (!cs.length) return null; const v = new Array(12).fill(0); for (const c of cs) for (const [i, k] of chordNotes(c).entries()) v[mod(c.root + k)] += c.d * (i ? .7 : 1); return findKey(v); };
root.Riff = { chordsIn, keyOf, capoIdeas, unbleed, cleanUp, findSections, nameSections, keyChords, nextChords, chordNotes, shape, tab, tabText, tabLines, spots, findGrid, beatAt, timeAt, division, snap, midiFile, TUNINGS, matchTuning, pitch, chords, chordName, keyName, noteName, parseChord, toMidi, hz };
})(typeof window === 'undefined' ? globalThis : window);
