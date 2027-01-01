// Only activating the fryer plays the transition. Bookmarks, Back and About
// switch pages without playing the transition.
function setupMenuReveal() {
  const cabinet = document.querySelector('.cabinet');
  const fryer = cabinet.querySelector('.fryer');
  const sheet = cabinet.querySelector('.sheet');
  const canvas = cabinet.querySelector('.fire');
  const ctx = canvas.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!ctx) return;

  let frame, paint;
  function finish() {
    cancelAnimationFrame(frame);
    cabinet.classList.remove('is-serving', 'is-burning');
    sheet.inert = false;
    canvas.width = canvas.height = 0;
    paint = null;
  }

  fryer.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || motion.matches || cabinet.classList.contains('is-serving')) return;

    cabinet.classList.add('is-serving');
    sheet.inert = true;
    paint = makeBurn(ctx);
    const start = performance.now();
    let burning = false;

    function update(now) {
      const elapsed = now - start;
      if (siteRoute.id !== 'menu' || motion.matches || elapsed >= burnAt + burnTime) {
        finish();
        return;
      }
      // The paper is opaque before the real menu replaces the kitchen
      // beneath it. Cutting holes in this one canvas exposes live, selectable type.
      if (!burning && elapsed >= burnAt) {
        burning = true;
        cabinet.classList.add('is-burning');
      }
      paint(elapsed);
      frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
  });
  window.addEventListener('pagehide', finish);
}

const turn = Math.PI * 2;
const burnAt = 1370;
const burnTime = 1130;
const pinTravel = 260;
const spinTime = 530;

// The star and the advancing burn share a rose glow. The pins stay silver.
const flame = {
  rose: '#ff2879',
  glow: '#ff4c91',
  pin: '#c5c8d0',
  pinWarm: '#d7dae1',
  pinHot: '#eceef2',
  light: '#ffe0ed',
  char: '#301329'
};

// Fit the last ring to the diagonal, not just the shorter side. Keep the pin
// heads the same size and add more of them as the circumference grows.
function buildRings(corner) {
  const first = 149;
  const gaps = Math.max(1, Math.round((corner - first) / 118));
  return Array.from({ length: gaps + 1 }, (_, i) => {
    const radius = first + (corner - first) * i / gaps;
    return {
      radius,
      count: Math.round((radius - 30) * turn / 68),
      offset: -.10 + i * .137,
      // A similar travel distance on every ring keeps the outer pins legible.
      sweep: Math.min(turn / 4, 245 / radius),
      start: 175 + 665 * i / gaps
    };
  });
}

function ease(value) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

// A fixed, slightly asymmetric print. Randomness is stable between frames.
function fleck(i) {
  const v = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function cutStar() {
  const star = new Path2D();
  for (let i = 0; i < 52; i++) {
    const a = turn * (i + .3 * fleck(i)) / 52;
    const r = i % 2 ? 52 + 15 * fleck(i + 3) : 87 + 45 * fleck(i + 27);
    star.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  star.closePath();
  return star;
}

// Rounded head facing away from the spark, with a fine tail pointing inward.
const pin = new Path2D('M-63 0 C-47 -4 -32 -6 -21 -17 C-4 -38 29 -27 28 0 C28 26 -3 36 -20 18 C-32 6 -44 6 -63 0Z');
const star = cutStar();

function ignite(ctx, time, burn, rings, halfW, halfH) {
  if (!burn) {
    const scale = .78 * ease(time / 230) * (1 + .16 * Math.sin(time / 65) * Math.exp(-time / 460));
    ctx.save();
    ctx.scale(scale, scale);
    ctx.rotate(.12 * ease(time / 700));
    ctx.fillStyle = flame.rose;
    ctx.fill(star);
    ctx.scale(.62, .62);
    ctx.globalAlpha = 1 - .79 * ease(time / 400);
    ctx.fillStyle = flame.light;
    ctx.fill(star);
    ctx.restore();
  }

  rings.forEach(({ count, radius, start, offset, sweep }, ring) => {
    if (time < start) return;
    const parent = rings[ring - 1];
    const step = parent ? turn / parent.count : 0;
    const from = parent ? parent.front : 45;
    rings[ring].front = from + (radius - from) * ease((time - start - 18) / pinTravel);
    // Once the pins settle, only those next to the fire change colour.
    if (burn && (burn > radius + 150 || radius > burn + 110)) return;
    // Start each ring behind its final angle, then swing clockwise into place.
    // The tails trail the moving heads and straighten when the ring settles.
    const phase = ease((time - start) / spinTime);
    const rotation = sweep * (phase - 1);
    const tilt = .6 * Math.sin(Math.PI * phase);
    const parentAngle = parent
      ? parent.offset + parent.sweep * (ease((start - parent.start) / spinTime) - 1)
      : 0;
    for (let i = 0; i < count; i++) {
      const seed = i + 128 * ring;
      const progress = ease((time - start - 36 * fleck(seed)) / pinTravel);
      if (!progress) continue;
      const angle = i * turn / count + offset + .014 * (fleck(seed + 6) - .5);
      // Branch from the closest parent at launch, without switching parents mid-spin.
      const branch = parent ? (angle - sweep - parentAngle) / step : 0;
      const fork = (Math.round(branch) - branch) * step;
      const r = from + (radius - from + 10 * (fleck(seed + 2) - .5)) * progress;
      const theta = angle + rotation + fork * (1 - progress);
      const x = r * Math.cos(theta), y = r * Math.sin(theta);
      // Include the longest tail at maximum heat, even at the screen edge.
      if (Math.abs(x) > halfW + 150 || Math.abs(y) > halfH + 150) continue;
      const heat = ease((burn - r + 105) / 99);
      if (burn && !heat) continue;
      const size = (.94 + .14 * fleck(seed + 11)) * Math.sqrt(progress) * (1 + .28 * heat);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(theta + tilt);
      ctx.scale(size, size);
      ctx.globalAlpha = .33 + .45 * fleck(seed + 53);
      ctx.fillStyle = flame.pin;
      ctx.beginPath();
      ctx.moveTo(-83 - 22 * fleck(seed + 12), 1);
      ctx.lineTo(-18, -4);
      ctx.lineTo(-15, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = heat > .68 ? flame.pinHot : heat > .18 ? flame.pinWarm : flame.pin;
      ctx.fill(pin);
      ctx.restore();
    }
  });
}

// Sample the paper in fixed coordinates. Different scales of noise produce
// broad scorched bays, small nicks and a rough, fibrous edge as the hole grows.
const fibers = Float32Array.from({ length: 4096 }, (_, i) => fleck(i) * 2 - 1);
function noise(x, y) {
  const u = Math.floor(x), v = Math.floor(y);
  const dx = x - u, dy = y - v;
  const i = u + v * 67;
  return (fibers[i & 4095] * (1 - dx) + fibers[(i + 1) & 4095] * dx) * (1 - dy)
       + (fibers[(i + 67) & 4095] * (1 - dx) + fibers[(i + 68) & 4095] * dx) * dy;
}

// Make a small seamless grain tile once, rather than adding fresh noise on
// each frame. The grain stays on the paper and never reaches the menu.
function paperGrain(ctx) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 192;
  const ink = tile.getContext('2d');
  const image = ink.createImageData(tile.width, tile.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = fleck(i) > .5 ? 255 : 0;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    image.data[i + 3] = 22 * fleck(i + 1) ** 2;
  }
  ink.putImageData(image, 0, 0);
  return ctx.createPattern(tile, 'repeat');
}

function scorch(ctx, radius, time, rays, unit) {
  const edge = new Path2D();
  const embers = new Path2D();
  const sparks = new Path2D();
  const heat = ease(radius / 85);
  let lastX, lastY;
  for (const ray of rays) {
    const x = ray.x * radius, y = ray.y * radius;
    const rough = 51 * noise(x / 116, y / 116) + 27 * noise(x / 46, y / 46)
      + 15 * noise(x / 18, y / 18) + 7 * noise(x / 8, y / 8) + 4 * noise(x / 3, y / 3);
    // The ember front can pause at a fiber but never closes over the menu.
    ray.r = Math.max(ray.r, radius + heat * rough);
    const px = ray.x * ray.r, py = ray.y * ray.r;
    edge.lineTo(px, py);
    // Slow, charred sections alternate with patches that catch and brighten.
    const temperature = noise(x / 42, y / 42) + .47 * noise(x / 12, y / 12);
    if (lastX !== undefined && temperature > -.27) {
      embers.moveTo(lastX, lastY);
      embers.lineTo(px, py);
      if (temperature > .29) {
        sparks.moveTo(lastX, lastY);
        sparks.lineTo(px, py);
      }
    }
    lastX = px;
    lastY = py;
  }
  edge.closePath();

  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  ctx.fill(edge);
  ctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  function singe(path, width, color, blur, shadow) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * heat + 1;
    ctx.shadowBlur = blur * unit;
    if (blur) ctx.shadowColor = shadow;
    ctx.stroke(path);
  }
  singe(edge, 10, '#99154fad', 26, flame.glow);
  singe(edge, 5, flame.char, 0);
  singe(embers, 2.6, flame.rose, 12, flame.glow);
  singe(sparks, 1.4, flame.light, 0);
  ctx.restore();

  // Draw all sparks of a colour in a single pass.
  const dots = [new Path2D(), new Path2D(), new Path2D()];
  for (let i = 0; i < rays.length; i += 3) {
    const ray = rays[i];
    const age = (time / 360 + fleck(i + 19)) % 1;
    const r = ray.r + (fleck(i + 30) > .7 ? age * 64 : 18 * fleck(i) - 7) * heat;
    const size = (.6 + 3.2 * fleck(i + 14)) * Math.sin(age * Math.PI);
    const path = dots[i % 2 === 0 ? 0 : i % 5 === 0 ? 1 : 2];
    const px = ray.x * r, py = ray.y * r;
    path.moveTo(px + size, py);
    path.arc(px, py, size, 0, turn);
  }
  ctx.fillStyle = flame.char;
  ctx.fill(dots[0]);
  ctx.fillStyle = flame.rose;
  ctx.fill(dots[2]);
  ctx.fillStyle = flame.light;
  ctx.fill(dots[1]);
}

// Draw in units of 1/1000 of the short side, so the pattern stays circular
// and the final burn reaches all four corners even in portrait orientation.
function makeBurn(ctx) {
  const canvas = ctx.canvas;
  const grain = paperGrain(ctx);
  // Keep one opaque print for the burn. Its pixels are released with paint.
  const print = document.createElement('canvas');
  let rings, paper, printed = false;
  const rays = Array.from({ length: 720 }, (_, i) => ({
    x: Math.cos(turn * i / 720), y: Math.sin(turn * i / 720), r: 0
  }));
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 185);
  glow.addColorStop(0, '#ffdbda94');
  glow.addColorStop(1, '#ffbad900');

  return time => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    // Limit the two surfaces together to 3.2 MP on large or Retina screens.
    const density = Math.min(window.devicePixelRatio || 1, 2, 2100 / Math.max(w, h),
      Math.sqrt(1600000 / (w * h)));
    const width = Math.round(w * density), height = Math.round(h * density);
    const unit = Math.min(width, height) / 1000;
    const halfW = width / (2 * unit), halfH = height / (2 * unit);
    const corner = Math.hypot(halfW, halfH);
    if (!rings || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      printed = false;
      for (const ray of rays) ray.r = 0;
      rings = buildRings(corner);
      // Carry the kitchen's plum tones from the star out to all four corners.
      paper = ctx.createRadialGradient(0, 0, 0, 0, 0, corner);
      paper.addColorStop(0, '#c48db6');
      paper.addColorStop(.18, '#975e84');
      paper.addColorStop(.36, '#79506c');
      paper.addColorStop(.64, '#573749');
      paper.addColorStop(1, '#2c222b');
    }
    const progress = Math.max(0, (time - burnAt) / burnTime);
    const farCorner = corner + 145;
    const burn = progress * (430 + (farCorner - 430) * progress);
    if (!printed) {
      ctx.setTransform(unit, 0, 0, unit, width / 2, height / 2);
      if (time < 730) ctx.clearRect(-halfW, -halfH, halfW * 2, halfH * 2);
      ctx.globalAlpha = ease(time / 730);
      ctx.fillStyle = paper;
      ctx.fillRect(-halfW, -halfH, halfW * 2, halfH * 2);
      ctx.globalAlpha = ease(time / 150);
      ctx.fillStyle = glow;
      ctx.fillRect(-185, -185, 370, 370);
      ctx.globalAlpha = 1;
      ignite(ctx, time, 0, rings, halfW, halfH);
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = grain;
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';
      // The last ring settles exactly at burnAt. Freeze the underlying paper,
      // silver pins and grain, then redraw just the moving heat and opening.
      if (time >= burnAt) {
        print.width = width;
        print.height = height;
        const copy = print.getContext('2d', { alpha: false });
        if (copy) {
          copy.drawImage(canvas, 0, 0);
          printed = true;
        }
      }
    } else {
      ctx.drawImage(print, 0, 0);
    }
    if (burn > 0) {
      ctx.setTransform(unit, 0, 0, unit, width / 2, height / 2);
      ignite(ctx, time, burn, rings, halfW, halfH);
      scorch(ctx, burn, time, rays, unit);
      ctx.resetTransform();
    }
  };
}

setupMenuReveal();
