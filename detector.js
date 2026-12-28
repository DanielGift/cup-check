// Finds a straight row of coloured cups in a camera frame.
// Everything here works in "as seen on screen" order, left to right.
(function (root) {
  'use strict';
  const N = 10;
  const COLORS = ['purple', 'blue', 'green', 'red'];
  // Each colour has several looks: solid plastic, the solid base of a see-through cup,
  // and its see-through sides with a wooden floor showing behind them.
  const LOOKS = { purple: [246, 278, 322], blue: [190, 217], green: [88, 125, 166], red: [357] };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  function rgbToHsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = 60 * ((g - b) / d);
      else if (mx === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
      if (h < 0) h += 360;
    }
    return [h, mx ? d / mx : 0, mx / 255];
  }

  // hue (whole degrees) -> colour number 1..4, or 0 when it is not clearly any of them.
  // `taught` holds extra hues picked from the real cups, e.g. { purple: 270 }.
  function hueTable(taught) {
    const reach = [22, 20, 24, 15], t = new Uint8Array(361);
    for (let h = 0; h <= 360; h++) {
      const ds = COLORS.map((c, i) => [Math.min(...LOOKS[c].concat(taught && taught[c] != null ? taught[c] : []).map(x => hueDist(h, x))), i]).sort((a, b) => a[0] - b[0]);
      if (ds[0][0] <= reach[ds[0][1]] && ds[1][0] - ds[0][0] >= 3) t[h] = ds[0][1] + 1;
    }
    return t;
  }

  function classify(data, w, h, table, gain = [1, 1, 1]) {
    const out = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      const r = data[p] * gain[0], g = data[p + 1] * gain[1], b = data[p + 2] * gain[2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      if (mx < 34 || d < 8) continue;
      const s = d / mx, hue = rgbToHsv(r, g, b)[0];
      // see-through purple is almost grey, but bluer than it is green, which wood and skin never are
      if (s < 0.36 && hue >= 236 && hue <= 352) { if (s >= 0.09 && b - g >= 6) out[i] = 1; continue; }
      if (d < 18) continue;
      const c = table[Math.round(hue)];
      if (c === 4 ? s >= 0.5 : c === 2 ? s >= 0.42 : c === 3 ? s >= 0.22 : s >= 0.3) out[i] = c;
    }
    return out;
  }

  // Connected areas of one colour. Pixels up to 2 apart count as joined, which bridges glare and ridges.
  function blobs(mask, w, h) {
    const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), res = [];
    const minH = h * 0.03;
    for (let s = 0; s < mask.length; s++) {
      if (!mask[s] || seen[s]) continue;
      const c = mask[s];
      let n = 0, area = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      const cols = new Map();
      stack[n++] = s; seen[s] = 1;
      while (n) {
        const p = stack[--n], x = p % w, y = (p - x) / w;
        area++;
        cols.set(x, (cols.get(x) || 0) + 1);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          const rx = dy ? 1 : 2;
          for (let dx = -rx; dx <= rx; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (!seen[q] && mask[q] === c) { seen[q] = 1; stack[n++] = q; }
          }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bh < minH || bh < 9 || bw < 5 || area < 0.4 * bw * bh) continue;
      res.push({ c, x0, x1, y0, y1, w: bw, h: bh, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, area, cols });
    }
    return res;
  }

  // The set of blobs that best forms a straight, similar-height row.
  function findRow(bs) {
    bs = bs.sort((a, b) => b.area - a.area).slice(0, 50);
    let best = null, bestScore = 0;
    const consider = (a, b) => {
      const dx = b.cx - a.cx;
      const m = a === b ? 0 : (b.cy - a.cy) / dx, mh = a === b ? 0 : (b.h - a.h) / dx;
      if (Math.abs(m) > 0.4 || Math.abs(mh) > 0.12) return;
      let score = 0; const set = [];
      for (const q of bs) {
        const eh = a.h + mh * (q.cx - a.cx), ey = a.cy + m * (q.cx - a.cx);
        if (eh <= 0 || q.h < eh * 0.68 || q.h > eh * 1.4 || Math.abs(q.cy - ey) > eh * 0.3) continue;
        const fit = 1 - Math.abs(q.cy - ey) / eh - 0.5 * Math.abs(q.h - eh) / eh;
        // cups' worth of width, weighted so that a row of big things beats specks
        score += Math.min(4, Math.max(0.5, q.w / (0.8 * q.h))) * fit * Math.sqrt(q.h);
        set.push(q);
      }
      if (score > bestScore) { bestScore = score; best = set; }
    };
    for (let i = 0; i < bs.length; i++) {
      consider(bs[i], bs[i]);
      for (let j = i + 1; j < bs.length; j++)
        if (Math.abs(bs[i].cx - bs[j].cx) > 0.5 * bs[i].h) consider(bs[i], bs[j]);
    }
    return best ? best.sort((a, b) => a.cx - b.cx) : [];
  }

  // Width/height ratio of one cup, from the whole row: every blob should be a whole number of cups wide.
  function cupRatio(row) {
    let best = 0.8, bestCost = Infinity;
    for (let r = 0.5; r <= 1.25; r += 0.01) {
      let cost = 0;
      for (const b of row) {
        const k = b.w / (r * b.h), n = Math.max(1, Math.round(k));
        cost += Math.min(0.12, ((k - n) / Math.sqrt(n)) ** 2);
      }
      cost = cost / row.length + 0.12 * (r - 0.8) ** 2;
      if (cost < bestCost) { bestCost = cost; best = r; }
    }
    return best;
  }

  function splitCups(row, w) {
    const tall = row.map(b => b.h).sort((a, b) => a - b)[row.length >> 1];
    row = row.filter(b => b.h > 0.58 * tall);       // bits of a cup, not a cup
    let r = cupRatio(row); const cups = [];
    // all cups are the same shape, so the typical piece settles it if the first guess was off
    const shape = row.flatMap(b => { const n = Math.max(1, Math.round(b.w / (r * b.h))); return new Array(n).fill(b.w / n / b.h); }).sort((a, b) => a - b);
    r = shape[shape.length >> 1];
    for (const b of row) {
      const k = b.w / (r * b.h);
      if (k < 0.62) continue;                       // mostly hidden: leave it unidentified
      const n = Math.max(1, Math.round(k)), cw = b.w / n, cuts = [b.x0];
      for (let i = 1; i < n; i++) {                 // cut where the outline is thinnest near the expected seam
        const at = b.x0 + cw * i; let bx = at, bv = Infinity;
        for (let x = Math.round(at - cw * 0.2); x <= at + cw * 0.2; x++) {
          const v = (b.cols.get(x) || 0) + Math.abs(x - at) * 0.05;
          if (v < bv) { bv = v; bx = x; }
        }
        cuts.push(bx);
      }
      cuts.push(b.x1 + 1);
      for (let i = 0; i < n; i++) {
        const x0 = cuts[i], x1 = cuts[i + 1];
        if (x0 <= 1 && x1 - x0 < 0.9 * r * b.h) continue;      // cut off by the edge of the picture
        if (x1 >= w - 1 && x1 - x0 < 0.9 * r * b.h) continue;
        if (x1 - x0 < 0.72 * r * b.h) continue;                // too thin to be a whole cup
        cups.push({ c: b.c, x: (x0 + x1) / 2, y: b.cy, w: x1 - x0, h: b.h, y0: b.y0, y1: b.y1 });
      }
    }
    // same place twice (a reflection, a logo): keep the bigger
    cups.sort((a, b) => a.x - b.x);
    for (let i = 1; i < cups.length; i++) {
      if (cups[i].x - cups[i - 1].x < 0.5 * r * cups[i].h) {
        cups.splice(cups[i].w * cups[i].h > cups[i - 1].w * cups[i - 1].h ? i - 1 : i, 1); i--;
      }
    }
    // drop far-away strays on the same line
    let groups = [[]];
    cups.forEach((q, i) => {
      if (i && q.x - cups[i - 1].x > 5.5 * r * q.h * 1.15) groups.push([]);
      groups[groups.length - 1].push(q);
    });
    return groups.sort((a, b) => b.length - a.length)[0];
  }

  // Yellowish or greenish room light hides see-through cups. When fewer than ten turn up, look again
  // with that tint taken out, and only believe it if it finds more cups.
  const CASTS = [[1, 1, 1], [0.94, 1, 1.12], [0.87, 1, 1.27], [1.04, 0.95, 1.04]];
  function detect(img, taught) {
    const table = hueTable(taught);
    let best = [];
    for (const gain of CASTS) {
      const row = findRow(blobs(classify(img.data, img.width, img.height, table, gain), img.width, img.height));
      const cups = row.length ? splitCups(row, img.width) : [];
      if (cups.length <= N && cups.length > best.length || !best.length) best = cups;
      if (best.length >= N) break;
    }
    return best;
  }

  // ---- Which of the ten places is each cup in? ----
  // `ref` is where the ten places were last known to be (or the on-screen guide, `known` false).
  // Returns an array of place numbers, or null when it could honestly be more than one answer.
  function assign(cups, ref, known, width) {
    const n = cups.length;
    if (n === N) return cups.map((_, i) => i);
    if (n < 2 || n > N) return null;
    const pitch = (ref[N - 1] - ref[0]) / (N - 1);
    const options = new Map();
    for (let i = 0; i < N; i++) for (let j = i + n - 1; j < N; j++) {
      const scale = (cups[n - 1].x - cups[0].x) / (ref[j] - ref[i]);
      if (scale < 0.5 || scale > 2) continue;
      const pos = ref.map(x => cups[0].x + (x - ref[i]) * scale), sp = pitch * scale;
      const slots = []; let err = 0, last = -1, ok = true;
      for (const q of cups) {
        let bi = -1, bd = Infinity;
        for (let k = last + 1; k < N; k++) { const d = Math.abs(pos[k] - q.x); if (d < bd) { bd = d; bi = k; } }
        if (bi < 0 || bd > 0.45 * sp) { ok = false; break; }
        slots.push(bi); last = bi; err += (bd / sp) ** 2;
      }
      if (!ok) continue;
      // a place that should be in view, with clear space for it, is fine: that is the missing cup.
      // How far the row would have to have moved since we last knew where it was:
      const mid = (pos[0] + pos[N - 1]) / 2, refMid = (ref[0] + ref[N - 1]) / 2;
      const move = Math.abs(mid - refMid) / pitch;
      const cost = 6 * err / n + move * (known ? 1 : 0.8) + 6 * Math.abs(Math.log(scale)) * (known ? 1 : 0.6);
      const key = slots.join();
      if (!options.has(key) || options.get(key).cost > cost) options.set(key, { cost, slots });
    }
    const o = [...options.values()].sort((a, b) => a.cost - b.cost);
    if (!o.length || o[0].cost > (known ? 1.2 : 0.75)) return null;
    if (o[1] && o[1].cost - o[0].cost < 0.3) return null;
    return o[0].slots;
  }

  // Keeps places steady over time, so a hand passing by does not shuffle the answer.
  class Tracker {
    constructor() { this.reset(); }
    reset() { this.ref = null; this.seenAt = -1e9; this.hist = []; }
    update(cups, width, now) {
      if (this.ref && now - this.seenAt > 2500) this.ref = null;
      const known = !!this.ref;
      const ref = this.ref || Array.from({ length: N }, (_, i) => width * (0.05 + 0.1 * i));
      const slots = assign(cups, ref, known, width);
      const frame = new Array(N).fill(0);
      if (slots) {
        slots.forEach((s, i) => { frame[s] = cups[i].c; });
        if (cups.length === N) { this.ref = cups.map(q => q.x); this.seenAt = now; }
        else if (known) {                            // follow the camera using the cups still in view
          const f = fitLine(slots.map(s => ref[s]), cups.map(q => q.x));
          this.ref = ref.map(x => f.a + f.b * x); this.seenAt = now;
        }
      }
      this.hist.push({ frame, full: cups.length === N });
      if (this.hist.length > 7) this.hist.shift();
      const need = 4;
      const places = frame.map((_, i) => {
        const v = [0, 0, 0, 0, 0];
        for (const f of this.hist) v[f.frame[i]]++;
        for (let c = 1; c <= 4; c++) if (v[c] >= need) return c;
        return 0;
      });
      const all = places.every(Boolean) && this.hist.filter(f => f.full).length >= need;
      return { places, all, slots, cups };
    }
  }
  function fitLine(xs, ys) {
    const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    let sxy = 0, sxx = 0;
    xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
    const b = sxx ? sxy / sxx : 1;
    return { a: my - b * mx, b };
  }

  // ten cups: two colours three times, two colours twice. `threes` fixes which, or null for random.
  function newOrder(threes, previous, rand = Math.random) {
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    let out;
    do {
      const t = threes || shuffle([1, 2, 3, 4]).slice(0, 2);
      out = shuffle([1, 2, 3, 4].flatMap(c => new Array(t.includes(c) ? 3 : 2).fill(c)));
    } while (previous && out.join() === previous.join());
    return out;
  }

  const api = { N, COLORS, LOOKS, detect, classify, blobs, assign, Tracker, newOrder, rgbToHsv, hueDist };
  if (typeof module !== 'undefined') module.exports = api; else root.CupDetector = api;
})(this);
