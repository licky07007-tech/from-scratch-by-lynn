// The same files are served at / on the custom domain and /repo/ on GitHub.
const siteRoute = (() => {
  const base = new URL('.', document.currentScript.src);
  const sections = new Map([...document.querySelectorAll('#home, #menu, #about, .project[id]')]
    .map(section => [section.id, section]));
  const localFile = base.protocol === 'file:';
  const pathFor = id => localFile ? '#' + id : new URL(id === 'home' ? '.' : id + '/', base).pathname;
  let active;

  // A history change also changes document.baseURI. Keep lazy artwork, video,
  // downloads and links anchored to the directory where they were loaded.
  for (const attr of ['src', 'href', 'poster', 'data-animation']) {
    for (const node of document.querySelectorAll('[' + attr + '^="assets/"], [' + attr + '^="../assets/"]')) {
      node.setAttribute(attr, new URL(node.getAttribute(attr), document.baseURI).href);
    }
  }
  // Standalone experiences open outside the portfolio router.
  for (const link of document.querySelectorAll('a[href^="."]:not([data-route])')) {
    const url = new URL(link.getAttribute('href'), document.baseURI);
    if (localFile && url.pathname.endsWith('/')) url.pathname += 'index.html';
    link.href = url.href;
  }
  for (const link of document.querySelectorAll('a[data-route]')) {
    link.href = pathFor(link.dataset.route);
  }

  function sync() {
    const legacy = location.hash.slice(1);
    const path = location.pathname.slice(base.pathname.length).replace(/(?:^|\/)index\.html$|\/$/, '');
    const id = sections.has(legacy) ? legacy : sections.has(path) ? path : 'home';
    if (!localFile && sections.has(legacy)) history.replaceState(null, '', pathFor(id) + location.search);
    if (active === sections.get(id)) return;
    active?.classList.remove('is-route');
    active = sections.get(id);
    active.classList.add('is-route');
    window.dispatchEvent(new Event('routechange'));
  }

  // Bubble after the fryer and project previews measure their starting frames.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-route][href]');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (active.id !== link.dataset.route) {
      history.pushState(null, '', link.href);
      sync();
    }
    if (active.id === 'home') window.scrollTo({ top: 0, behavior: 'instant' });
  });
  window.addEventListener('popstate', sync);
  window.addEventListener('hashchange', sync);
  sync();
  return { get id() { return active.id; } };
})();
