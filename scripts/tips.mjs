/**
 * The pictures the brushes are made of: their tips, the paper under them, and the bristles' streaks.
 * All are drawn here from fixed scatters, so they are the same on every screen. Each is made when first needed.
 */

function scatter(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function sheet(w, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")];
}

const ease = t => t * t * (3 - (2 * t));

/** A round tip, solid out to `hard` of its radius and fading from there. */
function round(hard) {
  const [c, x] = sheet(256);
  const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  for ( let i = 0; i <= 24; i++ ) {
    const t = i / 24;
    g.addColorStop(t, `rgba(255,255,255,${t <= hard ? 1 : ease(1 - ((t - hard) / (1 - hard)))})`);
  }
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  return c;
}

const TIPS = {
  soft: () => round(0),
  hard: () => round(0.88),
  wet: () => round(0.8),
  rubber: () => round(0.82),
  chalk() {
    const [c, x] = sheet(256);
    const random = scatter(23);
    x.fillStyle = "#fff";
    for ( let i = 0; i < 1500; i++ ) {
      const a = random() * Math.PI * 2;
      const d = Math.sqrt(random()) * 118;
      x.globalAlpha = 0.15 + (random() * 0.6);
      x.beginPath();
      x.arc(128 + (Math.cos(a) * d), 128 + (Math.sin(a) * d), 1 + (random() * 5), 0, Math.PI * 2);
      x.fill();
    }
    return c;
  },
  // Upright: the slant is given when it is pressed down
  chisel() {
    const [c, x] = sheet(256);
    x.fillStyle = "#fff";
    x.beginPath();
    x.roundRect(94, 10, 68, 236, 20);
    x.fill();
    return c;
  },
  // The first paintbrush, seen end on
  bristle() {
    const size = 256;
    const [c, x] = sheet(size);
    const random = scatter(11);
    x.fillStyle = "#fff";
    for ( let i = 0; i < 90; i++ ) {
      const a = random() * Math.PI * 2;
      const d = Math.sqrt(random());
      const r = size * (0.011 + (random() * 0.039));
      x.globalAlpha = Math.min(1, 0.25 + (random() * 0.75 * (1 - ((0.85 * d) ** 3))));
      x.beginPath();
      x.arc((size / 2) + (Math.cos(a) * d * size * 0.16), (size / 2) + (Math.sin(a) * d * size * 0.45), r, 0, Math.PI * 2);
      x.fill();
    }
    return c;
  }
};

/** Paper: soft lumps and fine specks, solid where the paint doesn't take. It repeats without a seam. */
function paper(seed, low, high, fine) {
  const n = 512;
  const random = scatter(seed);
  const height = new Float32Array(n * n);
  for ( const [cells, amount] of [[48, 0.25], [128, 0.35], [256, 0.4 * fine]] ) {
    if ( !amount ) continue;
    const grid = Float32Array.from({length: cells * cells}, random);
    const at = (a, b) => grid[((b % cells) * cells) + (a % cells)];
    for ( let j = 0; j < n; j++ ) {
      const v = (j / n) * cells;
      const b = Math.floor(v);
      const q = ease(v - b);
      for ( let i = 0; i < n; i++ ) {
        const u = (i / n) * cells;
        const a = Math.floor(u);
        const p = ease(u - a);
        height[(j * n) + i] += amount * ((((at(a, b) * (1 - p)) + (at(a + 1, b) * p)) * (1 - q))
          + (((at(a, b + 1) * (1 - p)) + (at(a + 1, b + 1) * p)) * q));
      }
    }
  }
  if ( fine ) for ( let i = 0; i < height.length; i++ ) height[i] += random() * 0.25 * fine;
  const sorted = height.slice().sort();
  const lo = sorted[Math.floor(low * (height.length - 1))];
  const hi = sorted[Math.floor(high * (height.length - 1))];
  return picture(n, n, i => Math.clamp((height[i] - lo) / (hi - lo), 0, 1));
}

function picture(w, h, solid) {
  const [c, x] = sheet(w, h);
  const d = x.createImageData(w, h);
  for ( let i = 0; i < w * h; i++ ) {
    d.data[4 * i] = d.data[(4 * i) + 1] = d.data[(4 * i) + 2] = 255;
    d.data[(4 * i) + 3] = Math.round(255 * solid(i));
  }
  x.putImageData(d, 0, 0);
  return c;
}

const PAPERS = {
  rough: () => paper(31, 0.42, 0.8, 1),
  light: () => paper(37, 0.55, 1, 0.5),
  cloud: () => paper(41, 0.3, 1, 0)
};

/**
 * What a dry brush leaves, unrolled: across the brush one way, along the stroke the other. Every bristle carries its
 * own paint, which thins and skips. The brighter a spot, the longer it goes on marking as the brush dries.
 */
function streaks() {
  const w = 256;
  const h = 1024;
  const random = scatter(53);
  const wet = new Float32Array(w * h);
  const whole = max => 1 + Math.floor(random() * max);
  for ( let k = 0; k < 150; k++ ) {
    const middle = (random() * 1.9) - 0.95;
    const wide = 0.02 + ((random() ** 2) * 0.08);
    const load = 0.5 + (random() * 0.5) - ((Math.abs(middle) ** 3) * 0.3);
    // Whole numbers of waves, so the end meets the beginning
    const [slow, quick, skip, sway] = [2 + whole(8), 12 + whole(24), 40 + whole(50), 2 + whole(6)];
    const [a, b, c, d] = [random() * 7, random() * 7, random() * 7, random() * 7];
    for ( let j = 0; j < h; j++ ) {
      const t = (j / h) * Math.PI * 2;
      const paint = load + (0.22 * Math.sin((slow * t) + a)) + (0.22 * Math.sin((quick * t) + b))
        + (0.16 * Math.sin((skip * t) + d));
      const at = middle + (0.03 * Math.sin((sway * t) + c));
      const from = Math.max(0, Math.floor((((at - wide) + 1) / 2) * w));
      const to = Math.min(w - 1, Math.ceil((((at + wide) + 1) / 2) * w));
      for ( let i = from; i <= to; i++ ) {
        const off = Math.abs((((i + 0.5) / w) * 2) - 1 - at) / wide;
        if ( off >= 1 ) continue;
        const v = paint * (1 - (off ** 4));
        if ( v > wet[(j * w) + i] ) wet[(j * w) + i] = v;
      }
    }
  }
  return picture(w, h, i => Math.clamp(wet[i] / 2, 0, 1));
}

/* -------------------------------------------- */

const made = new Map();

function once(name, draw, options) {
  const old = made.get(name);
  if ( old?.valid && old.baseTexture ) return old;
  const texture = PIXI.Texture.from(draw(), options);
  made.set(name, texture);
  return texture;
}

export const tip = name => once(`tip.${name}`, TIPS[name], {mipmap: PIXI.MIPMAP_MODES.ON});

const repeating = {wrapMode: PIXI.WRAP_MODES.REPEAT, mipmap: PIXI.MIPMAP_MODES.ON};

export const paperOf = name => once(`paper.${name}`, PAPERS[name], repeating);

export const streaksOf = () => once("streaks", streaks, repeating);
