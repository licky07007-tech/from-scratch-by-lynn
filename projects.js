// Each case study has its own path and uses the menu's scroll container.
const projectReader = (() => {
  const pages = document.querySelector('.pages');
  const sheet = pages.closest('.sheet');
  const menu = pages.querySelector('#menu');
  const courses = menu.querySelector('#courses');
  const filters = menu.querySelector('.course-filters');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let origin, zoom;
  let wasReading = false;

  // Share one floating image across all rows. It sits outside the scrolling
  // list so it cannot change the scroll height or be clipped by a closed row.
  const canHover = matchMedia('(hover: hover) and (pointer: fine)');
  const peek = new Image();
  peek.alt = '';
  peek.className = 'menu-peek';
  peek.hidden = true;
  peek.decoding = 'async';
  sheet.append(peek);
  let hovered;

  function clearPeek() {
    hovered = null;
    peek.hidden = true;
  }

  function showPeek() {
    const entry = hovered;
    if (!entry || entry.open || !menu.matches('.is-route') || !canHover.matches || !entry.matches(':hover')) {
      if (!peek.hidden) peek.hidden = true;
      return;
    }
    const link = entry.querySelector('.preview-photo');
    const cover = link.querySelector('img');
    if (peek.src !== cover.src) {
      peek.hidden = true;
      peek.dataset.project = link.dataset.route;
      peek.src = cover.src;
    }
    if (!peek.complete || !peek.naturalWidth) return;

    // Only measure on entry, toggle or scroll end, never on mousemove.
    const frame = pages.getBoundingClientRect();
    const row = entry.querySelector('summary').getBoundingClientRect();
    const group = entry.closest('.course');
    const heading = group.querySelector('h2').getBoundingClientRect();
    const header = pages.querySelector('header').getBoundingClientRect();
    const groupBottom = group.getBoundingClientRect().bottom;
    // Use the common blank space across adjacent lines so short names like
    // Min never pull the print over a longer name in the row above.
    let start = row.left, end = row.right;
    for (const summary of group.querySelectorAll('summary')) {
      const dots = summary.querySelector('.dots').getBoundingClientRect();
      if (dots.width) {
        start = Math.max(start, dots.left);
        end = Math.min(end, dots.right);
      } else {
        // On narrow screens, the category sits underneath the title.
        const name = summary.querySelector('.project-title').getBoundingClientRect();
        const type = summary.querySelector('.type').getBoundingClientRect();
        start = Math.max(start, name.right + 10, type.right + 10);
        end = Math.min(end, summary.querySelector('.expand').getBoundingClientRect().left - 10);
      }
    }

    const inGap = end - start >= 68;
    const ratio = link.dataset.route === 'xg' ? 1670 / 1228 : peek.naturalWidth / peek.naturalHeight;
    const height = Math.min(142, frame.height * .165, (inGap ? end - start : row.width * .36) / ratio);
    const width = height * ratio;
    const x = inGap ? (start + end) / 2 : row.right - width / 2 - 8;
    let y = row.top + row.height / 2;
    if (!inGap) {
      y = row.bottom + height + 10 < frame.bottom
        ? row.bottom + height / 2 + 7 : row.top - height / 2 - 7;
    }
    const top = Math.max(frame.top, header.bottom, heading.bottom) + 6;
    const bottom = Math.min(groupBottom + 10, frame.bottom - 6);
    y = Math.min(Math.max(y, top + height / 2), bottom - height / 2);
    peek.style.width = width + 'px';
    peek.style.left = x - frame.left + 'px';
    peek.style.top = y - frame.top + 'px';
    peek.hidden = false;
  }
  peek.addEventListener('load', showPeek);
  pages.addEventListener('scroll', () => {
    if (!peek.hidden) peek.hidden = true;
  }, { passive: true });
  pages.addEventListener('scrollend', showPeek);
  window.addEventListener('resize', showPeek);
  window.addEventListener('blur', clearPeek);
  document.addEventListener('visibilitychange', clearPeek);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') clearPeek();
  });
  canHover.addEventListener('change', clearPeek);

  for (const entry of courses.querySelectorAll('details')) {
    const summary = entry.querySelector('summary');
    summary.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || !canHover.matches) return;
      hovered = entry;
      showPeek();
    });
    summary.addEventListener('pointerleave', clearPeek);
    const title = entry.querySelector('.project-title');
    const link = entry.querySelector('.preview-photo');
    function setTitle() {
      if (entry.open) {
        title.href = link.href;
        title.dataset.route = link.dataset.route;
        // Warm only the selected project's large image.
        const photo = document.getElementById(link.dataset.route).querySelector('.project-photo');
        if (photo instanceof HTMLImageElement) photo.loading = 'eager';
      } else {
        title.removeAttribute('href');
        delete title.dataset.route;
      }
    }
    entry.addEventListener('toggle', () => {
      setTitle();
      if (hovered === entry) showPeek();
      if (!entry.open || siteRoute.id !== 'menu') return;
      const frame = pages.getBoundingClientRect();
      const row = entry.getBoundingClientRect();
      const space = frame.bottom - pages.querySelector('header').getBoundingClientRect().bottom;
      if (link.dataset.route === 'min' && row.bottom > frame.bottom) {
        // On narrow screens the caption may extend below the fold. Keep the
        // complete print and its title together, clear of the sticky filters.
        entry.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'instant' : 'smooth' });
      } else if (row.bottom > frame.bottom && row.height < space) {
        pages.scrollBy({ top: row.bottom - frame.bottom, behavior: reduced.matches ? 'instant' : 'smooth' });
      }
    });
    setTitle();
  }

  // Measure before navigation hides the open menu.
  menu.addEventListener('click', event => {
    const link = event.target.closest('a[data-route][href]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    const viewport = pages.getBoundingClientRect();
    const thumbnail = link.closest('details').querySelector('.preview-photo img');
    origin = {
      route: link.dataset.route, link, scroll: pages.scrollTop,
      photo: thumbnail.getBoundingClientRect(),
      listY: courses.getBoundingClientRect().top - viewport.top,
      filtersY: filters.getBoundingClientRect().top - viewport.top,
      fresh: true
    };
  });

  function finish() {
    if (!zoom) return;
    zoom.cancel();
    zoom = null;
    sheet.classList.remove('is-opening');
    menu.inert = false;
    for (const key of ['--list-offset', '--list-y', '--filters-y']) menu.style.removeProperty(key);
  }

  function openPhoto(project) {
    const from = origin.photo;
    const image = project.querySelector('.project-photo');
    const to = image.getBoundingClientRect();
    if (reduced.matches || !image.animate || !from.width || !to.width) return;
    const x = from.x - to.x;
    const y = from.y - to.y;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    menu.inert = true;
    menu.style.setProperty('--list-offset', -origin.scroll + 'px');
    menu.style.setProperty('--list-y', origin.listY + 'px');
    menu.style.setProperty('--filters-y', origin.filtersY + 'px');
    sheet.classList.add('is-opening');
    zoom = image.animate([
      { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + sx + ',' + sy + ')' },
      { transform: 'none' }
    ], { duration: 760, easing: 'cubic-bezier(.45,.015,.13,1)' });
    zoom.onfinish = finish;
  }

  // Native controls handle seeking, volume and full screen. The text control
  // beside the film follows playback started from either place.
  const film = pages.querySelector('#anatomy-film');
  const playFilm = pages.querySelector('#film-toggle');
  function filmState() {
    playFilm.textContent = film.ended ? 'Replay film' : film.paused ? 'Play film' : 'Pause film';
  }
  for (const event of ['play', 'pause', 'ended']) film.addEventListener(event, filmState);
  function filmUnavailable() {
    playFilm.hidden = true;
    pages.querySelector('#film-fallback').hidden = false;
  }
  film.addEventListener('error', filmUnavailable);
  playFilm.addEventListener('click', async () => {
    if (!film.paused) return film.pause();
    try {
      await film.play();
    } catch (error) {
      if (error.name !== 'AbortError') filmUnavailable();
    }
  });
  window.addEventListener('pagehide', () => film.pause());

  // Keep the still print when motion is reduced or this project is closed.
  const motion = pages.querySelector('#xg-motion');
  const print = motion.getAttribute('src');
  const motionButton = pages.querySelector('#motion-toggle');
  function animatePoster(active) {
    const source = active ? motion.dataset.animation : print;
    if (motion.getAttribute('src') !== source) motion.src = source;
    motionButton.textContent = active ? 'Show still poster' : 'Play animation';
  }
  motionButton.addEventListener('click', () => animatePoster(motion.getAttribute('src') === print));
  pages.querySelector('#show-motion').addEventListener('click', () => {
    const section = motion.closest('.motion-pair');
    motionButton.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'instant' : 'smooth' });
  });
  reduced.addEventListener('change', () => animatePoster(!reduced.matches && siteRoute.id === 'xg'));

  function show(project) {
    clearPeek();
    finish();
    if (!project?.contains(film)) film.pause();
    animatePoster(project?.contains(motion) && !reduced.matches);
    const returning = !project && siteRoute.id === 'menu' && wasReading && origin;
    wasReading = Boolean(project);
    pages.scrollTop = returning ? origin.scroll : 0;
    if (returning) {
      origin.link.focus({ preventScroll: true });
      // A different breakpoint may have moved the selected row while reading.
      const rect = origin.link.getBoundingClientRect();
      const frame = pages.getBoundingClientRect();
      if (rect.bottom < frame.top || rect.top > frame.bottom) {
        origin.link.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    } else if (project) {
      project.querySelector('h1').focus({ preventScroll: true });
      if (origin?.fresh && origin.route === siteRoute.id) {
        origin.fresh = false;
        openPhoto(project);
      } else if (origin?.route !== siteRoute.id) origin = null;
    } else {
      origin = null;
    }
    return Boolean(returning);
  }

  // No wheel interception. Scroll and touch work even while the cover is moving.
  pages.addEventListener('click', event => {
    const button = event.target.closest('.to-top');
    if (!button) return;
    const project = button.closest('.project');
    project.querySelector('h1').focus({ preventScroll: true });
    project.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'instant' : 'smooth' });
  });
  window.addEventListener('resize', finish);
  window.addEventListener('pagehide', finish);
  reduced.addEventListener('change', finish);
  return { show };
})();
