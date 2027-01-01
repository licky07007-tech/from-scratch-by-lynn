"""Regenerate directory entry points for GitHub Pages from the main document."""
import re
from pathlib import Path

site = Path(__file__).resolve().parents[1]
source = (site / "index.html").read_text()
routes = set(re.findall(r'<a\b[^>]*\bdata-route="([a-z0-9-]+)"', source)) - {"home"}
assert routes == {"menu", "about", *re.findall(r'<article class="project" id="([^"]+)"', source)}
# Keep SVG fragment references local to the document, even when nested.
nested = re.sub(r'\b(href|src|poster|data-animation)="(?!#|[a-z]+:|/)(?:\./)?', r'\1="../', source)
for slug in sorted(routes):
    folder = site / slug
    folder.mkdir(exist_ok=True)
    (folder / "index.html").write_text(nested)
