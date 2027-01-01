// Scroll is the playhead. The same position always gives the same drawing,
// whether reached by a trackpad, a wheel, a finger or a keyboard.
(() => {
  const book = document.querySelector('.story');
  const scene = book.querySelector('.kitchen');
  const cover = book.querySelector('.intro');
  const panel = book.querySelector('.cabinet');
  const fryer = book.querySelector('.fryer');
  const cook = cover.querySelector('.cook');
  const controls = cover.querySelector('.intro-top');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const heading = cover.querySelector('h1');
  const lines = [...heading.querySelectorAll('.line')];
  const food = [...cover.querySelectorAll('.morsel')];
  // Release times (three / four lines), horizontal travel, turn in degrees.
  // In the four-line layout the sauce is below the apple and falls first.
  const arcs = [
    [.045, .125,  .076,  175], // Type apple rolls out to the right
    [.085, .085, -.085, -150], // Onion layers
    [.125, .045,  .074,  142], // Sauce and eyedropper
    [.165, .165, -.066, -182]  // Bézier pasta
  ];
  let appleRoom = 0, stacked = false;
  let travel, height = 0, target = 0, progress = 0, frame = 0, last = 0;
  let keyboardEntry = false;
  const clamp = x => Math.max(0, Math.min(1, x));
  const smooth = x => x * x * (3 - 2 * x);
  const onCover = () => !book.querySelector('.pages .is-route');

  function paint(t) {
    const part = (a, b) => smooth(clamp((t - a) / (b - a)));
    const prop = (key, value) => scene.style.setProperty('--' + key, value);
    const arrived = t >= .81;
    const hide = t >= .62;
    book.classList.toggle('arrived', arrived);
    cover.hidden = hide;
    panel.inert = !arrived;
    controls.inert = cook.inert = t >= .18;
    prop('controls', 1 - part(.01, .18));
    prop('header-lift', height * .16 * part(0, .21) + 'px');
    prop('lift', height * .85 * part(0, .42) + 'px');
    prop('words', 1 - part(.14, .365));
    prop('bloom', part(.04, .38));
    prop('paper-opacity', 1 - part(.39, .655));
    prop('frame', part(.365, .645));
    prop('page-size', .955 + .045 * part(.35, .72));
    prop('rise', height * .84 * (1 - part(.37, .82)) + 'px');
    const unfold = part(.705, .90);
    prop('unfold', unfold);
    prop('pull', 4 * (1 - unfold));
    prop('signature', part(.74, .89));
    prop('corner', part(.795, .965));
    prop('corner-size', .6 + .4 * part(.795, .965));

    food.forEach((item, i) => {
      const [wideStart, stackedStart, sideways, turn] = arcs[i];
      const start = stacked ? stackedStart : wideStart;
      const p = clamp((t - start) / .48);
      const apple = i === 0;
      const y = height * (apple ? p * (.12 + .79 * p) : p * p * .91 - .058 * Math.sin(p * Math.PI));
      const sway = apple
        ? Math.min(sideways, appleRoom) * Math.sin(p * Math.PI / 2)
        : sideways * Math.sin(p * 2.4);
      item.style.setProperty('--drop', y + 'px');
      item.style.setProperty('--spin', turn * p + 'deg');
      item.style.setProperty('--sway', sway * 100 + 'vw');
      item.style.opacity = 1 - smooth(clamp((p - .79) / .21));
    });
    if (arrived && keyboardEntry) {
      keyboardEntry = false;
      fryer.focus({ preventScroll: true });
    }
  }

  function tick(now) {
    const elapsed = last ? Math.min(50, now - last) : 16;
    last = now;
    const gap = target - progress;
    // Keep fast trackpad flicks and the shortcut from skipping a spread.
    const step = Math.min(Math.abs(gap) * (1 - Math.exp(-elapsed / 115)), elapsed / 1600);
    progress = Math.abs(gap) < .001 ? target : progress + Math.sign(gap) * step;
    paint(progress);
    frame = progress === target ? 0 : requestAnimationFrame(tick);
    if (!frame) last = 0;
  }

  function track() {
    if (motion.matches || !onCover()) return;
    target = clamp(window.scrollY / travel);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  // The bundled fallback has wider italic glyphs than the Mac system face.
  function fitType() {
    if (!onCover()) return;
    const hidden = cover.hidden;
    cover.hidden = false;
    heading.style.removeProperty('--fit');
    const widest = Math.max(...lines.map(line => line.offsetWidth));
    if (widest) heading.style.setProperty('--fit', Math.min(1, heading.clientWidth * .90 / widest));
    stacked = lines[0].offsetHeight > lines[1].offsetHeight * 1.5;
    // Leave room for the rotating corners even when the fallback font is wider.
    const margin = (heading.clientWidth - lines[0].offsetWidth) / 2;
    appleRoom = Math.max(0, margin - food[0].offsetWidth * .3) / window.innerWidth;
    cover.hidden = hidden;
  }

  function layout() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    keyboardEntry = false;
    fitType();
    if (!onCover() || motion.matches) {
      // Keep the Menu and About usable even when opened from a direct link.
      paint(motion.matches ? 0 : 1);
      panel.inert = false;
      book.classList.add('arrived');
      return;
    }
    height = scene.clientHeight;
    travel = Math.max(1, book.offsetHeight - height);
    progress = target = clamp(window.scrollY / travel);
    paint(progress);
  }

  cook.addEventListener('click', event => {
    keyboardEntry = event.detail === 0;
    if (motion.matches) {
      window.scrollTo(0, scene.clientHeight / 2);
      if (keyboardEntry) fryer.focus({ preventScroll: true });
    } else {
      window.scrollTo({ top: travel, behavior: 'smooth' });
    }
  });

  // Only move the inner paper, and never push the selected title above it.
  const paper = book.querySelector('.pages');
  const menuHeader = paper.querySelector('header');
  const filters = paper.querySelector('.course-filters');
  const listings = paper.querySelector('#courses');
  for (const entry of listings.querySelectorAll('details')) {
    entry.addEventListener('toggle', () => {
      if (!entry.open || siteRoute.id !== 'menu') return;
      const row = entry.getBoundingClientRect();
      const area = paper.getBoundingClientRect();
      const sticky = getComputedStyle(filters).position === 'sticky' ? filters : menuHeader;
      const roomAbove = row.top - area.top - sticky.offsetHeight - 4;
      // Leave the same space below an open project as below the cover index.
      const foot = parseFloat(getComputedStyle(listings).paddingBottom);
      const overflow = row.bottom - area.bottom + foot;
      const distance = roomAbove < 0 ? roomAbove : Math.min(Math.max(0, overflow), roomAbove);
      if (Math.abs(distance) > 1) paper.scrollBy({ top: distance, behavior: motion.matches ? 'instant' : 'smooth' });
    });
  }

  document.fonts.ready.then(fitType);
  window.addEventListener('scroll', track, { passive: true });
  window.addEventListener('resize', layout);
  window.addEventListener('routechange', layout);
  window.addEventListener('pageshow', layout);
  motion.addEventListener('change', layout);
  layout();
})();
