// Keep the native pointer until the drawings for the active page are ready.
const cursor = document.querySelector('.custom-cursor');
const spatula = cursor.querySelector('.cursor-spatula');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pages = document.querySelector('.pages');
let handsReady = false;
let pointerX = 0, pointerY = 0, pendingMove = null, cursorFrame = 0;
let previousScrollY = pages.scrollTop;
let releaseTimer, nextGrabAt = 0;

const scentTrail = document.querySelector('.scent-trail');
const ink = scentTrail.getContext('2d');
const sparks = Array.from({ length: 72 }, () => ({ life: 0 }));
let sprites, nextSpark = 0, scentDistance = 0;
let left = 0, topEdge = 0, right = 0, bottom = 0;

// Rasterize the two 18px drawings once. No DOM or animation objects per spark.
function makeSprite(star) {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 54;
  const ctx = stamp.getContext('2d');
  ctx.scale(3, 3);
  const halo = ctx.createRadialGradient(9, 9, 0, 9, 9, 9 * Math.SQRT2);
  halo.addColorStop(.06, '#fff9d5');
  halo.addColorStop(.08, '#fff0fb');
  halo.addColorStop(.16, '#ff7fc7bf');
  halo.addColorStop(.31, '#ff8bcd55');
  halo.addColorStop(.69, '#ff9bda00');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 18, 18);
  if (star) {
    ctx.fillStyle = '#fffde7';
    ctx.fill(new Path2D('M9 5L9.88 8.12 13 9 9.88 9.88 9 13 8.12 9.88 5 9 8.12 8.12Z'));
  }
  return stamp;
}

function sizeTrail() {
  const w = window.innerWidth, h = window.innerHeight;
  // Cap the backing store on large displays. Only repaint the trail's bounds.
  const scale = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(2100000 / (w * h)));
  scentTrail.width = Math.round(w * scale);
  scentTrail.height = Math.round(h * scale);
  ink.setTransform(scentTrail.width / w, 0, 0, scentTrail.height / h, 0, 0);
}

function clearScent() {
  if (cursorFrame) cancelAnimationFrame(cursorFrame);
  cursorFrame = scentDistance = nextSpark = 0;
  pendingMove = null;
  if (scentTrail.hidden) return;
  for (const spark of sparks) spark.life = 0;
  ink.clearRect(left, topEdge, right - left, bottom - topEdge);
  scentTrail.hidden = true;
}

function trailTo(event, now) {
  if (reducedMotion.matches || cursor.hidden || !ink) return;
  const dx = event.clientX - pointerX, dy = event.clientY - pointerY;
  const dragging = Boolean(event.buttons & 1);
  const spacing = dragging ? 4 : 8;
  scentDistance += Math.hypot(dx, dy);
  const count = Math.min(dragging ? 8 : 6, Math.floor(scentDistance / spacing));
  scentDistance %= spacing;
  if (!count) return;
  if (!sprites) sprites = [makeSprite(false), makeSprite(true)];
  if (!scentTrail.width) sizeTrail();
  if (scentTrail.hidden) scentTrail.hidden = false;
  for (let i = 0; i < count; i++) {
    const spark = sparks[nextSpark];
    nextSpark = (nextSpark + 1) % sparks.length;
    const t = (i + Math.random()) / count;
    spark.x = pointerX + dx * t;
    spark.y = pointerY + dy * t + (Math.random() - .5) * 10;
    spark.image = sprites[Math.random() < .35 ? 1 : 0];
    spark.drift = (Math.random() - .5) * 38;
    spark.rise = 16 + Math.random() * (dragging ? 61 : 43);
    spark.size = (.5 + Math.random() * .62) * (dragging ? 1.15 : 1);
    spark.start = now;
    spark.life = 620 + Math.random() * 340;
  }
}

function drawScent(now) {
  ink.clearRect(left, topEdge, right - left, bottom - topEdge);
  left = topEdge = Infinity;
  right = bottom = -Infinity;
  for (const s of sparks) {
    if (!s.life) continue;
    const age = (now - s.start) / s.life;
    if (age >= 1) {
      s.life = 0;
      continue;
    }
    // The original three phases: bloom, drift, then curl back and fade.
    let x, y, size;
    if (age < .16) {
      const t = age / .16;
      x = s.x + .32 * s.drift * t;
      y = s.y - 4 * t;
      size = .25 + (s.size - .25) * t;
      ink.globalAlpha = .25 + .75 * t;
    } else if (age < .54) {
      const t = (age - .16) / .38;
      x = s.x + s.drift * (.32 + .68 * t);
      y = s.y - 4 - (s.rise * .48 - 4) * t;
      size = s.size * (1 - .24 * t);
      ink.globalAlpha = 1 - .28 * t;
    } else {
      const t = (age - .54) / .46;
      x = s.x + s.drift * (1 - .55 * t);
      y = s.y - s.rise * (.48 + .52 * t);
      size = s.size * .76 * (1 - t) + .18 * t;
      ink.globalAlpha = .72 * (1 - t);
    }
    const r = size * 9;
    ink.drawImage(s.image, x - r, y - r, 2 * r, 2 * r);
    left = Math.min(left, x - 15);
    topEdge = Math.min(topEdge, y - 15);
    right = Math.max(right, x + 15);
    bottom = Math.max(bottom, y + 15);
  }
  if (left === Infinity) {
    left = topEdge = right = bottom = 0;
    scentTrail.hidden = true;
  }
}

function releaseGrab() {
  clearTimeout(releaseTimer);
  cursor.classList.remove('is-grabbing');
}

function updateRegion(target) {
  const inResearch = !cursor.classList.contains('is-chef') &&
    Boolean(target?.closest('.research, .project-photo, .plates'));
  if (inResearch !== cursor.classList.contains('is-marinating')) {
    cursor.classList.toggle('is-marinating', inResearch);
    if (!inResearch) releaseGrab();
  }
  return inResearch;
}

function hideCursor() {
  clearScent();
  if (cursor.hidden) return;
  releaseGrab();
  cursor.hidden = true;
  document.documentElement.classList.remove('has-custom-cursor');
}

Promise.all([...cursor.querySelectorAll('img:not(.cursor-spatula)')].map(image => image.decode()))
  .then(() => { handsReady = true; })
  .catch(() => { handsReady = false; });

function cursorReady() {
  return cursor.classList.contains('is-chef') ? spatula.complete && spatula.naturalWidth > 0 : handsReady;
}

// A fast mouse can report several points between paints. Use its latest hit
// target before writing any styles, and stop ticking once the last halo fades.
function paintCursor(now) {
  cursorFrame = 0;
  if (pendingMove) {
    const event = pendingMove;
    pendingMove = null;
    const target = event.target.hasPointerCapture?.(event.pointerId)
      ? document.elementFromPoint(event.clientX, event.clientY) : event.target;
    if (!cursorReady() || target?.closest('video')) return hideCursor();
    updateRegion(target);
    trailTo(event, now);
    pointerX = event.clientX;
    pointerY = event.clientY;
    cursor.style.translate = pointerX + 'px ' + pointerY + 'px';
    if (cursor.hidden) {
      cursor.hidden = false;
      document.documentElement.classList.add('has-custom-cursor');
    }
  }
  if (!scentTrail.hidden) drawScent(now);
  if (!scentTrail.hidden) cursorFrame = requestAnimationFrame(paintCursor);
}

document.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || !finePointer.matches) return hideCursor();
  pendingMove = event;
  if (!cursorFrame) cursorFrame = requestAnimationFrame(paintCursor);
}, { passive: true });

window.addEventListener('resize', () => {
  clearScent();
  if (scentTrail.width) scentTrail.width = 0;
});

document.documentElement.addEventListener('pointerleave', hideCursor);
document.addEventListener('pointercancel', hideCursor);
document.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse') hideCursor();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' || event.key === 'Escape') hideCursor();
});
window.addEventListener('blur', hideCursor);
// Scrolling in either direction gives one short squeeze; sustained scrolling repeats it.
pages.addEventListener('scroll', () => {
  const isScrolling = pages.scrollTop !== previousScrollY;
  previousScrollY = pages.scrollTop;
  if (cursor.hidden) return;
  const inResearch = updateRegion(document.elementFromPoint(pointerX, pointerY));
  if (!isScrolling || reducedMotion.matches) {
    releaseGrab();
    return;
  }
  if (!inResearch || performance.now() < nextGrabAt) return;
  cursor.classList.add('is-grabbing');
  nextGrabAt = performance.now() + 220;
  releaseTimer = setTimeout(releaseGrab, 100);
}, { passive: true });
reducedMotion.addEventListener('change', () => {
  releaseGrab();
  clearScent();
});
document.addEventListener('visibilitychange', hideCursor);
finePointer.addEventListener('change', hideCursor);

// The portrait follows the name in the heading, including on resize.
const chefName = document.querySelector('.chef-name');
const portrait = document.querySelector('#chef-portrait');

function closePortrait() {
  if (portrait.hidden) return;
  portrait.hidden = true;
  chefName.setAttribute('aria-expanded', 'false');
}

function showPortrait() {
  if (portrait.complete && !portrait.naturalWidth) return;
  portrait.hidden = false;
  chefName.setAttribute('aria-expanded', 'true');
}

chefName.addEventListener('pointerenter', event => {
  if (event.pointerType === 'mouse') showPortrait();
});
chefName.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') closePortrait();
});
chefName.addEventListener('focus', () => {
  if (chefName.matches(':focus-visible')) showPortrait();
});
chefName.addEventListener('click', event => {
  if (portrait.hidden || (event.detail && chefName.matches(':hover') && finePointer.matches)) showPortrait();
  else closePortrait();
});
chefName.addEventListener('blur', closePortrait);
portrait.addEventListener('error', closePortrait);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closePortrait();
});
document.addEventListener('pointerdown', event => {
  if (!portrait.hidden && !chefName.contains(event.target)) closePortrait();
});
pages.addEventListener('scroll', closePortrait, { passive: true });
window.addEventListener('blur', closePortrait);

// The menu and About share a scrolling sheet inside the stationary frame.
function showPage() {
  closePortrait();
  const target = document.getElementById(siteRoute.id);
  const project = target?.matches('.project') ? target : null;
  const returning = projectReader.show(project);
  previousScrollY = pages.scrollTop;
  const page = project ? 'project' : siteRoute.id === 'about' ? 'about' : siteRoute.id === 'menu' ? 'menu' : 'home';
  cursor.classList.toggle('is-chef', page === 'about');
  if (page === 'home' || !cursorReady()) hideCursor();
  else {
    clearScent();
    if (!cursor.hidden) updateRegion(document.elementFromPoint(pointerX, pointerY));
  }
  if (page === 'menu' && !returning) selectCourse(allWork);
  const heading = project?.querySelector('h1').textContent || (page === 'menu' ? 'Menu' : 'About Chef Lynn');
  document.title = page === 'home' ? 'From Scratch — Lynn’s Portfolio' : heading + ' — From Scratch';
  for (const link of pages.querySelectorAll('nav a')) {
    if (link.dataset.route === siteRoute.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

// The index changes the selection without changing the current page or URL.
const menu = document.querySelector('#menu');
const filters = menu.querySelector('.course-filters');
const courses = [...menu.querySelectorAll('[data-course]')];
const allWork = filters.querySelector('[data-filter="all"]');

function selectCourse(button) {
  const fullMenu = button === allWork;
  const chosen = button.dataset.filter;
  for (const filter of filters.querySelectorAll('button')) {
    filter.setAttribute('aria-pressed', String(filter === button));
  }
  for (const course of courses) {
    course.hidden = !(fullMenu || course.dataset.course === chosen);
    for (const item of course.querySelectorAll('details[open]')) item.open = false;
  }
  pages.scrollTop = 0;
  if (!fullMenu) menu.querySelector('.course:not([hidden]) details').open = true;
}

filters.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button) selectCourse(button);
});
filters.hidden = false;
pages.querySelector('nav a[data-route="menu"]').addEventListener('click', () => {
  if (siteRoute.id === 'menu') selectCourse(allWork);
});
window.addEventListener('routechange', showPage);
showPage();
