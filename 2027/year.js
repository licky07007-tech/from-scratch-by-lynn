(() => {
  'use strict';
  const separation=54**2;
  const distance=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
  const color=group=>group.rgb.map(Math.round);

  // Nearby shades vote together, but unrelated hues never average into grey.
  function add(groups,rgb,weight) {
    let closest=separation,match;
    for(const group of groups) {
      const d=distance(group.rgb,rgb);
      if(d<closest) {closest=d;match=group;}
    }
    if(!match) {
      groups.push({rgb:[...rgb],weight});
      return;
    }
    match.weight+=weight;
    for(let i=0;i<3;i++) match.rgb[i]+=(rgb[i]-match.rgb[i])*weight/match.weight;
  }

  function dominant(data) {
    const groups=[];
    for(let i=0;i+3<data.length;i+=4) {
      const alpha=data[i+3];
      if(alpha) add(groups,[data[i],data[i+1],data[i+2]],alpha);
    }
    let best,score=0;
    for(const group of groups) {
      // Give a colourful subject a chance against a neutral background.
      // Cap this bonus so a few vivid pixels cannot overwhelm the photo.
      const chroma=Math.max(...group.rgb)-Math.min(...group.rgb);
      const votes=group.weight*(1+5*Math.min(1,chroma/120));
      if(votes>score) {best=group;score=votes;}
    }
    return best?color(best):null;
  }

  function combine(colors) {
    const groups=[];
    for(const rgb of colors) if(rgb) add(groups,rgb,1);
    // Start with the most frequent shade, then favour distinct accents.
    const chosen=[];
    while(chosen.length<3) {
      let best,score=0;
      for(const group of groups) {
        const gap=chosen.length?Math.min(...chosen.map(g=>distance(g.rgb,group.rgb))):1;
        if(chosen.length && gap<separation) continue;
        if(gap*group.weight>score) {best=group;score=gap*group.weight;}
      }
      if(!best) break;
      chosen.push(best);
    }
    // Restore upload order for the vertical gradient.
    return groups.filter(g=>chosen.includes(g)).map(color);
  }

  const api={dominant,combine};
  if(typeof module!=='undefined') module.exports=api;
  else window.YearPalette=api;
})();

;
(() => {
  'use strict';

  const storeName = 'months';
  const memories = new Map();
  let database = null;
  let queue;

  function disconnect() {
    if (database) database.close();
    database = null;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open('turn-the-year-memories', 1);
      let abandoned = false;
      const timeout = setTimeout(fail, 5000);
      function fail() {
        abandoned = true;
        clearTimeout(timeout);
        reject(new Error('Local storage unavailable'));
      }
      request.onerror = request.onblocked = fail;
      request.onupgradeneeded = () => {
        request.result.createObjectStore(storeName, { keyPath: 'index' });
      };
      request.onsuccess = () => {
        clearTimeout(timeout);
        if (abandoned) request.result.close();
        else resolve(request.result);
      };
    });
  }

  async function connect() {
    if (database) return;
    database = await openDatabase();
    database.onclose = database.onversionchange = disconnect;
  }

  // A write may still fail after the individual request succeeds.
  function transact(mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function initialize() {
    try {
      await connect();
      const rows = await transact('readonly', store => store.getAll());
      // Earlier entries stored a single URL. Upgrade only the month being edited.
      for (const { index, urls, url, note, location, collage, swatches } of rows) {
        memories.set(index, {
          urls: urls ?? (url ? [url] : []),
          note: note ?? '',
          location: location ?? '',
          collage: collage ?? null,
          swatches
        });
      }
    } catch {
      disconnect();
    }
  }

  // Keep edits in order, even if decoding the previous photo takes a while.
  function enqueue(operation) {
    const result = (queue || initialize()).then(operation);
    queue = result.catch(() => {});
    return result;
  }

  function hasTransparency(context, width, height) {
    const { data } = context.getImageData(0, 0, width, height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
    return false;
  }

  // Reuse the image decoded for saving and only read back the small sample.
  function sample(image) {
    const tile = document.createElement('canvas');
    try {
      tile.width = tile.height = 48;
      const context = tile.getContext('2d');
      context.drawImage(image, 0, 0, 48, 48);
      return window.YearPalette.dominant(context.getImageData(0, 0, 48, 48).data);
    } catch {
      // A missing tint should never prevent the photo from being saved.
      return null;
    } finally {
      tile.width = tile.height = 0;
    }
  }

  function loadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not read this photo. Try a JPEG or PNG.'));
      image.src = source;
    });
  }

  // Read older photos lazily without rewriting the album or double-counting copies.
  async function palette(index) {
    const entry = memories.get(index);
    if (!entry?.urls.length) return [];
    const swatches = entry.swatches ??= [];
    const unique = new Map();
    for (const [i, url] of entry.urls.entries()) {
      if (!unique.has(url)) {
        const color = swatches[i] === undefined
          ? await loadImage(url).then(sample, () => null) : swatches[i];
        if (memories.get(index) !== entry) return null;
        unique.set(url, color);
      }
      swatches[i] = unique.get(url);
    }
    return window.YearPalette.combine([...unique.values()]);
  }

  async function compress(file) {
    const source = URL.createObjectURL(file);
    const canvas = document.createElement('canvas');
    try {
      const image = await loadImage(source);
      const { naturalWidth: width, naturalHeight: height } = image;
      const scale = Math.min(1, 1920 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const transparent = file.type !== 'image/jpeg' && hasTransparency(context, canvas.width, canvas.height);
      // Canvas falls back to PNG on browsers without WebP encoding.
      const url = canvas.toDataURL(transparent ? 'image/webp' : 'image/jpeg', 0.86);
      if (url === 'data:,') throw new Error('Could not resize this photo.');
      return { url, color: sample(image), aspect: width / height };
    } finally {
      URL.revokeObjectURL(source);
      canvas.width = canvas.height = 0;
    }
  }

  function copyEntry({ urls, note, location, collage }) {
    return { urls: urls.slice(), note, location, collage: structuredClone(collage) };
  }

  async function preparePhotos(sources, previous, collage) {
    if (sources == null) return { urls: previous.urls, swatches: previous.swatches };
    if (!Array.isArray(sources)) throw new TypeError('Expected a list of photos.');
    const urls = [];
    const swatches = [];
    const copies = new Map();
    // Finish decoding and releasing one image before starting the next.
    for (const source of sources) {
      // Quick save can bypass the workbench, where thumbnails normally supply this.
      const piece = collage?.pieces?.[urls.length];
      if (typeof source === 'string') {
        const index = previous.urls.indexOf(source);
        if (index < 0) throw new Error('This photo is no longer in this month.');
        urls.push(source);
        swatches.push(previous.swatches?.[index]);
        if (piece?.aspect === 0) {
          const image = await loadImage(source);
          piece.aspect = image.naturalWidth / image.naturalHeight;
        }
      } else {
        try {
          if (!copies.has(source)) copies.set(source, await compress(source));
          const { url, color, aspect } = copies.get(source);
          if (piece?.aspect === 0) piece.aspect = aspect;
          urls.push(url);
          swatches.push(color);
        } catch (error) {
          throw new Error('Photo ' + (urls.length + 1) + ' — ' + error.message, { cause: error });
        }
      }
    }
    return { urls, swatches };
  }

  async function edit(index, change, { temporary = false } = {}) {
    if (!Number.isInteger(index) || index < 0 || index > 11) {
      throw new RangeError('Month must be an integer from 0 to 11.');
    }
    let entry;
    if (change) {
      const previous = memories.get(index);
      const { sources, note, location = previous?.location } = change;
      let { collage } = change;
      const { urls, swatches } = await preparePhotos(sources, previous ?? { urls: [] }, collage);
      if (collage === undefined) {
        // Pieces refer to photos by position. Reordering can change every association.
        const samePhotos = previous && urls.length === previous.urls.length &&
          urls.every((url, i) => url === previous.urls[i]);
        collage = samePhotos ? previous.collage : null;
      }
      entry = { urls, note: String(note ?? ''), location: String(location ?? ''), collage };
      if (swatches?.length) entry.swatches = swatches;
    }
    // Keep the previous month intact on failure. A retry can still refer to
    // its photos, and a temporary preview always requires an explicit choice.
    if (!temporary) {
      try {
        await connect();
        await transact('readwrite', store => entry
          ? store.put({ index, ...entry })
          : store.delete(index));
      } catch (cause) {
        if (cause?.name !== 'QuotaExceededError') disconnect();
        const message = cause?.name === 'QuotaExceededError'
          ? 'Not saved. Free up some space or use fewer photos, then try again.'
          : 'Not saved. Allow site storage in this browser and try again.';
        const error = new Error(message, { cause });
        error.name = 'StorageError';
        throw error;
      }
    }
    if (entry) memories.set(index, entry);
    else memories.delete(index);
    if (entry) return copyEntry(entry);
  }

  window.YearMemories = {
    palette,
    get persistent() { return database !== null; },
    load: () => enqueue(() => new Map(Array.from(memories, ([i, value]) => [i, copyEntry(value)]))),
    save(index, sources, note, location, collage, options) {
      const photos = Array.isArray(sources) ? sources.slice() : sources;
      const snapshot = structuredClone(collage);
      return enqueue(() => edit(index, { sources: photos, note, location, collage: snapshot }, options));
    },
    remove: index => enqueue(() => edit(index))
  };
})();

;
(() => {
  'use strict';

  // Learn background colours that recur on different sides. A shirt touching
  // just the bottom of a portrait shouldn't seed a flood across the subject.
  function background(data, width, height) {
    function distance(a, b) {
      const r = data[a] - data[b];
      const g = data[a + 1] - data[b + 1];
      const blue = data[a + 2] - data[b + 2];
      return (r * r + g * g + blue * blue) / 3;
    }
    const samples = [];
    const variation = [];
    function side(start, step, size, edge) {
      for (let i = 0; i < size; i += Math.ceil(size / 48)) {
        const offset = 4 * (start + i * step);
        samples.push({ offset, edge });
        if (i) variation.push(distance(offset, offset - 4 * step));
      }
    }
    side(0, 1, width, 0);
    side(width * (height - 1), 1, width, 1);
    side(0, width, height, 2);
    side(width - 1, width, height, 3);
    variation.sort((a, b) => a - b);
    const noise = variation[Math.floor(variation.length * 0.75)];
    const tolerance = Math.max(13 ** 2, Math.min(45 ** 2, noise * 2));
    const palette = [];
    for (const { offset, edge } of samples) {
      if (palette.some(other => distance(offset, other) < tolerance / 4)) continue;
      if (samples.some(s => s.edge !== edge && distance(offset, s.offset) <= tolerance)) {
        palette.push(offset);
      }
    }
    return (pixel, from) => {
      // Cross gradual changes in light, but stop at a colour boundary.
      if (from !== undefined) {
        const change = distance(pixel, from);
        if (change <= 5 ** 2) return true;
        if (change > tolerance * 4) return false;
      }
      for (const offset of palette) {
        if (distance(pixel, offset) <= tolerance) return true;
      }
      return false;
    };
  }

  // Padded rows let the flood, component labelling and contour walk use the
  // same neighbour offsets even when a cutout touches the image boundary.
  function foreground(data, width, height, stride, queue, steps) {
    const mask = new Int32Array(stride * (height + 2));
    let transparent = 0;
    let peak = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 32) transparent++;
      peak = Math.max(peak, data[i]);
    }
    if (peak < 32) return mask;
    const useAlpha = transparent > width * height * 0.01;
    const backdrop = useAlpha ? null : background(data, width, height);
    let tail = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y + 1) * stride + x + 1;
        const i = (y * width + x) * 4;
        if (useAlpha) mask[p] = Number(data[i + 3] >= peak * 0.5);
        else if ((!x || !y || x === width - 1 || y === height - 1) && backdrop(i)) {
          queue[tail++] = p;
        } else mask[p] = 1;
      }
    }
    if (useAlpha) return mask;
    const offset = p => 4 * (p - 2 * Math.floor(p / stride) - width - 1);
    for (let head = 0; head < tail; head++) {
      const p = queue[head];
      const from = offset(p);
      for (const step of steps) {
        const q = p + step;
        if (mask[q] && backdrop(offset(q), from)) {
          mask[q] = 0;
          queue[tail++] = q;
        }
      }
    }
    // Remove isolated noise and close one-pixel cracks before finding blobs.
    const clean = mask.slice();
    for (let p = stride + 1; p < mask.length - stride - 1; p++) {
      if (p % stride === 0 || p % stride === stride - 1) continue;
      let votes = 0;
      for (let k = p - stride; k <= p + stride; k += stride) {
        votes += mask[k - 1] + mask[k] + mask[k + 1];
      }
      clean[p] = Number(votes >= 5);
    }
    return clean;
  }

  function subject(mask, width, height, stride, queue, steps) {
    let best = 0;
    let score = 0;
    for (let start = stride + 1; start < mask.length; start++) {
      if (mask[start] !== 1) continue;
      mask[start] = start;
      queue[0] = start;
      let tail = 1;
      let weight = 0;
      for (let head = 0; head < tail; head++) {
        const p = queue[head];
        const x = (p % stride - 0.5) / width - 0.5;
        const y = (Math.floor(p / stride) - 0.5) / height - 0.5;
        weight += 1 - 1.6 * (x * x + y * y);
        for (const step of steps) {
          const q = p + step;
          if (mask[q] === 1) {
            mask[q] = start;
            queue[tail++] = q;
          }
        }
      }
      if (tail >= Math.max(6, width * height * 0.003) && weight > score) {
        best = start;
        score = weight;
      }
    }
    return best;
  }

  // Walk the outer cell edges clockwise with the subject on our right.
  // Starting at the first occupied cell skips all interior holes.
  function outline(mask, start, stride, steps) {
    const right = [0, -1, -stride - 1, -stride];
    const ring = [];
    let p = start;
    let direction = 0;
    do {
      ring.push([p % stride - 1, Math.floor(p / stride) - 1]);
      p += steps[direction];
      const left = (direction + 3) % 4;
      if (mask[p + right[left]] === start) direction = left;
      else if (mask[p + right[direction]] !== start) direction = (direction + 1) % 4;
    } while (p !== start);
    const n = ring.length;
    return ring.map(([x, y], i) => {
      const a = ring[(i + n - 2) % n], b = ring[(i + n - 1) % n];
      const c = ring[(i + 1) % n], d = ring[(i + 2) % n];
      return [(a[0] + 4 * b[0] + 6 * x + 4 * c[0] + d[0]) / 16,
              (a[1] + 4 * b[1] + 6 * y + 4 * c[1] + d[1]) / 16];
    });
  }

  // Iterative Douglas–Peucker on a closed ring, in source pixel units.
  function simplify(ring, tolerance) {
    const result = [];
    const pending = [[0, ring.length]];
    while (pending.length) {
      const [lo, hi] = pending.pop();
      const [x, y] = ring[lo];
      const [endX, endY] = ring[hi % ring.length];
      const dx = endX - x, dy = endY - y;
      const length2 = dx * dx + dy * dy;
      let max = tolerance * tolerance;
      let split;
      for (let i = lo + 1; i < hi; i++) {
        const vx = ring[i][0] - x, vy = ring[i][1] - y;
        const t = length2 ? Math.max(0, Math.min(1, (vx * dx + vy * dy) / length2)) : 0;
        const error = (vx - t * dx) ** 2 + (vy - t * dy) ** 2;
        if (error > max) {
          max = error;
          split = i;
        }
      }
      if (split) pending.push([split, hi], [lo, split]);
      else result.push(ring[lo]);
    }
    return result;
  }

  function trace(imageData) {
    const { width, height, data } = imageData || {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3 ||
        data?.length !== 4 * width * height) return [];
    const stride = width + 2;
    const steps = [1, stride, -1, -stride];
    const queue = new Int32Array(width * height);
    const mask = foreground(data, width, height, stride, queue, steps);
    const start = subject(mask, width, height, stride, queue, steps);
    if (!start) return [];
    const ring = outline(mask, start, stride, steps);
    let tolerance = Math.max(0.48, Math.max(width, height) / 250);
    let points;
    do {
      points = simplify(ring, tolerance);
      tolerance *= 1.5;
    } while (points.length > 240);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      const [a, b] = points[(i + 1) % points.length];
      area += x * b - y * a;
    }
    if (area <= 0 || area > 2 * width * height * 0.95) return [];
    return points.map(([x, y]) => [x / width, y / height]);
  }

  if (typeof window !== 'undefined') window.YearCutout = { trace };
  if (typeof module !== 'undefined') module.exports = { trace };
})();

;
(() => {
  'use strict';
  // The same geometry is used in the workbench, the thumbnail and the moving paper blind.
  const svg=(parent,name,attrs)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
    parent.appendChild(el);
    return el;
  };
  function cell(i,n,layout) {
    const cols=layout==='strip'?1:n<=6?Math.min(2,n):Math.ceil(Math.sqrt(n));
    const row=Math.floor(i/cols), rows=Math.ceil(n/cols);
    const columns=Math.min(cols,n-row*cols);
    return {x:i%cols/columns,y:row/rows,w:1/columns,h:1/rows};
  }
  function piece(i,n) {
    const box=cell(i,n,'grid');
    // Start upright with a little space around the photos for later adjustments.
    let x=.05+.9*(box.x+box.w/2),y=.05+.9*(box.y+box.h/2);
    if(n===2) {x=i?.63:.37;y=i?.67:.33;}
    return {x,y,z:i,angle:0,scale:1,
      size:n===1?.9:n===2?.55:.88/Math.ceil(Math.sqrt(n)),aspect:0,
      mode:'photo',color:'#eb5170',points:[]};
  }
  function fit(area,ratio) {
    if(!ratio) return area;
    const width=Math.min(area.width,area.height*ratio), height=width/ratio;
    return {x:area.x+(area.width-width)/2, y:area.y+(area.height-height)/2,width,height};
  }
  function bounds(points) {
    let left=1,top=1,right=0,bottom=0;
    for(const [x,y] of points) {
      left=Math.min(left,x);top=Math.min(top,y);
      right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
    return {left,top,w:right-left,h:bottom-top};
  }
  let serial=0;
  function clip(parent,shape,attrs) {
    const id='cut-'+(++serial);
    svg(svg(parent,'clipPath',{id}),shape,attrs);
    return 'url(#'+id+')';
  }
  function render(parent,urls,spec,area,selected=-1) {
    const layout=spec?.layout||'strip', free=layout==='free';
    const {x,y,width,height}=free?fit(area,spec.ratio):area;
    const paper=svg(parent,'g',{transform:'translate('+x+' '+y+')'});
    const frame={x:0,y:0,width,height};
    const group=svg(paper,'g',{'clip-path':clip(paper,'rect',frame)});
    const layers=[];
    const order=urls.map((_,i)=>i);
    if(free) order.sort((a,b)=>spec.pieces[a].z-spec.pieces[b].z);
    let controls;
    for(const i of order) {
      const p=spec?.pieces[i], box=cell(i,urls.length,layout);
      const shape=p && p.mode!=='photo' && p.points?.length>=3;
      const layer=svg(group,'g',{'data-piece':i});
      let w=box.w*width, h=box.h*height;
      const cx=(box.x+box.w/2)*width,cy=(box.y+box.h/2)*height;
      if(!free) {
        svg(layer,'rect',{x:-w/2,y:-h/2,width:w,height:h,fill:'transparent'});
      }
      if(!free&&!shape) {
        // A small bleed underneath the next cell prevents light seams at fractional zoom.
        svg(layer,'image',{x:-w/2,y:-h/2,width:w+(box.x+box.w<.9999?1.25:0),
          height:h+(box.y+box.h<.9999?1.25:0),href:urls[i],overflow:'hidden',
          preserveAspectRatio:urls.length===1?'xMidYMid meet':'xMidYMid slice'});
      } else {
        const b=shape?bounds(p.points):{left:0,top:0,w:1,h:1};
        const aspect=p.aspect||1;
        const factor=free?Math.min(width*p.size/(aspect*b.w),height*p.size/b.h)
          :Math.min(w/(aspect*b.w),h/b.h)*.92;
        const iw=aspect*factor,ih=factor;
        if(free) {w=b.w*iw;h=b.h*ih;}
        const ix=-(b.left+b.w/2)*iw,iy=-(b.top+b.h/2)*ih;
        const d=shape?'M'+p.points.map(([a,b])=>(ix+a*iw).toFixed(3)+' '+(iy+b*ih).toFixed(3)).join('L')+'Z':'';
        if(shape && (p.mode==='fill'||p.mode==='outline')) {
          const outline=p.mode==='outline';
          svg(layer,'path',{d,fill:outline?'none':p.color,stroke:outline?p.color:'none',
            'stroke-width':Math.min(width,height)*.007,'stroke-linejoin':'round','pointer-events':'all'});
        } else {
          const img=svg(layer,'image',{x:ix,y:iy,width:iw,height:ih,href:urls[i],preserveAspectRatio:'xMidYMid meet'});
          if(shape) img.setAttribute('clip-path',clip(layer,'path',{d}));
        }
      }
      let selection;
      if(selected===i) {
        selection=svg(group,'g',{'pointer-events':'none',class:'selection'});
        controls=selection;
        const pad=free?0:1;
        for(const color of ['#fffaf2','#332e2b']) {
          svg(selection,'rect',{x:-w/2+pad,y:-h/2+pad,width:Math.max(0,w-2*pad),height:Math.max(0,h-2*pad),
            fill:'none',stroke:color,'stroke-width':1.6,'vector-effect':'non-scaling-stroke',
            'stroke-dasharray':color==='#332e2b'?'5 4':'none'});
        }
        if(free) {
          const handle=svg(selection,'g',{'data-resize':i,transform:'translate('+w/2+' '+h/2+')','pointer-events':'all'});
          svg(handle,'circle',{r:9,fill:'transparent'});
          svg(handle,'circle',{r:4.6,fill:'#fff9f0',stroke:'#494341','stroke-width':1});
          svg(handle,'path',{d:'M-2 2L2 -2M-2 -.4V2H.4M-.4 -2H2V.4',stroke:'#494341',fill:'none','stroke-width':.8});
        }
      }
      function position(){
        const transform=free?'translate('+p.x*width+' '+p.y*height+') rotate('+p.angle+') scale('+p.scale+')':'translate('+cx+' '+cy+')';
        layer.setAttribute('transform',transform);
        if(selection) {
          selection.setAttribute('transform',transform);
          if(free) selection.lastChild.setAttribute('transform','translate('+w/2+' '+h/2+') scale('+(1/p.scale)+')');
        }
      }
      position();
      layers[i]={position,layer};
    }
    // The active outline and its handle must remain usable beneath overlapping layers.
    if(controls) group.appendChild(controls);
    return layers;
  }
  const api={cell,piece,bounds,fit,render};
  if(typeof module!=='undefined') module.exports=api;
  else window.YearCollage=api;
})();

;
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';
  function svg(name, attrs = {}, parent) {
    const element = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    if (parent) parent.appendChild(element);
    return element;
  }
  const line = (d, parent, attrs) => svg('path', { d, ...attrs }, parent);
  const move = (el, x, y, sx = 1, sy = sx) => el.setAttribute('transform', 'translate('+x+' '+y+') scale('+sx+' '+sy+')');
  const two = n => String(n).padStart(2, '0');
  const months = 'January February March April May June July August September October November December'.split(' ');
  function clock(phase) {
    const year = phase === 'months' ? '2026' : '2027';
    const time = {months:'23:59',midnight:'00:00',sleep:'00:01',closed:'00:01'}[phase];
    const clock = $('clock');
    clock.dateTime = (year==='2026'?'2026-12-31':'2027-01-01')+'T'+time;
    clock.textContent = time;
    $('year').textContent = year;
  }

  // Make two small, static ink plates. No noise or full-screen filters in the animation loop.
  let seed = 73161;
  function random() {seed = Math.imul(seed,1664525)+1013904223>>>0; return seed/4294967296;}
  function tile(dark) {
    const c = document.createElement('canvas'), size = c.width = c.height = 480;
    const ctx = c.getContext('2d'), img = ctx.createImageData(size,size);
    const clusters = Float32Array.from({length:120*120},()=>random()-.5);
    for(let i=0;i<size*size;i++) {
      const coarse = clusters[(i%size>>2)+120*(Math.floor(i/size)>>2)];
      const grain = random()+random()+random()-1.5;
      const level = dark ? 79+grain*47+coarse*20+(random()>.962?72:0) : 247+grain*15+coarse*7;
      // Transparent warm ink gives the paper grain without blending each
      // moving frame against a full-screen backdrop.
      img.data.set(dark?[level+4,level,level-1,255]:[92,30,0,256-level],4*i);
    }
    ctx.putImageData(img,0,0);
    ctx.lineWidth=1.1;
    for(let k=0;k<(dark?2400:900);k++){
      const x=random()*size, y=random()*size;
      ctx.strokeStyle=dark?'rgba(250,238,220,.17)':'rgba(132,110,91,.12)';
      ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+1,y-2,x+1+random()*5,y+random()*5-3);ctx.stroke();
    }
    return c;
  }
  $('ink').setAttribute('href',tile(true).toDataURL());
  const paperTexture=tile(false);
  document.documentElement.style.setProperty('--fibers','url('+paperTexture.toDataURL()+')');

  // Hand-set irregular edges are cached as short segments instead of animating a displacement filter.
  const edges = Array.from({length:30},()=>Array.from({length:320},()=>random()-.5));
  function edge(x1,y1,x2,y2,id,weight=.65) {
    const n=Math.min(320,Math.ceil(Math.hypot(x2-x1,y2-y1)/3.2)), vertical=Math.abs(y2-y1)>Math.abs(x2-x1);
    let path='';
    for(let j=1;j<=n;j++){
      const shift=j===n?0:edges[id%30][j]*weight;
      const x=x1+(x2-x1)*j/n+(vertical?shift:0),y=y1+(y2-y1)*j/n+(vertical?0:shift);
      path+='L'+x.toFixed(2)+' '+y.toFixed(2);
    }
    return path;
  }
  function border(x,y,w,h,id,r=3) {
    return 'M'+(x+r)+' '+y +edge(x+r,y,x+w-r,y,id)+'q'+r+' 0 '+r+' '+r+
      edge(x+w,y+r,x+w,y+h-r,id+1)+'q0 '+r+' -'+r+' '+r+
      edge(x+w-r,y+h,x+r,y+h,id+2)+'q-'+r+' 0 -'+r+' -'+r+
      edge(x,y+h-r,x,y+r,id+3)+'q0 -'+r+' '+r+' -'+r+'Z';
  }
  function bladePath(i,half,top,bottom,slope) {
    return 'M'+(-half)+' '+(top+slope)+'L'+half+' '+top+
      edge(half,top,half,bottom-slope,i*2)+'L'+(-half)+' '+bottom+
      edge(-half,bottom,-half,top+slope,i*2+1)+'Z';
  }
  const strips = Array.from({length:12},(_,i)=>{
    const leaf = svg('g',{},$('leaves'));
    const blade=svg('g',{},leaf);
    const paper = line('',blade,{class:'paper'});
    const label=svg('text',{'text-anchor':'middle',y:4,'font-size':13.5},blade);
    label.textContent=two(i+1);
    const ring = svg('g',{},$('loops'));
    line('M-2 20Q-2 17 .2 17Q2 17 2 20L2 32Q2 35 -.5 35Q-2 35-2 32Z',ring,{class:'paper'});
    const button=document.createElement('button');
    button.type='button';button.setAttribute('aria-label',months[i]);button.dataset.month=i;
    $('hit-area').appendChild(button);
    const ink=svg('linearGradient',{id:'wash-'+i,x1:0,y1:0,x2:0,y2:1},$('month-inks'));
    return {leaf,blade,paper,label,ring,button,ink,open:0,offset:0};
  });
  // Keep the hue of the photo, lifting deep shadows for the fine month numerals.
  function paperColor(rgb) {
    const light=.213*rgb[0]+.715*rgb[1]+.072*rgb[2];
    const chroma=Math.max(...rgb)-Math.min(...rgb);
    const saturation=Math.min(1.05,115/Math.max(1,chroma));
    const lift=194+(light < 128 ? .1 : .21)*(light-128);
    return rgb.map((c,i)=>Math.round(Math.min(255,lift+(c-light)*saturation+[4,1,-3][i])));
  }
  function tint(index,colors) {
    const {paper,ink}=strips[index];
    ink.replaceChildren();
    if(!colors.length) {paper.style.fill='';return;}
    colors.forEach((rgb,i)=>{
      // Hold the outer hues at the ends of the paper and blend down the middle.
      const offset=colors.length===1?0:.14+.72*i/(colors.length-1);
      const color=paperColor(rgb);
      const stop=svg('stop',{offset,'stop-color':'rgb('+color+')'},ink);
      const mix=(base,t)=>'rgb('+base.map((c,j)=>Math.round(c+(color[j]-c)*t))+')';
      stop.style.setProperty('--open-ink',mix([255,249,240],.4));
      stop.style.setProperty('--night-ink',mix([36,45,66],.18));
    });
    paper.style.fill='url(#wash-'+index+')';
  }
  // Read the base stops directly. Opening a month or dimming the room only
  // overrides the displayed colors through CSS, leaving these intact.
  function paletteStops() {
    return strips.map(({ink})=>Array.from(ink.children,stop=>({
      offset:Number(stop.getAttribute('offset')),
      color:stop.getAttribute('stop-color')
    })));
  }
  const frame=$('frame'), pull=$('pull');
  let height, extra, cardWidth, paperWidth;
  function size(portrait) {
    const room=window.innerHeight-$('controls').offsetHeight-document.querySelector('header').offsetHeight-4;
    const limit=Math.floor(room*812/$('stage').clientWidth);
    extra=portrait?Math.max(0,Math.min(535,limit-355)):0;
    height=355+extra;
    cardWidth=portrait?Math.min(398,242+extra*.49):242;
    paperWidth=portrait?26:20;
    $('window').setAttribute('viewBox','0 0 812 '+height);
    $('opening').setAttribute('height',height-32);
    $('sky').setAttribute('height',height-16);
    frame.replaceChildren();
    line(border(3,3,806,height-6,2,4),frame);
    line(border(15,20,782,height-32,8,1),frame);
    line(border(11,13,790,15,3,3),frame,{class:'paper'});
    line('M15 15v11M797 15v10',frame,{'stroke-width':.82});
    move($('hills'),0,extra-9);
    pull.replaceChildren();
    const beads=18+Math.round(extra/28);
    line('M782 28v'+(beads*8),pull,{stroke:'var(--paper)','stroke-width':1.45});
    for(let i=0;i<beads;i++) svg('circle',{cx:782+Math.sin(i)*.3,cy:28+i*8,r:3.1,class:'paper'},pull);
    const handle=svg('g',{},pull);
    move(handle,782,beads*8+26);
    line('M-4 4Q-4-2 0 0Q4 0 4 4L4 55Q3.6 63-1 61Q-5 60-4 54Z',handle,{class:'paper'});
    line('M-.4 36L0 56',handle,{'stroke-width':2.5});
  }
  const meter=document.createElement('canvas').getContext('2d');
  meter.font='300 14px '+getComputedStyle(document.documentElement).fontFamily;
  function captionRows(note) {
    if(!note) return [];
    const rows=[''];
    for(const c of note) {
      if(meter.measureText(rows.at(-1)+c).width>198) rows.push('');
      rows[rows.length-1]+=c;
    }
    return rows;
  }
  // The editor and the opened blind share the same crop, including in portrait.
  function printArea(count,lines) {
    if(count<2) return {x:-98,y:-99,width:196,height:196};
    const scale=cardWidth/242;
    const width=(cardWidth-8)/scale;
    const y=(-154-extra/2)/scale+43;
    const bottom=(159+extra/2)/scale-30-(lines?Math.min(47,15*lines)+8:0);
    return {x:-width/2,y,width,height:bottom-y};
  }
  function photoArea(count,note) {
    return printArea(count,captionRows(note).length);
  }
  function previewPhotos(target,urls,note,collage) {
    target.replaceChildren();
    if(!urls.length) return;
    const area=photoArea(urls.length,note);
    target.setAttribute('viewBox',[area.x,area.y,area.width,area.height].join(' '));
    window.YearCollage.render(target,urls,collage,area);
  }
  // Show the same edited silhouette in both the photo order and the studio tray.
  function thumbnail({url,piece}) {
    if(!piece || piece.mode==='photo') {
      const img=document.createElement('img');
      img.alt='';
      img.src=url;
      return img;
    }
    const miniature=svg('svg',{viewBox:'0 0 52 52','aria-hidden':'true'});
    window.YearCollage.render(miniature,[url],{layout:'grid',pieces:[piece]},{x:0,y:0,width:52,height:52});
    return miniature;
  }
  // Keep the location and the month number on the same line as the blind unfolds.
  const footerY=()=>height-13-(extra?23:19);
  const numberScale=()=>extra?1.41:1;
  const cardY=()=>183+extra/2;
  function drawLocation(card,place,baseline) {
    const scale=cardWidth/242, size=numberScale();
    const width=(cardWidth-6)/size;
    const label=svg('g',{},card);
    move(label,(-width/2+11)*size/scale,baseline,size/scale);
    const maxWidth=width-46;
    const word=place.toUpperCase();
    const fontSize=14*Math.min(1,maxWidth/meter.measureText(word).width);
    const text=svg('text',{y:-.5+fontSize*.35,'font-size':fontSize},label);
    text.textContent=word;
  }

  let openInk;
  function makeCard(index, item) {
    const nextInk=strips[index]?.ink;
    if(openInk!==nextInk) {
      openInk?.setAttribute('data-open',false);
      nextInk?.setAttribute('data-open',true);
      openInk=nextInk;
    }
    const card=$('memory');
    card.replaceChildren();
    if(index<0) return;
    // The print, number and paper all hang from the same pivot.
    strips[index].blade.appendChild(card);
    const name=months[index].toUpperCase(), urls=item?.urls||[];
    const rows=captionRows(item?.note), area=printArea(urls.length,rows.length);
    const titleY=urls.length>1?area.y-28:-134;
    const heading=svg('text',{'text-anchor':'middle',y:titleY+14,'font-size':20,'letter-spacing':.65},card);
    heading.textContent=name;
    if(urls.length) window.YearCollage.render(card,urls,item.collage,area);
    const baseline=(footerY()-cardY())/(cardWidth/242);
    if(item?.location) drawLocation(card,item.location,baseline);
    if(rows.length) {
      const top=urls.length>1?area.y+area.height+4:99;
      const available=item?.location?Math.min(47,baseline-top-11):47;
      const height=Math.min(15,available/rows.length);
      const note=svg('text',{'text-anchor':'middle','font-size':height*.88},card);
      rows.forEach((row,i)=>{
        const el=svg('tspan',{x:0,y:top+(i+1)*height},note);
        el.textContent=row;
      });
    }
  }

  // First draw the carriers across the rail, then turn each blade on its hinge.
  // Pulling the chain and tapping the hand follow the same path in either direction.
  function closingLayout(progress) {
    const step=782/12;
    function ramp(a,b) {
      const t=Math.max(0,Math.min(1,(progress-a)/(b-a)));
      return t*t*(3-2*t);
    }
    const travel=ramp(0,.74);
    return strips.map((_,i)=>{
      const parked=650+i*9.4, across=15+(i+.5)*step;
      const turn=ramp(.46+i*.014,.846+i*.014);
      const flat=Math.sin(turn*Math.PI/2);
      return {cx:parked+(across-parked)*travel,w:17+(step+2-17)*flat,
        gap:step,angle:1-flat,open:0};
    });
  }
  function layout(active, phase) {
    if(phase!=='months') return closingLayout(phase==='closed'?1:0);
    let x=21;
    const step=active<0?761/12:(761-cardWidth)/11;
    return strips.map((_,i)=>{
      const gap=i===active?cardWidth:step;
      const cx=x+gap/2;
      x+=gap;
      const foldedWidth=active<0?paperWidth:Math.min(paperWidth,step*.43);
      return {cx,w:i===active?cardWidth-6:foldedWidth,gap,
        angle:i===active?0:1,open:i===active?1:0};
    });
  }
  // Only update the hanging part between page turns. The carrier and hit area
  // stay still. Wider, unfolded pages swing less, keeping the print legible.
  function sway(i,offset) {
    const strip=strips[i];
    strip.offset=offset;
    const folded=1-strip.open;
    // Leave room for adjacent paper, especially on tall, narrow screens.
    const neighbour=strips[i+Math.sign(offset)];
    const room=(strip.gap-strip.width)/2;
    const limit=strip.gap*.43+((room+1)-strip.gap*.43)*(neighbour?.open||0);
    // Skip imperceptible changes at the tail of a gust, especially when
    // rotating the open photo would repaint an entire collage.
    const travel=Math.round(offset*(.1+.9*folded*Math.min(1,limit/20))*8)/8;
    const twist=1+Math.round(offset*.007*folded*500)/500;
    if(strip.travel===travel && strip.twist===twist && strip.height===height) return;
    strip.travel=travel;
    strip.twist=twist;
    strip.height=height;
    const rotation=-Math.atan2(travel,height-46)*180/Math.PI;
    const pose='rotate('+rotation.toFixed(3)+' 0 31) scale('+twist.toFixed(4)+' 1)';
    strip.blade.setAttribute('transform',pose);
  }
  let paintedPhase,paintedActive,paintedPeek;
  function paint(rows, {phase,active}, peek) {
    const phaseChanged=paintedPhase!==phase, activeChanged=paintedActive!==active;
    // Between neighbouring months only two carriers move. Keep the other
    // SVG subtrees, hit targets and accessibility state out of the frame loop.
    rows.forEach(({cx,w,gap,angle,open},i)=>{
      const strip=strips[i],{leaf,paper,label,ring,button}=strip;
      if(phaseChanged) {
        label.style.opacity = phase==='months' || (phase==='midnight' && i===11) ? '1':'0';
        button.disabled=phase!=='months';
      }
      if(paintedActive===undefined || (activeChanged && (i===active || i===paintedActive)))
        button.setAttribute('aria-pressed',String(i===active));
      const moved=strip.cx===undefined || Math.abs(strip.cx-cx)>.0001;
      if(moved) {
        move(leaf,cx,0);move(ring,cx,0);
        strip.cx=cx;
      }
      if(moved || strip.gap!==gap) button.style.left=(cx-gap/2)/8.12+'%';
      if(strip.gap!==gap) {
        button.style.width=gap/8.12+'%';
        strip.gap=gap;
      }
      const turning=strip.width!==w || strip.angle!==angle || strip.open!==open || strip.layoutHeight!==height;
      if(turning) {
        const slope=angle*10, bottom=height-13-3*angle+2*(1-angle)*(1-open), top=29-2*(1-angle)*(1-open);
        const shape=[w.toFixed(2),slope.toFixed(2),top.toFixed(2),height].join(' ');
        // The hinge stays on the rail while the projected face turns about its vertical axis.
        if(strip.shape!==shape) {
          paper.setAttribute('d',bladePath(i,w/2,top,bottom,slope));
          strip.shape=shape;
        }
        move(label,open*(w/2-18),footerY(),Math.min(numberScale(),w/17));
        strip.width=w;
        strip.angle=angle;
        strip.open=open;
        strip.layoutHeight=height;
      }
      if(i===active && (turning || activeChanged)){
        const scale=cardWidth/242;
        move($('memory'),0,cardY(),Math.max(.001,open)*scale,scale);
        $('memory').style.opacity=Math.min(1,open*2);
      }
    });
    // Neighbouring folds affect the available sway even for a stationary strip.
    for(let i=0;i<strips.length;i++) if(strips[i].offset) sway(i,strips[i].offset);
    if(activeChanged) $('memory').style.display=active<0?'none':'';
    if(phaseChanged) {
      $('wake').hidden=phase!=='sleep';
      $('chain').disabled=phase==='midnight';
    }
    if(paintedPeek!==peek) $('theatre').classList.toggle('awake',peek);
    paintedPhase=phase;
    paintedActive=active;
    paintedPeek=peek;
  }
  function sunPosition(phase,awake,blades) {
    const cheering=phase==='midnight', resting=phase==='sleep'||phase==='closed';
    const scale=1+Math.min(cheering ? .36 : .55,extra/590);
    // At full portrait size, centre the dance in the gap left by the stacked blinds.
    const centre=405-(scale-1)*214;
    // Keep the eyes in an open gap when an open month pushes its neighbours apart.
    let x=cheering?centre:resting?321:275, faceWidth=1;
    if(phase==='months' && blades.some(b=>b.open)) {
      let distance=Infinity;
      for(let i=1;i<blades.length;i++) {
        const left=blades[i-1],right=blades[i];
        if(left.open||right.open) continue;
        const midpoint=(left.cx+right.cx)/2;
        if(Math.abs(midpoint-275)<distance) {
          x=midpoint;
          distance=Math.abs(midpoint-275);
          faceWidth=Math.min(1,(right.cx-left.cx-left.w-3)/31);
        }
      }
    }
    return {
      x,faceWidth,
      y:extra*(resting?1:.91)+(resting?(awake?305:339):cheering?220:221)-(scale-1)*(resting?0:80),
      scale, faceY:resting?-103:cheering?-67:-69
    };
  }
  let previousSun={};
  function sun(position) {
    const {x,y,scale,faceY,faceWidth}=position;
    if(x!==previousSun.x || y!==previousSun.y || scale!==previousSun.scale) {
      move($('sun'),x,y,scale);
      move($('snores'),x+55,y-158*scale,1);
    }
    if(faceY!==previousSun.faceY || faceWidth!==previousSun.faceWidth || scale!==previousSun.scale) {
      const faceScale=Math.min(scale,1.10)/scale;
      move($('sun').querySelector('.face'),0,faceY,faceScale*faceWidth,Math.sqrt(faceScale*faceWidth));
    }
    previousSun=position;
  }
  function fireworks(reduced,duration,elapsed=0) {
    const bursts=$('bursts');bursts.replaceChildren();
    const animations=[];
    // One reusable spray per side. Each cue gives start, lifetime, x, y, size and tilt.
    const tracks=[
      [[60,1120,174,101,.98,0],[1290,970,97,163,.76,16],[2360,1210,195,118,.9,-8],
       [3680,1050,135,90,.8,12],[4910,920,101,157,.7,-4],[5910,1300,177,108,1.05,17]],
      [[360,1140,585,97,.78,10],[1750,960,594,142,.62,-7],[2930,1100,578,91,.76,15],
       [4190,1110,593,128,.67,3],[5450,840,574,81,.61,18],[6360,940,586,109,.78,-8]]
    ];
    tracks.forEach((cues,i)=>{
      const spray=svg('g',{class:'light-line'},bursts);
      for(let n=0;n<14;n++){
        // Keep the same uneven ink strokes when a resize seeks back into a burst.
        const angle=2*Math.PI*n/14, length=41+7*Math.sin(n*17+i*3);
        const dx=Math.cos(angle)*length,dy=Math.sin(angle)*length;
        line('M'+dx*.25+' '+dy*.25+'Q'+dx*.71+' '+(dy*.71-11)+' '+dx+' '+(dy+5),spray,{'stroke-width':2.4+.8*Math.cos(n*7+i)});
        if(n%2===0) svg('circle',{cx:dx*1.32,cy:dy*1.32+6,r:2+.7*Math.sin(n*2+i),fill:'var(--paper)',stroke:'none'},spray);
      }
      if(reduced) {
        const [,,x,y,scale]=cues[0];
        move(spray,x,y+extra*.35,scale);
        return;
      }
      const frames=[];
      for(const [start,life,x,y,scale,tilt] of cues) {
        const pose=(t,size,fall,opacity,easing='linear')=>frames.push({
          offset:(start+t*life)/7300*Math.max(0,1-700/duration), opacity, easing,
          transform:'translate('+x+'px,'+(y+extra*.35+fall)+'px) rotate('+tilt+'deg) scale('+scale*size+')'
        });
        pose(0,.02,0,0,'ease-out');
        pose(.16,.58,0,1,'ease-out');
        pose(.52,1,2,1,'ease-in');
        pose(1,1.13,15,0);
      }
      frames.unshift({...frames[0],offset:0});
      frames.push({...frames.at(-1),offset:1});
      const animation=spray.animate(frames,{duration,fill:'both'});
      animation.currentTime=elapsed;
      animations.push(animation);
    });
    return animations;
  }
  window.Drawing={clock,size,makeCard,photoArea,previewPhotos,thumbnail,tint,paletteStops,paperTexture,bladePath,border,layout,closingLayout,paint,sway,sunPosition,sun,fireworks,months,strips,move,two};
})();

;
(() => {
  'use strict';
  const names=Object.freeze(['oval','star','heart','flower','cloud','diamond','arch','burst']);

  // Start at twelve o'clock and go clockwise, like the original oval and star.
  function radial(count,radius) {
    return Array.from({length:count},(_,i)=>{
      const a=i*2*Math.PI/count,r=radius(a,i);
      return [.5+r*Math.sin(a),.5-r*Math.cos(a)];
    });
  }

  // Cubic curves in a unit square. The SVG renderer closes the last segment.
  function curves(start,segments) {
    const ring=[];
    let [x,y]=start;
    for(const [ax,ay,bx,by,endX,endY] of segments) {
      for(let i=0;i<20;i++) {
        const t=i/20,u=1-t;
        const at=(a,b,c,d)=>.02+.96*(u**3*a+3*u*u*t*b+3*u*t*t*c+t**3*d);
        ring.push([at(x,ax,bx,endX),at(y,ay,by,endY)]);
      }
      x=endX;y=endY;
    }
    return ring;
  }

  function points(name) {
    switch(name) {
      case 'oval': return radial(80,()=>.48);
      case 'star': return radial(10,(_,i)=>i%2 ? .23 : .48);
      case 'heart': return curves([.5,.18],[
        [.56,.06,.65,0,.74,0], [.89,0,1,.12,1,.29],
        [1,.56,.7,.8,.5,1], [.3,.8,0,.56,0,.29],
        [0,.12,.11,0,.26,0], [.35,0,.44,.06,.5,.18]
      ]);
      case 'flower': return radial(192,a=>.414+.066*Math.cos(8*a));
      case 'cloud': return curves([.54,0],[
        [.69,0,.79,.13,.81,.31], [.93,.33,1,.46,1,.61],
        [1,.86,.83,.99,.66,.92], [.61,.97,.54,1,.46,1],
        [.38,1,.31,.97,.26,.91], [.1,.95,0,.83,0,.67],
        [0,.54,.05,.45,.13,.42], [.12,.24,.22,.12,.34,.17],
        [.38,.06,.45,0,.54,0]
      ]);
      case 'diamond': return [[.5,.02],[.98,.5],[.5,.98],[.02,.5]];
      case 'arch': {
        const roof=Array.from({length:49},(_,i)=>{
          const a=i*Math.PI/48;
          return [.5-.48*Math.cos(a),.5-.48*Math.sin(a)];
        });
        return [...roof,[.98,.98],[.02,.98]];
      }
      case 'burst': return radial(24,(_,i)=>i%2 ? .335 : .48);
      default: return [];
    }
  }
  const api={names,points};
  if(typeof module!=='undefined') module.exports=api;
  else window.YearShapes=api;
})();

;
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const art=window.Drawing, collage=window.YearCollage;
  const board=$('board'), trace=$('trace'), tray=$('thumbnails'), dialog=$('editor');
  const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
  const current=()=>draft[selected].piece;
  const undo=[],redo=[];
  let draft,layout,ratio,selected=0,area,layers,drag,cut,renderFrame,sliderStart;
  const active=()=>!$('studio').hidden;
  const hint=text=>$('arrange-hint').textContent=text;
  const free=()=>layout==='free';
  const mode=()=>layout||(draft.length>=3?'grid':'strip');

  function reset(photos,saved) {
    draft=photos;
    layout=saved?.layout || (photos.length?'strip':undefined);
    ratio=saved?.ratio;
    selected=0;
    draft.forEach((photo,i)=>photo.piece=structuredClone(saved?.pieces[i]));
  }
  function spec() {
    if(!draft.length) return null;
    if(mode()==='strip' && !draft.some(d=>d.piece)) return null;
    return {layout:mode(),ratio,pieces:pieces()};
  }
  // The quick-save preview and the workbench place additions above existing layers.
  function pieces() {
    let next=Math.max(-1,...draft.map(d=>d.piece?.z??-1))+1;
    return draft.map((d,i)=>d.piece||{...collage.piece(i,draft.length),z:next++});
  }
  // Keep image references shared. History only copies the editable paths and poses.
  function snapshot() {
    return {layout,ratio,selected,photos:draft.map(d=>({...d,piece:structuredClone(d.piece)}))};
  }
  function historyButtons(){
    $('undo').disabled=!undo.length;
    $('redo').disabled=!redo.length;
  }
  function checkpoint(before=snapshot()) {
    undo.push(before);
    if(undo.length>36) undo.shift();
    redo.length=0;
    historyButtons();
  }
  function restore(from,to) {
    if(!from.length||drag||cut) return;
    to.push(snapshot());
    const state=from.pop();
    ({layout,ratio,selected}=state);
    draft.splice(0,draft.length,...state.photos);
    update();
  }
  $('undo').onclick=()=>restore(undo,redo);
  $('redo').onclick=()=>restore(redo,undo);

  function open(month) {
    layout=mode();
    pieces().forEach((piece,i)=>draft[i].piece=piece);
    selected=Math.min(selected,draft.length-1);
    $('studio-month').textContent=month;
    $('photo-step').hidden=true;
    $('studio').hidden=false;
    $('error').hidden=true;
    dialog.setAttribute('aria-labelledby','studio-month');
    dialog.classList.add('composing');
    dialog.scrollTop=0;
    update();
    $('layouts').querySelector('[aria-pressed=true]').focus({preventScroll:true});
  }
  function close() {
    cancelAnimationFrame(renderFrame);
    if(cut) leaveTrace(false);
    board.classList.remove('moving');
    drag=cut=sliderStart=layers=null;
    undo.length=redo.length=0;
    board.replaceChildren();trace.replaceChildren();tray.replaceChildren();
    $('studio').hidden=true;
    $('photo-step').hidden=false;
    dialog.classList.remove('composing');
    dialog.setAttribute('aria-labelledby','edit-label');
    dialog.scrollTop=0;
  }
  function draw() {
    if(!active()) return;
    const frame=art.photoArea(draft.length,$('note').value.trim());
    if(free()&&!ratio) ratio=frame.width/frame.height;
    const paper=collage.fit(frame,free()?ratio:null);
    area={x:0,y:0,width:paper.width,height:paper.height};
    board.setAttribute('viewBox',[0,0,area.width,area.height].join(' '));
    board.style.setProperty('--ratio',area.width/area.height);
    board.replaceChildren();
    layers=collage.render(board,draft.map(d=>d.url),spec(),area,selected);
  }
  function selectPhoto(i) {
    selected=i;
    draw();
    sync();
  }
  function thumbnails() {
    tray.replaceChildren();
    draft.forEach((d,i)=>{
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('aria-label','Photo '+(i+1));
      button.onclick=()=>selectPhoto(i);
      const img=new Image();
      img.alt='';
      img.onload=()=>{
        if(!button.isConnected || !active()) return;
        if(!d.piece.aspect) {
          d.piece.aspect=img.naturalWidth/img.naturalHeight;
          cancelAnimationFrame(renderFrame);
          renderFrame=requestAnimationFrame(draw);
        }
      };
      img.onerror=()=>{if(button.isConnected) hint('Photo '+(i+1)+' could not be opened. Try a JPEG or PNG.');};
      img.src=d.url;
      button.appendChild(img);
      tray.appendChild(button);
    });
  }
  function readouts() {
    const p=current();
    $('piece-size').value=Math.round(p.scale*100);
    $('piece-angle').value=p.angle;
    $('size-value').textContent=$('piece-size').value+'%';
    $('angle-value').textContent=p.angle+'°';
  }
  function paintTools() {
    const p=current();
    $('colors').hidden=!['fill','outline'].includes(p.mode);
    $('custom-color').value=p.color;
    $('treatments').style.setProperty('--paint',p.color);
    for(const b of $('colors').querySelectorAll('button')) b.setAttribute('aria-pressed',b.dataset.color===p.color);
    for(const [i,button] of [...tray.children].entries()) {
      const piece=draft[i].piece;
      if(button.lastMode===piece.mode && button.lastPath===piece.points && button.lastColor===piece.color) continue;
      button.lastMode=piece.mode;
      button.lastPath=piece.points;
      button.lastColor=piece.color;
      button.firstChild.hidden=piece.mode!=='photo';
      button.querySelector('svg')?.remove();
      if(piece.mode==='photo') continue;
      button.appendChild(art.thumbnail(draft[i]));
    }
  }
  function sync() {
    const p=current();
    $('piece-count').textContent=art.two(selected+1)+' / '+art.two(draft.length);
    for(const b of $('layouts').children) b.setAttribute('aria-pressed',b.dataset.layout===layout);
    for(const b of $('treatments').children) b.setAttribute('aria-pressed',b.dataset.mode===p.mode);
    [...tray.children].forEach((b,i)=>b.setAttribute('aria-pressed',i===selected));
    const thumb=tray.children[selected];
    if(thumb.offsetTop<tray.scrollTop || thumb.offsetTop+thumb.offsetHeight>tray.scrollTop+tray.clientHeight)
      tray.scrollTop=thumb.offsetTop-tray.clientHeight/2+thumb.offsetHeight/2;
    $('free-tools').hidden=!free();
    $('go-free').hidden=free();
    $('lower').disabled=!draft.some(d=>d.piece.z<p.z);
    $('raise').disabled=!draft.some(d=>d.piece.z>p.z);
    paintTools();readouts();historyButtons();
    hint(free()?'Drag to move. Pull the corner to resize.':
      draft.length>1?'Drag a photo onto another to swap them.':'Choose Free to move, resize and rotate.');
  }
  function update() {
    thumbnails();
    draw();
    sync();
  }
  function changeLayout(next) {
    if(layout===next) return;
    checkpoint();
    // Older Grid/Strip drafts carried auto-tilts even before Free was used.
    // Once a Free canvas has a ratio, its edited angles travel with the photos.
    if(next==='free' && !ratio) for(const photo of draft) photo.piece.angle=0;
    layout=next;
    draw();sync();
  }
  for(const b of $('layouts').children) b.onclick=()=>changeLayout(b.dataset.layout);
  $('go-free').onclick=()=>changeLayout('free');
  function shiftLayer(direction) {
    const pieces=draft.map(d=>d.piece).sort((a,b)=>a.z-b.z);
    const p=current(),other=pieces[pieces.indexOf(p)+direction];
    if(!other) return;
    checkpoint();
    [p.z,other.z]=[other.z,p.z];
    draw();sync();
  }
  $('lower').onclick=()=>shiftLayer(-1);
  $('raise').onclick=()=>shiftLayer(1);
  $('copy-piece').onclick=()=>{
    checkpoint();
    const copy=structuredClone(current());
    copy.z=Math.max(...draft.map(d=>d.piece.z))+1;
    copy.x+=copy.x>.5?-.07:.07;
    copy.y+=copy.y>.5?-.07:.07;
    draft.push({...draft[selected],piece:copy});
    selected=draft.length-1;
    update();
  };
  for(const input of [$('piece-size'),$('piece-angle'),$('custom-color')]) {
    input.oninput=()=>{
      sliderStart??=snapshot();
      const p=current();
      if(input.type==='color') {
        p.color=input.value;
        paintTools();draw();
      } else {
        if(input.id==='piece-size') p.scale=input.valueAsNumber/100;
        else p.angle=input.valueAsNumber;
        layers[selected].position();
        readouts();
      }
    };
    input.onchange=()=>{
      if(sliderStart) checkpoint(sliderStart);
      sliderStart=null;
    };
  }
  for(const [name,color] of Object.entries({Ink:'#383331',Paper:'#fff9f0',Cherry:'#eb5170',Tangerine:'#ff8c39',Lime:'#c1da3e',Blue:'#4870e4',Lilac:'#b38ddc'})){
    const b=document.createElement('button');
    b.type='button';b.title=name;b.setAttribute('aria-label',name);
    b.style.background=color;b.dataset.color=color;
    b.onclick=()=>{checkpoint();current().color=color;paintTools();draw();};
    $('colors').insertBefore(b,$('custom-color'));
  }

  // Work in paper coordinates, independent of the SVG's rendered size.
  function point(e,svg) {
    const xy=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    return [xy.x,xy.y];
  }
  function cellAt(x,y) {
    return draft.findIndex((_,i)=>{
      const b=collage.cell(i,draft.length,layout);
      return x>=b.x*area.width && x<(b.x+b.w)*area.width && y>=b.y*area.height && y<(b.y+b.h)*area.height;
    });
  }
  board.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||dialog.getAttribute('aria-busy')==='true') return;
    const item=e.target.closest('[data-piece],[data-resize]');
    if(!item) return;
    const resize=item.hasAttribute('data-resize');
    const i=Number(resize?item.dataset.resize:item.dataset.piece);
    const [x,y]=point(e,board);
    board.focus({preventScroll:true});
    board.setPointerCapture(e.pointerId);
    if(selected!==i) selectPhoto(i);
    const p=current();
    drag={id:e.pointerId,x,y,startX:p.x,startY:p.y,scale:p.scale,resize,
      distance:Math.hypot(x-p.x*area.width,y-p.y*area.height),before:snapshot()};
    board.classList.add('moving');
  };
  board.onpointermove=e=>{
    if(e.pointerId!==drag?.id) return;
    const [x,y]=point(e,board),p=current();
    if(!free()) {
      const to=cellAt(x,y);
      if(to===drag.to) return;
      if(drag.to>=0) layers[drag.to].layer.style.opacity='';
      layers[selected].layer.style.opacity=to===selected?'':'.65';
      if(to>=0 && to!==selected) layers[to].layer.style.opacity='.55';
      drag.to=to;
      return;
    }
    if(drag.resize) {
      const distance=Math.hypot(x-p.x*area.width,y-p.y*area.height);
      p.scale=clamp(drag.scale*distance/Math.max(1,drag.distance),.15,3);
      readouts();
    } else {
      p.x=clamp(drag.startX+(x-drag.x)/area.width);
      p.y=clamp(drag.startY+(y-drag.y)/area.height);
    }
    layers[selected].position();
  };
  board.onpointerup=board.onpointercancel=e=>{
    if(e.pointerId!==drag?.id) return;
    const start=drag;drag=null;
    board.classList.remove('moving');
    const p=current();
    if(free()) {
      if(p.x!==start.startX||p.y!==start.startY||p.scale!==start.scale) checkpoint(start.before);
    } else {
      layers[selected].layer.style.opacity='';
      if(start.to>=0) layers[start.to].layer.style.opacity='';
      const [x,y]=point(e,board);
      const to=cellAt(x,y);
      if(e.type==='pointercancel'||to<0||to===selected) return;
      checkpoint(start.before);
      [draft[selected],draft[to]]=[draft[to],draft[selected]];
      selected=to;
      update();
    }
  };
  dialog.addEventListener('keydown',e=>{
    if(!active()||drag||cut||dialog.getAttribute('aria-busy')==='true') return;
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z') {
      e.preventDefault();
      if(e.shiftKey) restore(redo,undo);else restore(undo,redo);
      return;
    }
    if(e.target!==board||!free()) return;
    const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(!delta) return;
    e.preventDefault();
    if(!e.repeat) checkpoint();
    const p=current(),step=e.shiftKey?.05:.005;
    p.x=clamp(p.x+delta[0]*step);p.y=clamp(p.y+delta[1]*step);
    layers[selected].position();
  });

  // A cut is an editable outline in the original image's normalized coordinates.
  // Reuse it across photo cutouts, ink outlines and flat silhouettes.
  function autoPath() {
    const img=tray.children[selected].firstChild;
    if(!img.naturalWidth) return [];
    const factor=Math.min(1,320/Math.max(img.naturalWidth,img.naturalHeight));
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(img.naturalWidth*factor));
    c.height=Math.max(1,Math.round(img.naturalHeight*factor));
    const ctx=c.getContext('2d');
    ctx.drawImage(img,0,0,c.width,c.height);
    return window.YearCutout.trace(ctx.getImageData(0,0,c.width,c.height));
  }
  function changeStyle(next) {
    const p=current();
    if(next===p.mode) return;
    let path=p.points;
    if(next!=='photo' && path.length<3) {
      path=autoPath();
      if(path.length<3) {
        startTrace(next);
        hint('Draw a line around your subject, or choose a shape.');
        return;
      }
    }
    checkpoint();
    p.mode=next;
    p.points=path;
    draw();sync();
  }
  for(const b of $('treatments').children) b.onclick=()=>changeStyle(b.dataset.mode);
  function traceFrame(points,closed=true) {
    const path=points.length?'M'+points.map(([x,y])=>(x*cut.w).toFixed(2)+' '+(y*cut.h).toFixed(2)).join('L')+(closed?'Z':''):'';
    $('cut-line').setAttribute('d',path);
    $('cut-dash').setAttribute('d',path);
    $('cut-shade').setAttribute('d',closed&&path?'M0 0H'+cut.w+'V'+cut.h+'H0Z'+path:'');
    $('apply-edge').disabled=!closed||points.length<3;
  }
  function startTrace(next) {
    const p=current();
    if(!p.aspect) {hint('Wait for the photo to load, then try again.');return;}
    const w=Math.min(450,450*p.aspect),h=w/p.aspect;
    cut={mode:next,w,h,points:p.points};
    board.setAttribute('hidden','');
    trace.removeAttribute('hidden');
    $('piece-tools').hidden=true;
    $('trace-tools').hidden=false;
    $('finish').disabled=true;
    $('layouts').parentElement.inert=true;
    trace.setAttribute('viewBox','0 0 '+w+' '+h);
    trace.style.setProperty('--ratio',p.aspect);
    trace.innerHTML='<image/><path id="cut-shade" fill="#241d1e" fill-opacity=".6" fill-rule="evenodd"/><path id="cut-line" fill="none" stroke="#fff9f0" stroke-width="3" vector-effect="non-scaling-stroke"/><path id="cut-dash" fill="none" stroke="#332e2b" stroke-width="1.5" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/>';
    const image=trace.firstChild;
    image.setAttribute('width',w);
    image.setAttribute('height',h);
    image.setAttribute('href',draft[selected].url);
    traceFrame(cut.points);
    markShape(presets.find(({points})=>points.length===p.points.length &&
      points.every(([x,y],i)=>x===p.points[i][0] && y===p.points[i][1]))?.button);
    hint(p.points.length?'Trace a new edge to replace the current one.':'Draw a loop or choose a shape.');
    trace.focus({preventScroll:true});
  }
  function leaveTrace(redraw=true) {
    if(!cut) return;
    cut=null;
    trace.replaceChildren();
    trace.setAttribute('hidden','');
    board.removeAttribute('hidden');
    $('piece-tools').hidden=false;
    $('trace-tools').hidden=true;
    $('finish').disabled=false;
    $('layouts').parentElement.inert=false;
    if(redraw) {draw();sync();}
  }
  $('edit-edge').onclick=()=>startTrace(current().mode==='photo'?'cutout':current().mode);
  $('cancel-edge').onclick=()=>leaveTrace();
  $('apply-edge').onclick=()=>{
    if(!cut||cut.points.length<3) return;
    checkpoint();
    current().mode=cut.mode;
    current().points=cut.points;
    leaveTrace();
  };
  $('auto-edge').onclick=()=>{
    const points=autoPath();
    if(!points.length) {hint('No clear edge found. Draw around the part to keep.');return;}
    chooseShape($('auto-edge'),points);
  };
  function markShape(button) {
    for(const b of $('trace-shapes').children) b.setAttribute('aria-pressed',b===button);
  }
  function chooseShape(button,points) {
    cut.points=points;
    markShape(button);
    traceFrame(points);
    hint('Select “Use shape” to keep this cut, or draw a new edge.');
  }
  // Draw each swatch from the same points used to cut the photograph.
  const presets=window.YearShapes.names.map(name=>{
    const points=window.YearShapes.points(name);
    const button=document.createElement('button');
    button.type='button';
    button.id=name+'-edge';
    const ns='http://www.w3.org/2000/svg';
    const icon=document.createElementNS(ns,'svg'), outline=document.createElementNS(ns,'polygon');
    icon.setAttribute('viewBox','0 0 32 32');
    icon.setAttribute('aria-hidden','true');
    const height=name==='oval'?22:28;
    outline.setAttribute('points',points.map(([x,y])=>(2+28*x).toFixed(2)+','+(16+(y-.5)*height).toFixed(2)).join(' '));
    icon.appendChild(outline);
    button.append(icon,name[0].toUpperCase()+name.slice(1));
    button.onclick=()=>chooseShape(button,points);
    $('trace-shapes').appendChild(button);
    return {button,points};
  });
  function addPoint(e) {
    const [x,y]=point(e,trace);
    const pair=[clamp(x/cut.w),clamp(y/cut.h)];
    const prev=cut.stroke.at(-1);
    if(prev && Math.hypot((pair[0]-prev[0])*cut.w,(pair[1]-prev[1])*cut.h)<1.5) return;
    cut.stroke.push(pair);
  }
  trace.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0) return;
    trace.setPointerCapture(e.pointerId);
    cut.id=e.pointerId;
    cut.stroke=[];
    addPoint(e);
    traceFrame(cut.stroke,false);
  };
  trace.onpointermove=e=>{
    if(e.pointerId!==cut?.id) return;
    addPoint(e);
    traceFrame(cut.stroke,false);
  };
  trace.onpointerup=trace.onpointercancel=e=>{
    if(e.pointerId!==cut?.id) return;
    addPoint(e);
    const b=collage.bounds(cut.stroke);
    if(e.type==='pointerup' && cut.stroke.length>=3 && b.w>.01 && b.h>.01) {
      markShape(null);
      cut.points=cut.stroke.filter((_,i)=>i%Math.ceil(cut.stroke.length/900)===0);
      hint('Use this shape or draw again.');
    } else hint('Drag around a larger area to make a cut.');
    delete cut.id;
    traceFrame(cut.points);
  };
  window.YearStudio={reset,open,close,active,draw,spec,leaveTrace,isTracing:()=>!!cut,
    loaded:()=>draft.every(photo=>photo.piece?.aspect>0)};
})();

;
// Story time is deliberately independent of the computer's clock.
(() => {
  'use strict';
  const start = () => ({phase:'months',active:-1,seen:[],playing:false});
  function update(state, action, index) {
    if(action==='reset') return start();
    if(state.phase==='sleep'||state.phase==='closed') {
      if(action==='play') return update(start(),'play');
      if(state.phase==='sleep') {
        if(action==='next'||action==='close') return {...state,phase:'closed',active:-1,playing:false};
      } else {
        if(action==='next') return start();
        if(action==='back') return {...state,phase:'sleep'};
      }
      return state;
    }
    if(state.phase==='midnight') return action==='finish' ? {...state,phase:'sleep'} : state;
    const {seen,active,playing}=state;
    const turn = (i,auto) => ({
      phase:'months',active:i,playing:auto,seen:seen.includes(i)?seen:[...seen,i]
    });
    switch(action) {
      case 'select':
        if (!Number.isInteger(index) || index<0 || index>=12) return state;
        return index===active ? {...state,active:-1,playing:false} : turn(index,false);
      case 'back': {
        if(!seen.length) return start();
        const previous=seen.slice(0,-1);
        return {...start(),active:previous.at(-1)??-1,seen:previous};
      }
      case 'pause': return {...state,playing:false};
      case 'play':
        if(playing) return {...state,playing:false};
        if(active>=0 && seen.length<12) return {...state,playing:true};
        break;
      case 'next':
      case 'tick': break;
      default: return state;
    }
    if(seen.length===12) return {...state,phase:'midnight',active:-1,playing:false};
    const first=Array.from({length:12},(_,i)=>i).find(i=>!seen.includes(i));
    return turn(first,action==='play'||action==='tick');
  }
  const story = {start,update};
  if(typeof module!=='undefined') module.exports=story;
  else window.Story=story;
})();

;
// A single set of ink strokes follows the sun all the way from yawn to sleep.
(() => {
  'use strict';
  const duration = 5000;
  // One brow and eye (mirrored on the right), nose height, cheek ink, then
  // mouth centre x, top, half-width, depth, curve of the upper lip.
  const yawn    = [-15,-19,-12,-29,-6,-18, -10,-3,-10,0,-10,1,   13,0,  0,34,2.7,25,-3];
  const blink   = [-15,-15,-11,-19,-6,-15,-15,-1,-11,1,-7,-1,   10,0,  0,28,3,10,-2];
  const wonder  = [-19,-27,-13,-37,-7,-24,-13,-9,-13,-5,-13,1,   7,.4, 0,19,5,22,-6];
  const grin    = [-22,-23,-18,-16,-12,-14,-23,-7,-8,-2,-23,0,   9,1,  0,18,8,75,5];
  const beaming = [-23,-29,-16,-36,-10,-23,-13,-9,-13,-4,-13,1,  6,1,  0,15,8,68,5];
  const soft    = [-18,-17,-14,-22,-8,-15,-18,-2,-13,3,-8,-2,    6,.6, 0,17,9,5,9];
  const sleep   = [-15,-10,-12,-11,-8,-12,-14,-6,-11,-7,-8,-7,   1,0,  8,23,2.6,5,-3];
  const peek    = [-17,-9,-11,-8,-5,-7,   -11,-4,-11,-2,-11,0,    3,0,  0,15,6,0,-3];

  function ramp(t, start, end) {
    const x=Math.max(0,Math.min(1,(t-start)/(end-start)));
    return x*x*(3-2*x);
  }
  function mix(a,b,t) {
    return a.map((v,i)=>v+(b[i]-v)*t);
  }
  // Two short glances between laughs. The last smile lingers as the arms settle.
  const cues=[
    [0,yawn],[150,blink],[360,wonder],[675,grin],
    [1490,grin],[1650,beaming],[1990,beaming],[2160,grin],
    [3060,grin],[3230,beaming],[3620,beaming],[3820,grin],
    [duration-850,grin],[duration-170,soft],[duration,soft]
  ];
  function at(t) {
    for(let i=1;i<cues.length;i++) {
      const [end,b]=cues[i], [start,a]=cues[i-1];
      if(t<=end) return a===b ? a : mix(a,b,ramp(t,start,end));
    }
    return soft;
  }
  // One sideways step per bounce. Ease into the dance after the blinds open,
  // then settle at the centre before the sleepy smile.
  function sway(t) {
    const moving=ramp(t,540,1260)*(1-ramp(t,duration-1300,duration-300));
    return 18*moving*Math.sin((t-810)*Math.PI/1000);
  }
  if(typeof module!=='undefined') {
    module.exports={at,duration,yawn,grin,soft,sway};
    return;
  }

  const $=id=>document.getElementById(id);
  const parts={};
  for(const id of ['brows','eye-lines','creases','nose','mouth','cheeks','body','arms','left-arm','right-arm','rays']) parts[id]=$(id);
  let current=yawn;
  function face(row) {
    const [ax,ay,bx,by,cx,cy, ex,ey,fx,fy,gx,gy, nose,blush, x,y,w,h,bend]=row;
    const pair=(a,b,c,d,e,f)=>'M'+[a,b]+'Q'+[c,d,e,f]+'M'+[-a,b-1]+'Q'+[-c,d-1,-e,f-1];
    parts.brows.setAttribute('d',pair(ax,ay,bx,by,cx,cy));
    parts['eye-lines'].setAttribute('d',pair(ex,ey,fx,fy,gx,gy));
    const squint=Math.max(0,(fx-ex)/15);
    parts.creases.setAttribute('d','M-23 -3L-15 -2M23 -4L15 -3');
    parts.creases.style.opacity=squint*squint;
    parts.nose.setAttribute('d','M0 '+nose+'l.4 1.5');
    parts.cheeks.style.opacity=blush;
    const bottom=y+h;
    const shoulder=y+h*.63;
    parts.mouth.setAttribute('d','M'+[x-w,y]+'Q'+[x,y+bend,x+w,y]+
      'C'+[x+w*1.15,shoulder,x+w,bottom,x,bottom]+
      'C'+[x-w,bottom,x-w*1.15,shoulder,x-w,y]+'Z');
    current=row;
  }
  function pose(lift, bounce, wave, lean, shift=0) {
    parts.body.setAttribute('transform','translate('+shift+' '+bounce+') rotate('+lean+')');
    parts.arms.style.opacity=Math.min(1,lift*2);
    parts['left-arm'].setAttribute('transform','rotate('+(-87*(1-lift)+wave)+' -114 -22)');
    parts['right-arm'].setAttribute('transform','rotate('+(87*(1-lift)-wave*.91)+' 102 -21)');
    parts.rays.style.opacity=lift;
    parts.rays.setAttribute('transform','scale('+(.79+.21*lift-bounce*.003)+')');
  }
  function celebrate(t, reduced) {
    if(reduced) {face(grin);pose(1,0,0,0);return;}
    const lift=ramp(t,230,720)*(1-ramp(t,duration-800,duration-70));
    const beat=(t-310)/1000*Math.PI*2;
    const bob=lift*Math.sin(beat)*7;
    const dip=6*(ramp(t,0,180)-ramp(t,180,430));
    const shift=sway(t);
    pose(lift,dip-bob,lift*8*Math.sin(beat*1.9),shift*.12,shift);
    const row=at(t);
    if(row!==current) face(row);
  }
  let tween;
  function rest(phase,awake,reduced) {
    cancelAnimationFrame(tween);
    const from=current, goal=phase==='months'?yawn:awake?peek:sleep;
    const length=phase==='months'?390:awake?155:470;
    const start=performance.now();
    pose(0,0,0,0);
    function frame(now) {
      const progress=ramp(now,start,start+length);
      if(progress===1 || reduced || from===goal) return face(goal);
      face(mix(from,goal,progress));
      tween=requestAnimationFrame(frame);
    }
    frame(start);
  }
  function begin() {cancelAnimationFrame(tween);}
  window.Sun={duration,begin,celebrate,rest};
})();

;
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const greeting=$('greeting'), editor=$('wish-editor');
  const lines=[...greeting.children], fields=[...editor.querySelectorAll('input')];
  const original=lines.map(line=>line.textContent);
  const key='turn-the-year-wish-2027';
  let wish=original, persistent=true;
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    // Previous versions also saved the default pair after “Use original”.
    const oldDefault=saved?.[0]==='Good night.' && saved?.[1]==='Happy New Year!';
    if(!oldDefault && Array.isArray(saved)&&saved.length===2&&saved.every(s=>typeof s==='string'&&s.length<=32)&&saved.some(Boolean)) wish=saved;
  } catch { persistent=false; }

  function show() {
    const context=document.createElement('canvas').getContext('2d');
    context.font='300 100px '+getComputedStyle(document.documentElement).fontFamily;
    lines.forEach((line,i)=>{
      const text=wish[i];
      line.hidden=!text;
      line.textContent=text;
      const width=context.measureText(text).width;
      // Keep long wishes inside the paper, including wide characters and emoji.
      line.style.setProperty('--limit',8000/Math.max(1,width)+'cqw');
      line.style.setProperty('--letters',Math.max(1,Array.from(text).length));
    });
    greeting.hidden=false;
    $('write').hidden=false;
    $('announce').textContent=wish.join(' ');
  }
  function hide() {
    greeting.hidden=true;
    $('write').hidden=true;
    if(editor.open) editor.close();
  }
  function fill(values) {
    fields.forEach((field,i)=>{field.value=values[i];field.placeholder=original[i];});
  }
  $('write').onclick=()=>{
    fill(wish);
    $('wish-privacy').textContent=persistent?'Your wish stays in this browser.':'This wish lasts until you reload.';
    editor.showModal();
    fields[0].select();
  };
  $('wish-cancel').onclick=()=>editor.close();
  $('wish-default').onclick=()=>{fill(original);fields[0].select();};
  $('wish-form').onsubmit=event=>{
    event.preventDefault();
    const values=fields.map(field=>field.value.trim());
    wish=values.some(Boolean)?values:original;
    try { localStorage.setItem(key,JSON.stringify(wish)); }
    catch { persistent=false; }
    editor.close();
    show();
    for(const animation of greeting.getAnimations({subtree:true})) {
      animation.currentTime=0;
      animation.play();
    }
  };
  window.YearWish={show,hide};
})();

;
// A print of the twelve daylight blinds. Only the paper texture, paths and
// color stops enter the print, never an album image, location or message.
(() => {
  'use strict';
  const paper='#fff9f0',ink='#494341';
  function print(ctx,months,art) {
    ctx.scale(2,2);
    ctx.fillStyle=paper;
    ctx.fillRect(0,0,1080,1080);
    ctx.strokeStyle=ink;
    ctx.lineCap=ctx.lineJoin='round';
    function line(d,width=2,fill) {
      const path=new Path2D(d);
      if(fill) {ctx.fillStyle=fill;ctx.fill(path);}
      ctx.lineWidth=width;
      ctx.stroke(path);
    }
    function text(value,x,y,size,align='left',spacing=0) {
      ctx.fillStyle=ink;
      ctx.font='300 '+size+'px "Compagnon Light", monospace';
      ctx.textAlign=align;
      ctx.letterSpacing=spacing+'px';
      ctx.fillText(value,x,y);
    }

    text('2026 in Color',65,148,87,'left',-3.5);

    line(art.border(64,204,952,26,4,7),2.5);
    line('M75 211v12M1005 211v12',2.3);
    months.forEach((stops,i)=>{
      ctx.save();
      ctx.translate(111+78*i,0);
      const fill=ctx.createLinearGradient(0,235,0,884);
      for(const stop of stops) fill.addColorStop(stop.offset,stop.color);
      line(art.bladePath(i,31,235,884,20),2.35,stops.length?fill:paper);
      line('M-4 222Q-4 216 0 216Q4 216 4 222L4 245Q4 251 0 251Q-4 251-4 245Z',2.35,paper);
      text(art.two(i+1),0,847,31,'center',-1);
      ctx.restore();
    });

    text('TURN THE YEAR',66,1015,27,'left',2);
    text('23:59',775,1015,28);
    line('M878 1006L911 1006M902 998L911 1006L902 1014',2.2);
    text('00:01',1014,1015,28,'right');

    ctx.fillStyle=ctx.createPattern(art.paperTexture,'repeat');
    ctx.globalAlpha=.48;
    ctx.fillRect(0,0,1080,1080);
    ctx.globalAlpha=1;
    // Leave these samples untextured so an eyedropper can pick the exact inks.
    months.forEach((stops,i)=>stops.forEach(({color},j)=>{
      ctx.fillStyle=color;
      ctx.beginPath();
      ctx.arc(111+78*i+(j-(stops.length-1)/2)*23,924,9.5,0,2*Math.PI);
      ctx.fill();
    }));
  }

  async function png(months,art) {
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=2160;
    try {
      print(canvas.getContext('2d'),months,art);
      return await new Promise((resolve,reject)=>canvas.toBlob(blob=>
        blob ? resolve(blob) : reject(new Error('PNG encoding failed')),'image/png'));
    } finally {
      canvas.width=canvas.height=0;
    }
  }

  function init(tintsReady) {
    const $=id=>document.getElementById(id);
    const dialog=$('palette-dialog'),image=$('palette-image'),status=$('palette-status');
    const actions=$('palette-actions'),download=$('palette-download'),copy=$('palette-copy');
    const copyLabel=$('palette-copy-label');
    let session=0,url,card;
    function clear() {
      session++;
      image.hidden=actions.hidden=true;
      image.removeAttribute('src');
      download.removeAttribute('href');
      if(url) URL.revokeObjectURL(url);
      url=card=null;
    }
    $('palette-close').onclick=()=>dialog.close();
    dialog.onclose=()=>{if(!dialog.open) clear();};
    $('palette-button').onclick=async()=>{
      clear();
      const current=session;
      status.textContent='Gathering your colors…';
      dialog.showModal();
      try {
        await Promise.all([tintsReady,document.fonts.ready]);
        if(current!==session || !dialog.open) return;
        const months=window.Drawing.paletteStops();
        const blob=await png(months,window.Drawing);
        if(current!==session || !dialog.open) return;
        card=blob;
        url=URL.createObjectURL(blob);
        image.src=url;
        await image.decode();
        if(current!==session || !dialog.open) return;
        download.href=url;
        copy.hidden=!navigator.clipboard?.write || !window.ClipboardItem;
        copyLabel.textContent='Copy image';
        copy.disabled=false;
        status.textContent=months.some(colors=>colors.length)?'':'Add photos to color the months. Each blank month keeps its paper color.';
        image.hidden=actions.hidden=false;
      } catch {
        if(current!==session || !dialog.open) return;
        clear();
        status.textContent='Couldn’t make this color card. Close it and try again.';
      }
    };
    copy.onclick=async()=>{
      if(!card || copy.disabled) return;
      const current=session;
      copy.disabled=true;
      try {
        await navigator.clipboard.write([new ClipboardItem({'image/png':card})]);
        if(current===session) {
          copyLabel.textContent='Copied!';
          status.textContent='';
        }
      } catch {
        if(current===session) {
          copyLabel.textContent='Copy image';
          status.textContent='Copy unavailable. Choose Download PNG to save the image.';
        }
      } finally {
        if(current===session) copy.disabled=false;
      }
    };
  }
  window.YearCard={init};
})();

;
// A travelling gust gives each hanging strip an impulse, then lets it settle.
(() => {
  'use strict';
  function gust(direction, strength, idle=false, random=Math.random) {
    const power=Math.max(0,Math.min(1,strength));
    const sweep=idle ? 970+random()*470 : 440-180*power;
    const peak=idle ? 3.5+2*power : 11+9*power;
    const centre=random()*11;
    const blades=Array.from({length:12},(_,i)=>{
      const distance=direction<0 ? 11-i : i;
      const reach=idle ? 1-.6*Math.abs(i-centre)/11 : 1;
      return {delay:sweep*distance/11, amplitude:direction*peak*reach*(.83+.17*random()),
        period:(idle ? 1630 : 1110)*(1+.15*random())};
    });
    const tail=idle ? 3400 : 2420;
    return {
      duration:sweep+tail,
      sample(i,elapsed) {
        const {delay,amplitude,period}=blades[i];
        const age=elapsed-delay;
        if(age<=0 || age>=tail) return 0;
        // Damped pendulum, with a soft onset and an exact return to rest.
        const t=age/period;
        const decay=Math.exp(-2.48*t)*Math.min(1,age/95,(tail-age)/340);
        return amplitude*1.72*Math.sin(2*Math.PI*t)*decay;
      }
    };
  }

  // Integral of a soft-edged brush. Taking the difference at the two ends
  // of a mouse movement also catches strips between sparse pointer events.
  function coverage(x,cx,radius) {
    const u=Math.max(-1,Math.min(1,(x-cx)/radius));
    return u*(.75-.25*u*u);
  }

  // Keep just two motion components per strip, even for a high-rate mouse.
  // An impulse changes the swing speed without jumping the paper's position.
  function advance(tip,now) {
    const dt=now-tip.at;
    if(dt<=0) return;
    tip.at=now;
    const angle=dt*.0066, decay=Math.exp(-dt*.0032);
    const c=Math.cos(angle)*decay, s=Math.sin(angle)*decay;
    const {x,v}=tip;
    tip.x=x*c+v*s;
    tip.v=v*c-x*s;
    if(Math.abs(tip.x)+Math.abs(tip.v)<.035) tip.x=tip.v=0;
  }

  function create(sway) {
    let enabled=false, frame, timer, pointer;
    const waves=[];
    const tips=Array.from({length:12},()=>({x:0,v:0,at:0}));
    function leave() {pointer=null;}
    function brush(x,time,rows) {
      if(!enabled) return;
      const from=pointer;
      if(!from || time-from.time>140 || time<from.time) {pointer={x,time};return;}
      const distance=Math.abs(x-from.x);
      if(distance<1.5) return;
      pointer={x,time};
      const speed=distance/Math.max(1,time-from.time);
      const force=10+22*Math.min(1,speed/1.3);
      const now=performance.now();
      for(let i=0;i<tips.length;i++) {
        const {cx,gap}=rows[i],radius=Math.max(76,gap*.64);
        const delta=coverage(x,cx,radius)-coverage(from.x,cx,radius);
        if(!delta) continue;
        const tip=tips[i];
        advance(tip,now);
        tip.v=Math.max(-36,Math.min(36,tip.v+force*delta));
      }
      if(!frame) frame=requestAnimationFrame(animate);
      idleAfter(5100+Math.random()*4600);
    }
    function idleAfter(ms) {
      clearTimeout(timer);
      timer=setTimeout(()=>blow(Math.random()<.5 ? -1 : 1, Math.random(),true),ms);
    }
    function animate(now) {
      frame=null;
      for(let i=waves.length-1;i>=0;i--) {
        if(now-waves[i].start>=waves[i].duration) waves.splice(i,1);
      }
      let swinging=false;
      for(let i=0;i<tips.length;i++) {
        const tip=tips[i];
        if(tip.x || tip.v) advance(tip,now);
        if(tip.x || tip.v) swinging=true;
        let offset=tip.x;
        for(const wave of waves) offset+=wave.sample(i,now-wave.start);
        sway(i,Math.max(-20,Math.min(20,offset)));
      }
      if(waves.length || swinging) frame=requestAnimationFrame(animate);
    }
    function blow(direction,strength=.65,idle=false) {
      if(!enabled) return;
      waves.push({...gust(direction,strength,idle),start:performance.now()});
      if(!frame) frame=requestAnimationFrame(animate);
      idleAfter(5100+Math.random()*4600);
    }
    function enable(value) {
      if(enabled===value) return;
      enabled=value;
      if(enabled) {idleAfter(750+Math.random()*900);return;}
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame=null;
      waves.length=0;
      leave();
      tips.forEach((tip,i)=>{tip.x=tip.v=0;sway(i,0);});
    }
    return {blow,enable,brush,leave};
  }
  const api={gust,create};
  if(typeof module!=='undefined') module.exports=api;
  else window.YearWind=api;
})();

;
// A page is picked up, carried and released. An open hand is always free
// to travel back, regardless of its speed or how long the reader pauses.
(() => {
  'use strict';
  const pinchAt=.32, openAt=.56, lossLimit=520;
  const clamp=value=>Math.min(1,Math.max(0,value));

  // Also runs inside the worker. Keep the 21 landmarks there: the only new
  // measurement is the thumb/index span as a fraction of the palm size.
  function measurePalm(points,aspect) {
    if(points?.length!==21 || !Number.isFinite(aspect) || aspect<=0) return null;
    const anchors=[0,5,9,13,17].map(i=>points[i]);
    const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y);
    if(!anchors.every(valid)) return null;
    const [wrist,index,middle,ring,little]=anchors;
    const distance=(a,b)=>Math.hypot(a.x-b.x,(a.y-b.y)/aspect);
    const size=Math.max(distance(index,little),distance(wrist,middle));
    const x=(4*wrist.x+index.x+middle.x+ring.x+little.x)/8;
    const y=(4*wrist.y+index.y+middle.y+ring.y+little.y)/8;
    const pinch=size && valid(points[4]) && valid(points[8]) ? distance(points[4],points[8])/size : null;
    return {x,y,size,pinch};
  }

  function centerOf(palm) {
    if(!Number.isFinite(palm?.x)||!Number.isFinite(palm?.y)||
       !Number.isFinite(palm?.size)||palm.size<.03) return null;
    return {x:clamp(1-palm.x),y:clamp(palm.y)};
  }

  function create() {
    let lastTime,lastPose,previous,stray,center,mode,armed,grip,lockedUntil,pinched;
    function drop() {
      grip=null;
      armed=false;
    }
    function reset() {
      lastTime=lastPose=lockedUntil=-Infinity;
      previous=stray=center=null;
      pinched=false;
      mode='looking';
      drop();
    }
    reset();

    function drag(p) {
      const dx=p.x-grip.x, dy=p.y-grip.y;
      const travel=Math.abs(dx)/grip.width;
      const horizontal=Math.abs(dx)>=Math.abs(dy);
      // Pick a direction once. Pulling the page back cancels the gesture
      // instead of picking up a page going the other way.
      if(!grip.direction && horizontal && travel>=.48) grip.direction=Math.sign(dx);
      if(grip.direction && dx*grip.direction<=.20*grip.width) {
        drop();
        mode='open';
        return;
      }
      const reached=horizontal && travel>=(grip.reached ? .78 : 1);
      grip.reached=reached;
      grip.progress=horizontal ? Math.sign(dx)*(reached?1:Math.min(.99,travel)) : 0;
      mode=reached?'release':'dragging';
    }

    function pose(p,pinch) {
      const open=pinch>=openAt;
      // The hand can still be closed after cancelling a turn or before
      // arming one. Keep the displayed pose independent of the book state.
      if(open) pinched=false;
      else if(pinch<=pinchAt) pinched=true;
      if(p.time<lockedUntil) {
        mode='locked';
        return null;
      }
      if(!grip) {
        if(open) armed=true;
        mode=armed?'ready':'open';
        if(armed && pinch<=pinchAt) {
          // Anchor on first contact so a person can start moving immediately.
          grip={...p,width:Math.max(.085,Math.min(.16,p.size*.9)),direction:0,
            confirmed:false,progress:0,reached:false,release:null};
        }
        return null;
      }
      if(open) {
        if(!grip.release) {
          // Freeze the decision at finger separation. The next frame is often
          // already the return stroke, and must never change the direction.
          // Don't count any distance travelled open. If the camera missed
          // the return to the starting edge, err on the side of cancellation.
          if(!grip.confirmed || !grip.reached || (p.x-grip.x)*grip.direction<grip.width*.30) {
            grip=null;
            mode='ready';
            return null;
          }
          grip.release=p;
          return null;
        }
        if(p.time-grip.release.time<32) return null;
        const pace=grip.width*1000/Math.max(80,grip.release.time-grip.time);
        const turn={direction:grip.direction,strength:Math.min(1,.4+pace*.8)};
        drop();
        lockedUntil=p.time+230;
        mode='locked';
        return turn;
      }
      if(grip.release) {
        grip.release=null; // A single noisy open frame was not a release.
        if(pinch>pinchAt) return null;
      }
      if(!grip.confirmed) {
        if(p.time-grip.time<32 || pinch>pinchAt+.06) {
          if(p.time-grip.time>280) grip=null;
          return null;
        }
        grip.confirmed=true;
      }
      drag(p);
      return null;
    }

    // Only real model frames enter this state machine. Optical matches can
    // move the cursor between scans but cannot invent contact or release.
    function sample(hand,time,aspect=4/3) {
      if(!Number.isFinite(time) || time<=lastTime) return null;
      lastTime=time;
      const palm=Array.isArray(hand)?measurePalm(hand,aspect):hand;
      center=centerOf(palm);
      if(time-lastPose>lossLimit) {
        drop();
        pinched=false;
        previous=stray=null;
      }
      if(!center || !Number.isFinite(aspect) || aspect<=0) {
        center=null;
        mode=previous?'gap':'looking';
        return null;
      }
      const p={x:center.x,y:center.y/aspect,size:palm.size,time};
      const distance=other=>Math.hypot(p.x-other.x,p.y-other.y);
      const scale=other=>Math.max(p.size,other.size)/Math.min(p.size,other.size);
      if(previous && (distance(previous)>Math.min(.43,.055+.0035*(time-previous.time)) || scale(previous)>2)) {
        if(!stray || distance(stray)>.15 || scale(stray)>1.6) {
          stray=p;
          center=null;
          mode='gap';
          return null;
        }
        drop(); // Two consistent frames somewhere else: abandon the old page.
        pinched=false;
      }
      stray=null;
      previous=p;
      if(!Number.isFinite(palm.pinch) || palm.pinch<0) {
        mode='gap';
        return null;
      }
      lastPose=time;
      return pose(p,palm.pinch);
    }
    return {sample,reset,get center(){return center;},get mode(){return mode;},
      get pinched(){return pinched;},
      get progress(){return grip?.progress??0;},get locked(){return mode==='locked';}};
  }
  const api={create,measurePalm,centerOf};
  if(typeof module!=='undefined') module.exports=api;
  else window.HandSwipe=api;
})();

;
// Follow the last confirmed palm between landmark scans. A match must come
// from the current frame. Never extrapolate a swipe through an empty image.
(() => {
  'use strict';
  // A slow model can be several frames behind. Allow a little more time
  // only if the palm has remained visible between model results.
  const lifetime=680, maxLoss=360;
  function create() {
    let anchor;
    function seed(frame,hand,time) {
      anchor=null;
      if(!frame || !hand) return;
      const {width:w,height:h,data}=frame;
      // Retain the original landmark interface for callers supplying a full
      // pose. The camera passes a measured palm and never retains a pose.
      const points=Array.isArray(hand)?hand:null;
      if(points?.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.y))) return;
      const palm=points?swipe.measurePalm(points,w/h):hand;
      if(!palm) return;
      const cx=Math.round(palm.x*w), cy=Math.round(palm.y*h);
      const size=palm.size*w;
      if(!(size>=4 && size<w*.55)) return;
      const r=Math.max(4,Math.round(size*.7));
      if(!(cx>=r && cy>=r && cx<w-r && cy<h-r)) return;
      // Sparse circular patch, including the knuckle edges for contrast.
      const step=Math.max(1,Math.round(r/5)), offsets=[];
      let sum=0,squares=0;
      for(let y=-r;y<=r;y+=step) for(let x=-r;x<=r;x+=step) {
        if(x*x+y*y>r*r) continue;
        const i=((cy+y)*w+cx+x)*4;
        offsets.push(i);
        sum+=data[i+1];squares+=data[i+1]**2;
      }
      const n=offsets.length, contrast=Math.sqrt(squares/n-(sum/n)**2);
      if(contrast<6) return;
      anchor={w,h,cx,cy,r,data,points,palm,time,offsets,contrast,x:0,y:0,last:time};
    }
    function active(time) {
      if(anchor && (time-anchor.time>lifetime || time-anchor.last>maxLoss)) anchor=null;
      return !!anchor;
    }
    function locate(frame,time) {
      if(!frame || !active(time) || time<=anchor.last) return;
      const {w,h,cx,cy,r,data,points,palm,offsets,contrast,x,y,last}=anchor;
      if(frame.width!==w || frame.height!==h) return;
      const next=frame.data;
      // Restrict the search to plausible travel since the last good match.
      const dx=Math.ceil(w*Math.min(.28,.022+(time-last)*.0028));
      const dy=Math.ceil(dx*.6);
      const x0=Math.max(r-cx,x-dx), x1=Math.min(w-cx-r-1,x+dx);
      const y0=Math.max(r-cy,y-dy), y1=Math.min(h-cy-r-1,y+dy);
      const n=offsets.length, limit=n*Math.min(26,contrast*.62)*3;
      let best=limit, bx,by;
      // Compare against the original model frame, never against an earlier
      // estimate. This bounds drift when the background has repeated detail.
      function error(mx,my,cap) {
        const delta=(my*w+mx)*4;
        let sum=0;
        for(let j=0;j<n;j++) {
          const a=offsets[j], b=a+delta;
          sum+=Math.abs(data[a]-next[b])+Math.abs(data[a+1]-next[b+1])+Math.abs(data[a+2]-next[b+2]);
          if(sum>=cap) break;
        }
        return sum;
      }
      const previous=error(x,y,best);
      if(previous<best) {best=previous;bx=x;by=y;}
      for(let my=y0;my<=y1 && best>0;my++) for(let mx=x0;mx<=x1;mx++) {
        const score=error(mx,my,best);
        if(score<best) {best=score;bx=mx;by=my;}
      }
      if(bx===undefined) return;
      // Reject a second equally plausible location, including static scenery.
      const unique=best*1.16+n*3;
      for(let my=y0;my<=y1;my++) for(let mx=x0;mx<=x1;mx++) {
        if(Math.abs(mx-bx)<=2 && Math.abs(my-by)<=2) continue;
        if(error(mx,my,unique)<unique) return;
      }
      anchor.x=bx;anchor.y=by;anchor.last=time;
      if(points) return points.map(p=>({x:p.x+bx/w,y:p.y+by/h}));
      return {x:palm.x+bx/w,y:palm.y+by/h,size:palm.size};
    }
    return {seed,locate,active};
  }

  // Downsample locally to a tiny canvas. No full camera readback or history.
  function sampler() {
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
    if(!ctx) return null;
    return video=>{
      const w=112,h=Math.max(1,Math.min(168,Math.round(w*video.videoHeight/video.videoWidth)));
      if(canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
      ctx.drawImage(video,0,0,w,h);
      return ctx.getImageData(0,0,w,h);
    };
  }
  const swipe=typeof module!=='undefined'?require('./hand-swipe.js'):window.HandSwipe;
  const api={create,sampler};
  if(typeof module!=='undefined') module.exports=api;
  else window.HandMotion=api;
})();

;
// Loaded without starting the camera or fetching the (much larger) local model.
(() => {
  'use strict';
  const captureWidth=320;
  let assets;
  function loadAssets() {
    return assets ??= new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='vendor/mediapipe/hands.js';
      script.onload=()=>{script.remove();resolve(window.YearHandAssets);};
      script.onerror=()=>{script.remove();assets=null;reject(new Error('Missing hand model'));};
      document.head.appendChild(script);
    });
  }

  // This function also runs in a classic worker. Use local blobs even on file:
  // pages, where fetching a neighbouring .wasm or .task can fail CORS checks.
  async function makeModel(data) {
    async function unpack(base64,type) {
      const bytes=Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64)
        : Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const buffer=await new Response(stream).arrayBuffer();
      return type ? URL.createObjectURL(new Blob([buffer],{type})) : new Uint8Array(buffer);
    }
    const js='text/javascript';
    const [sdk,loader,wasm,model]=await Promise.all([unpack(data.sdk,js),unpack(data.loader,js),
      unpack(data.wasm,'application/wasm'),unpack(data.model)]);
    try {
      if(typeof importScripts==='function') importScripts(sdk);
      else if(!self.Vision) await new Promise((resolve,reject)=>{
        const tag=document.createElement('script');
        tag.src=sdk;
        tag.onload=()=>{tag.remove();resolve();};
        tag.onerror=()=>{tag.remove();reject(new Error('Cannot load vision runtime'));};
        document.head.appendChild(tag);
      });
      return await self.Vision.HandLandmarker.createFromOptions({
        wasmLoaderPath:loader, wasmBinaryPath:wasm, crossOriginStorage:false
      },{
        baseOptions:{modelAssetBuffer:model,delegate:'CPU'}, runningMode:'VIDEO',
        numHands:1, minHandDetectionConfidence:.48, minHandPresenceConfidence:.4, minTrackingConfidence:.4
      });
    } finally {
      for(const url of [sdk,loader,wasm]) URL.revokeObjectURL(url);
    }
  }
  function workerLoop() {
    let model;
    self.onmessage=async({data})=>{
      try {
        if(data.assets) {
          model=await makeModel(data.assets);
          self.postMessage({ready:true});
        } else {
          // Only a palm and a scalar pinch distance leave the worker.
          const hand=measurePalm(model.detectForVideo(data.image,data.time).landmarks[0],data.aspect);
          self.postMessage({hand});
        }
      } catch(error) { self.postMessage({error:error.message||'Hand tracking failed'}); }
      finally { data.image?.close(); }
    };
  }
  async function detector(signal) {
    const data=await loadAssets();
    signal.throwIfAborted();
    const {measurePalm}=window.HandSwipe;
    if(window.Worker && window.OffscreenCanvas && window.createImageBitmap) {
      const url=URL.createObjectURL(new Blob([makeModel.toString(),'\n',measurePalm.toString(),'\n(',workerLoop.toString(),')();'],{type:'text/javascript'}));
      try {
        const worker=new Worker(url);
        let pending;
        const stop=()=>{worker.terminate();pending?.reject(new Error('Stopped'));};
        signal.addEventListener('abort',stop,{once:true});
        // There is at most one frame in flight. Old frames never queue up.
        function send(payload,transfer=[]) {
          return new Promise((resolve,reject)=>{
            pending={resolve,reject};
            worker.postMessage(payload,transfer);
          });
        }
        worker.onerror=e=>{e.preventDefault();pending?.reject(new Error(e.message));};
        worker.onmessage=({data})=>data.error ? pending.reject(new Error(data.error)) : pending.resolve(data);
        try { await send({assets:data}); }
        catch(error) {
          signal.removeEventListener('abort',stop);
          stop();
          throw error;
        }
        let direct=!!window.VideoFrame;
        return async(video,time,aspect)=>{
          // Some cameras ignore the requested dimensions.
          const scale=Math.min(1,captureWidth/Math.max(video.videoWidth,video.videoHeight));
          // Transfer the native frame instead of copying pixels on the UI
          // thread. Some browsers support VideoFrame but not worker transfer.
          if(direct && scale===1) {
            let frame;
            try {
              frame=new VideoFrame(video);
              return await send({image:frame,time,aspect},[frame]);
            } catch {
              frame?.close();
              signal.throwIfAborted();
              direct=false;
            }
          }
          const image=scale===1 ? await createImageBitmap(video) : await createImageBitmap(video,{
            resizeWidth:Math.round(video.videoWidth*scale),resizeHeight:Math.round(video.videoHeight*scale)
          });
          if(signal.aborted) {image.close();signal.throwIfAborted();}
          return send({image,time,aspect},[image]);
        };
      } catch {
        // File origins can block workers, or a worker may lack a WebGL context.
      } finally { URL.revokeObjectURL(url); }
    }
    signal.throwIfAborted();
    const model=await makeModel(data);
    if(signal.aborted) {model.close();signal.throwIfAborted();}
    signal.addEventListener('abort',()=>model.close(),{once:true});
    const scan=(video,time,aspect)=>({hand:measurePalm(model.detectForVideo(video,time).landmarks[0],aspect)});
    scan.onMain=true;
    return scan;
  }

  function create(turn,status,inspect) {
    let session;
    function stop() {
      if(!session) return;
      const current=session;
      session=null;
      current.abort();
      status('off');
    }
    async function start() {
      if(session) return;
      if(!navigator.mediaDevices?.getUserMedia || !window.DecompressionStream) {
        status('error','Open this page in a recent Safari or Chrome on localhost or HTTPS to use the camera.');
        return;
      }
      const controller=session=new AbortController(), {signal}=controller;
      const video=document.createElement('video');
      video.muted=true;
      video.playsInline=true;
      let timer, callback, last=-1, previousStatus;
      function fail(message) {
        if(signal.aborted) return;
        stop();
        status('error',message);
      }
      status('asking');
      try {
        const stream=await navigator.mediaDevices.getUserMedia({
          video:{facingMode:'user',width:{ideal:captureWidth},height:{ideal:captureWidth*.75},frameRate:{ideal:30}},audio:false
        });
        const release=()=>stream.getTracks().forEach(track=>track.stop());
        if(signal.aborted) {release();return;}
        signal.addEventListener('abort',()=>{
          clearTimeout(timer);
          if(callback!=null) video.cancelVideoFrameCallback(callback);
          release();
          video.srcObject=null;
        },{once:true});
        stream.getVideoTracks()[0].onended=()=>fail('The camera stopped. You can reconnect or swipe on the window.');
        video.srcObject=stream;
        status('loading');
        const timeout=setTimeout(()=>fail('The hand tracker took too long. Try again or swipe on the window.'),25000);
        signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
        const [scan]=await Promise.all([detector(signal),video.play()]);
        clearTimeout(timeout);
        const tracker=window.HandSwipe.create();
        const motion=window.HandMotion?.create();
        let capture;
        try { capture=window.HandMotion?.sampler(); } catch { /* Landmark-only fallback. */ }
        let busy=false, lastScan=-Infinity, delivered=-Infinity, seen=-Infinity;
        let cooldown=0, cursor;
        const scanInterval=()=>Math.max(cooldown,tracker.mode==='looking'?100:tracker.locked?85:55);
        let videoFrames=!!video.requestVideoFrameCallback;
        status('looking');
        previousStatus='looking';
        function observe(hand,now,aspect) {
          // The model is single-flight, but a newer optical position may
          // already be visible. Apply finger state without rewinding the cursor.
          const swipe=tracker.sample(hand,now,aspect);
          const mode=tracker.mode;
          if(tracker.center) seen=now;
          if(mode!==previousStatus && (mode!=='gap' || now-seen>220)) {
            status(mode);
            previousStatus=mode;
          }
          if(now>=delivered) {
            cursor=tracker.center;
            delivered=now;
          }
          inspect?.(cursor,mode,tracker.progress,tracker.pinched);
          if(swipe) turn(swipe.direction,swipe.strength);
        }
        function schedule(delay) {
          if(signal.aborted) return;
          // Follow decoded frames, including on cameras with uneven delivery.
          // Some engines suppress video callbacks on a detached video element.
          if(capture && videoFrames) {
            callback=video.requestVideoFrameCallback((_,meta)=>{
              callback=null;
              clearTimeout(timer);
              frame(meta.mediaTime).catch(failed);
            });
            delay=160;
          }
          timer=setTimeout(()=>{
            if(callback!=null) {
              video.cancelVideoFrameCallback(callback);
              videoFrames=false;
            }
            callback=null;
            frame().catch(failed);
          },delay);
        }
        async function frame(mediaTime=video.currentTime) {
          if(signal.aborted) return;
          const started=performance.now();
          if(video.readyState<2 || !video.videoWidth || !video.videoHeight || mediaTime<=last) return schedule(18);
          last=mediaTime;
          const now=mediaTime*1000, aspect=video.videoWidth/video.videoHeight;
          const active=capture && now-seen<300 && motion.active(now);
          const due=!busy && now-lastScan>=scanInterval()-3;
          let pixels;
          if(capture && (due || active)) {
            try {pixels=capture(video);} catch {capture=null;}
          }
          if(active && pixels && (!due || !scan.onMain)) {
            const matched=motion.locate(pixels,now);
            if(matched) {
              cursor=window.HandSwipe.centerOf(matched);
              delivered=now;
              inspect?.(cursor,previousStatus,tracker.progress,tracker.pinched);
            }
          }
          // Keep processing small patches while the single model scan is
          // in flight. The patch cannot tell whether the fingers have opened.
          const concurrent=!!capture;
          if(concurrent) schedule(25);
          if(due && !signal.aborted) {
            busy=true;
            lastScan=now;
            try {
              const {hand}=await scan(video,now,aspect);
              if(signal.aborted) return;
              // On browsers without workers, keep time for animation and
              // cheap motion samples even if a full scan blocks for 100ms.
              if(scan.onMain) cooldown=Math.min(350,(performance.now()-started)*2.5);
              observe(hand,now,aspect);
              if(pixels && tracker.center) motion.seed(pixels,hand,now);
            } finally {busy=false;}
          }
          if(!concurrent) {
            schedule(Math.max(8,scanInterval()-(performance.now()-started)));
          }
        }
        const failed=()=>fail('Hand tracking stopped. Try again or swipe on the window.');
        await frame();
      } catch(error) {
        if(error.name==='NotAllowedError') fail('Camera access is off. Allow it in your browser settings, or swipe on the window.');
        else if(error.name==='NotFoundError'||error.name==='NotReadableError') fail('No camera available. Check whether another app is using it.');
        else fail('Hand tracking couldn’t start. Try a recent Safari or Chrome, or swipe on the window.');
      }
    }
    return {start,stop,get active(){return !!session;}};
  }
  window.YearCamera={create};
})();

;
// The page and the corner map share one mirrored position and one hand pose.
// Only the small map keeps a history. None of this feeds back into recognition.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('hand-layer'), marker=$('hand-marker'), cursor=$('hand-cursor');
  const icon=$('hand-icon'), miniature=$('hand-miniature'), pose=$('hand-pose');
  const xLabel=$('hand-x'), yLabel=$('hand-y');
  const direction=$('hand-direction'), ring=$('hand-progress');
  const canvas=$('hand-trail'), ctx=canvas.getContext('2d');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const lifetime=900, hold=180, fade=190;
  const clamp=n=>Math.min(1,Math.max(0,n));
  const path=[];
  let width,height,margin,scale,target,position,frame,demo;
  let live=false,seen=-Infinity,painted=-Infinity,mapped=-Infinity,reported=-Infinity;

  function fit() {
    width=window.innerWidth;
    height=window.innerHeight;
    const size=Math.min(76,Math.max(62,width*.05));
    cursor.style.width=size+'px';
    margin=Math.ceil(size*.67); // Leave room for the arrow at either edge.
    scale=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.round(canvas.clientWidth*scale);
    canvas.height=Math.round(canvas.clientHeight*scale);
    ctx.lineCap='round';
    ctx.strokeStyle='#246ee7';
    path.length=0;
    mapped=-Infinity;
    position=null;
  }
  function reset() {
    if(frame!=null) cancelAnimationFrame(frame);
    frame=target=position=demo=null;
    path.length=0;
    painted=seen=mapped=reported=-Infinity;
    cursor.hidden=marker.hidden=true;
    panel.hidden=!live;
    delete panel.dataset.pinched;
    delete cursor.dataset.cue;
    pose.textContent='No hand';
    xLabel.textContent=yLabel.textContent='—';
    if(!live) canvas.width=canvas.height=0;
    else if(canvas.width) ctx.clearRect(0,0,canvas.width,canvas.height);
  }
  function show(on) {
    if(live===on && !demo) return;
    live=on;
    reset();
    if(live) fit();
  }

  function paintHand({x,y},alpha) {
    const {pinched,mode,progress}=target;
    const cue=pinched && (mode==='dragging'||mode==='release') ? mode : null;
    if(panel.dataset.pinched!==String(pinched)) {
      panel.dataset.pinched=String(pinched);
      const ref=pinched?'#palm-held':'#palm-open';
      icon.setAttribute('href',ref);
      miniature.setAttribute('href',ref);
      pose.textContent=pinched?'Pinched':'Open';
    }
    if(cue) {
      cursor.dataset.cue=cue;
      direction.setAttribute('transform','translate(40 40) scale('+(progress<0?-1:1)+' 1)');
      ring.setAttribute('stroke-dashoffset',100*(1-Math.abs(progress)));
    } else if(cursor.dataset.cue) delete cursor.dataset.cue;

    const inset=(n,span)=>Math.max(margin,Math.min(span-margin,n*span));
    cursor.style.transform='translate3d('+inset(x,width)+'px,'+inset(y,height)+'px,0)';
    marker.style.transform='translate3d('+x*100+'%,'+y*100+'%,0)';
    cursor.style.opacity=marker.style.opacity=canvas.style.opacity=alpha;
    cursor.hidden=marker.hidden=false;
  }

  function mapTrail(now,p) {
    const w=canvas.width,h=canvas.height;
    if(reduced.matches) {
      if(path.length) ctx.clearRect(0,0,w,h);
      path.length=0;
      return;
    }
    if(now-mapped<30) return;
    mapped=now;
    const last=path.at(-1);
    if(last && Math.hypot((last.x-p.x)*w,(last.y-p.y)*h)<.6) {
      last.time=now;
      if(path.length===1) return;
    } else path.push({x:p.x,y:p.y,time:now});
    while(path.length && now-path[0].time>=lifetime) path.shift();
    ctx.clearRect(0,0,w,h);
    for(let i=1;i<path.length;i++) {
      const a=path[i-1],b=path[i],weight=1-(now-a.time)/lifetime;
      ctx.lineWidth=(.7+1.8*weight)*scale;
      ctx.globalAlpha=weight*.92;
      ctx.beginPath();
      ctx.moveTo(a.x*w,a.y*h);
      ctx.lineTo(b.x*w,b.y*h);
      ctx.stroke();
    }
  }

  function demonstrate(now) {
    // Show the open hand, grasp, then let go before returning along a lower arc.
    const ms=now-demo.start;
    const carry=clamp((ms-300)/530), back=clamp((ms-1185)/470);
    const t=carry-back;
    target={x:.5+.15*Math.cos(Math.PI*t),y:.52+(back>0 ? .055 : -.075)*Math.sin(Math.PI*t),
      mode:ms>=1035?'locked':carry===1?'release':'dragging',progress:-carry,pinched:ms>=210&&ms<1035};
    seen=Math.min(now,demo.start+1655);
    if(ms>=1035 || reduced.matches) {
      const release=demo.onRelease;
      demo.onRelease=null;
      release?.();
      if(reduced.matches) reset();
    }
  }
  function animate(now) {
    frame=null;
    if(demo) demonstrate(now);
    if(!target) return; // Turning the final page can stop the preview synchronously.
    const elapsed=now-painted;
    const alpha=1-clamp((now-seen-hold)/fade);
    if(!alpha) return reset();
    frame=requestAnimationFrame(animate);
    if(elapsed<14) return;
    if(width!==window.innerWidth || height!==window.innerHeight) fit();
    let {x,y}=target;
    if(position && !reduced.matches) {
      const ease=1-Math.exp(-elapsed/30);
      x=position.x+(x-position.x)*ease;
      y=position.y+(y-position.y)*ease;
    }
    painted=now;
    const moved=!position || Math.hypot((x-position.x)*width,(y-position.y)*height)>.45;
    if(moved || position.pinched!==target.pinched || position.mode!==target.mode ||
        position.progress!==target.progress || position.alpha!==alpha) {
      position={...target,x,y,alpha};
      paintHand(position,alpha);
    }
    mapTrail(now,position);
    if(now-reported>=80) {
      reported=now;
      const percent=v=>Math.round(v*100)+'%';
      const a=percent(position.x),b=percent(position.y);
      if(xLabel.textContent!==a) xLabel.textContent=a;
      if(yLabel.textContent!==b) yLabel.textContent=b;
    }
  }
  function draw(center,mode,progress=0,pinched=mode==='dragging'||mode==='release') {
    if(!live || mode==='gap') return;
    if(mode==='looking'||!Number.isFinite(center?.x)||!Number.isFinite(center?.y)) {
      if(target) reset();
      return;
    }
    const now=performance.now();
    const x=clamp(center.x), y=clamp(center.y);
    if(!target || now-seen>hold || Math.hypot(x-target.x,y-target.y)>.35) {
      // Never join two disconnected detections with a line.
      position=null;
      if(path.length) ctx.clearRect(0,0,canvas.width,canvas.height);
      path.length=0;
      mapped=painted=reported=-Infinity;
    }
    target={x,y,mode,pinched,progress:Number.isFinite(progress)?Math.max(-1,Math.min(1,progress)):0};
    seen=now;
    if(frame==null) frame=requestAnimationFrame(animate);
  }
  function preview(onRelease) {
    if(live) return;
    reset();
    if(reduced.matches) return onRelease?.();
    panel.hidden=false;
    fit();
    demo={start:performance.now(),onRelease};
    frame=requestAnimationFrame(animate);
  }
  window.HandMonitor={show,draw,preview};
})();

;
(() => {
  'use strict';
  const $ = id=>document.getElementById(id);
  const art=window.Drawing, sun=window.Sun;
  const {start,update}=window.Story;
  const storage=window.YearMemories,studio=window.YearStudio,wish=window.YearWish;
  const portrait=matchMedia('(max-aspect-ratio:1/1)');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  let state=start(), photos=new Map(), rows, position, raf, timer, wink, awake=false;
  let hover=-1, closure=0;
  const stage=$('stage'), theatre=$('theatre'), editor=$('editor');
  const guide=$('wave-guide'), waveButton=$('wave'), wind=window.YearWind.create(art.sway);
  const camera=window.YearCamera.create((direction,strength)=>{
    if(!gesture && !editor.open && !guide.open && !document.hidden && state.phase==='months')
      wave(direction,strength);
  },cameraStatus,window.HandMonitor.draw);
  function syncWind() {
    const available=state.phase==='months' && !document.hidden && !editor.open && !guide.open && !state.playing;
    if(!available) {
      camera.stop();
      window.HandMonitor.show(false);
    }
    wind.enable(available && !reduced.matches);
  }
  function wave(direction,strength) {
    act(direction<0?'next':'back');
    wind.blow(direction,strength);
  }
  function showGuide(message='') {
    if(state.playing) act('pause');
    clearTimeout(timer);
    $('wave-error').textContent=message;
    $('wave-error').hidden=!message;
    guide.showModal();
    syncWind();
  }
  function cameraStatus(mode,message) {
    const live=camera.active;
    const caption={asking:'Waiting…',loading:'Loading…',looking:'Show hand',gap:'Finding…',
      open:'Open hand',ready:'Pinch',dragging:'Slide',release:'Let go',locked:'Turned'}[mode];
    window.HandMonitor.show(live && mode!=='asking' && mode!=='loading');
    if(live) waveButton.dataset.live=mode;
    else delete waveButton.dataset.live;
    $('wave-copy').textContent=live ? caption+' ×' : 'Pinch';
    waveButton.setAttribute('aria-haspopup',live?'false':'dialog');
    waveButton.setAttribute('aria-label',live?'Stop camera':'Pinch to turn');
    waveButton.dataset.tip=live?'Stop camera':'Pinch to turn';
    $('camera-status').textContent=live ? caption : 'Camera off';
    if(mode==='error' && !document.hidden && state.phase==='months') showGuide(message);
  }
  waveButton.onclick=()=>camera.active ? camera.stop() : showGuide();
  $('wave-cancel').onclick=()=>guide.close();
  $('wave-try').onclick=()=>{
    guide.close();
    syncWind();
    const before=state;
    window.HandMonitor.preview(()=>{if(state===before) wave(-1,.9);});
  };
  $('wave-start').onclick=()=>{
    guide.close();
    syncWind();
    camera.start();
  };
  guide.onclose=()=>{syncWind();schedule();};
  window.addEventListener('pagehide',()=>{camera.stop();wind.enable(false);});
  window.addEventListener('pageshow',syncWind);
  async function tintMonth(index) {
    const colors=await storage.palette(index);
    if(colors) art.tint(index,colors);
  }
  const ready=storage.load().then(data=>{
    photos=data;
    if(state.active>=0) art.makeCard(state.active,photos.get(state.active));
  });
  // Sample at most one old photo at a time, without delaying the editor.
  const tintsReady=ready.then(async()=>{for(const index of photos.keys()) await tintMonth(index);});
  window.YearCard.init(tintsReady);
  function morph(a,b,t) {
    const result={};
    for(const key in b) result[key]=a[key]+(b[key]-a[key])*t;
    return result;
  }
  function draw(duration=0) {
    cancelAnimationFrame(raf);
    const from=rows, origin=position;
    const closed=state.phase==='closed', startClosure=closure;
    const movingShutters=closed || (state.phase==='sleep' && closure>0);
    if(!movingShutters) closure=0;
    const dest=art.layout(state.active,state.phase), target=art.sunPosition(state.phase,awake,dest);
    if(hover>=0 && state.phase==='months' && state.active!==hover && !reduced.matches) {
      const blade=dest[hover];blade.w=Math.min(blade.gap-5,blade.w+10);blade.angle=.64;
    }
    const begin=performance.now();
    function frame(now) {
      const p=duration&&!reduced.matches ? Math.min(1,(now-begin)/duration) : 1;
      const ease=1-(1-p)**3;
      if(movingShutters) {
        closure=startClosure+((closed?1:0)-startClosure)*p;
        rows=art.closingLayout(closure);
      } else rows=p===1?dest:dest.map((row,i)=>morph(from[i],row,ease));
      position=p===1?target:morph(origin,target,ease);
      art.paint(rows,state,awake);
      art.sun(position);
      if(p<1) raf=requestAnimationFrame(frame);
      else if(closed && $('greeting').hidden) wish.show();
    }
    frame(begin);
  }
  // One clock for the gestures, fireworks and hand-off to 00:01. A hidden
  // tab pauses this clock instead of skipping or restarting the celebration.
  let partyFrame, partyStart=0, elapsed=0, fireworks=[];
  function stopParty() {
    cancelAnimationFrame(partyFrame);
    for(const burst of fireworks) burst.cancel();
    fireworks=[];
    $('bursts').replaceChildren();
  }
  function animateParty(now) {
    elapsed=Math.max(0,now-partyStart);
    if(elapsed>=sun.duration) {
      sun.celebrate(sun.duration,reduced.matches);
      act('finish');
      return;
    }
    if(!reduced.matches) sun.celebrate(elapsed,false);
    partyFrame=requestAnimationFrame(animateParty);
  }
  function startParty(offset=0) {
    stopParty();
    sun.begin();
    elapsed=offset;
    partyStart=performance.now()-offset;
    fireworks=art.fireworks(reduced.matches,sun.duration,offset);
    sun.celebrate(elapsed,reduced.matches);
    if(document.hidden) fireworks.forEach(b=>b.pause());
    else partyFrame=requestAnimationFrame(animateParty);
  }
  function fit() {
    wind.leave();
    art.size(portrait.matches);
    const entry=photos.get(state.active);
    if(entry?.urls.length>1||entry?.location) art.makeCard(state.active,entry);
    if(editor.open) {
      if(studio.active()) studio.draw();
      else preview();
    }
    if(state.phase==='midnight') startParty(elapsed);
    else sun.rest(state.phase,awake,reduced.matches);
    draw();
    syncWind();
  }
  function controls() {
    const {phase,playing,active}=state, party=phase==='midnight', sleep=phase==='sleep', closed=phase==='closed';
    const action=sleep||closed?'replay':playing?'pause':'play';
    const label={play:'Play the year',pause:'Pause',replay:'Replay the year'}[action];
    $('play').dataset.action=action;
    $('play').dataset.tip=label;
    $('play').setAttribute('aria-label',label);
    const next=sleep?'Close the blinds':closed?'Start over':state.seen.length===12?'Ring in 2027':'Turn a month';
    $('turn').setAttribute('aria-label',next);
    $('turn').dataset.tip=next;
    $('chain').setAttribute('aria-label',sleep?'Pull to close the blinds':closed?'Open the blinds':'Pull for the next month');
    $('chain').title=$('chain').getAttribute('aria-label');
    for(const button of $('controls').querySelectorAll('button')) button.disabled=party;
    const entry=photos.get(active);
    $('announce').textContent=party?'Midnight! Happy 2027!':sleep?'00:01. Pull the chain to close the blinds.':closed?'Closing the blinds.':active<0?'23:59. Turn the blinds.':
      [art.months[active],state.seen.length+' of 12',entry?.location,entry?.note].filter(Boolean).join('. ');
  }
  function schedule(hold=false) {
    clearTimeout(timer);
    if(hold||editor.open||guide.open||document.hidden) return;
    if(state.playing) timer=setTimeout(()=>act('tick'),1750);
    else if(state.phase==='months' && state.seen.length===12 && state.active>=0)
      timer=setTimeout(()=>act('next'),2800);
  }
  function act(action,index) {
    if(state.phase==='closed' && closure<1 && (action==='next'||action==='back')) return;
    const before=state;
    state=update(state,action,index);
    if(before===state) return;
    hover=-1;awake=false;clearTimeout(wink);
    theatre.dataset.phase=state.phase;
    const changed=before.phase!==state.phase;
    if(changed) {
      document.documentElement.classList.toggle('night',state.phase==='sleep'||state.phase==='closed');
      if(before.phase==='closed') wish.hide();
      art.clock(state.phase);
      if(state.phase==='midnight') startParty();
      else {
        stopParty();
        sun.rest(state.phase,false,reduced.matches);
      }
    }
    if(state.active!==before.active) art.makeCard(state.active,photos.get(state.active));
    syncWind();
    controls();
    const duration=state.phase==='closed'?Math.max(200,1450*(1-closure)):
      before.phase==='closed'&&state.phase==='sleep'?1100:action==='finish'?1100:changed?700:430;
    draw(duration);
    schedule(action==='pause'||(action==='play'&&before.playing));
  }
  function wake() {
    if(state.phase!=='sleep') return;
    clearTimeout(wink);
    awake=true;sun.rest('sleep',true,reduced.matches);draw(210);
    wink=setTimeout(()=>{
      awake=false;sun.rest('sleep',false,reduced.matches);draw(420);
    },1150);
  }
  art.strips.forEach(({button},i)=>{
    button.addEventListener('click',()=>act('select',i));
    button.addEventListener('pointerenter',e=>{
      if(e.pointerType!=='mouse'||state.playing||state.active!==-1||state.phase!=='months') return;
      hover=i;draw(180);
    });
    button.addEventListener('pointerleave',()=>{
      if(hover===i){hover=-1;draw(180);}
    });
  });
  $('play').addEventListener('click',()=>act('play'));
  $('turn').addEventListener('click',()=>state.phase==='months'?wave(-1,.55):act('next'));
  $('wake').addEventListener('click',wake);
  const pullChain=()=>act(state.phase==='closed'?'back':state.phase==='sleep'?'close':'next');
  $('chain').addEventListener('click',pullChain);
  document.addEventListener('keydown',event=>{
    if(editor.open||guide.open||$('wish-editor').open||$('palette-dialog').open||event.metaKey||event.ctrlKey||event.altKey||event.repeat) return;
    if(event.key==='ArrowRight'||event.key==='ArrowDown') {event.preventDefault();act('next');}
    else if(event.key==='ArrowLeft'||event.key==='ArrowUp') {event.preventDefault();act('back');}
    else if(event.key==='Escape') camera.active ? camera.stop() : act('reset');
    else if(event.code==='Space' && !event.target.closest('button,summary')) {event.preventDefault();act(state.phase==='sleep'?'close':'play');}
  });
  // An unpressed mouse brushes the paper without turning a page. Use the
  // window's coordinates, since the target button changes under the pointer.
  let gesture,ignoreClick=false;
  stage.addEventListener('pointerleave',wind.leave);
  stage.addEventListener('pointercancel',wind.leave);
  window.addEventListener('blur',wind.leave);
  stage.addEventListener('pointerdown',e=>{
    wind.leave();
    if(!e.isPrimary||e.button!==0||state.phase==='midnight')return;
    ignoreClick=false;
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,chain:e.target===$('chain'),phase:state.phase};
    if(gesture.chain) $('chain').setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove',e=>{
    if(e.pointerType==='mouse' && !e.buttons && !gesture && state.phase==='months' && !state.playing && !reduced.matches) {
      const rect=stage.getBoundingClientRect();
      wind.brush((e.clientX-rect.left)*812/rect.width,e.timeStamp,rows);
    }
    if(!gesture?.chain||gesture.id!==e.pointerId)return;
    if(gesture.phase!==state.phase) return;
    const distance=Math.max(0,e.clientY-gesture.y);
    const pull=Math.min(70,distance*812/stage.clientWidth);
    art.move($('pull'),0,-28*pull/240,1,1+pull/240);
    if(state.phase==='sleep' && !reduced.matches && (distance>4 || gesture.moved)) {
      cancelAnimationFrame(raf);
      clearTimeout(wink);
      gesture.moved=true;
      closure=Math.min(.94,distance/Math.max(95,Math.min(185,stage.clientHeight*.38)));
      rows=art.closingLayout(closure);
      art.paint(rows,state,awake);
    }
  });
  function release(e) {
    if(!gesture||gesture.id!==e.pointerId)return;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
    const isPull=gesture.chain, phase=gesture.phase, moved=gesture.moved;
    gesture=null;
    if(isPull) {
      $('pull').removeAttribute('transform');
      if(!reduced.matches) $('pull').animate([{transform:'translateY(7px)'},{transform:'translateY(0)'}],{duration:170});
    }
    if(phase!==state.phase) {ignoreClick=true;return;}
    if(moved && (e.type==='pointercancel'||dy<=12)) {
      ignoreClick=true;
      awake=false;
      sun.rest('sleep',false,reduced.matches);
      draw(320);
      return;
    }
    if(e.type==='pointercancel') return;
    if(isPull && dy>12 || !isPull && Math.abs(dx)>32 && Math.abs(dx)>Math.abs(dy)){
      ignoreClick=true;
      if(isPull) pullChain();
      else if(phase==='months') wave(Math.sign(dx),Math.min(1,.28+2*Math.abs(dx)/stage.clientWidth));
      else act(dx<0?'next':'back');
    }
  }
  window.addEventListener('pointerup',release);
  window.addEventListener('pointercancel',release);
  stage.addEventListener('click',e=>{
    if(ignoreClick && e.detail){ignoreClick=false;e.preventDefault();e.stopPropagation();}
  },true);
  document.addEventListener('visibilitychange',()=>{
    syncWind();
    if(state.phase==='midnight') {
      if(document.hidden) {
        cancelAnimationFrame(partyFrame);
        fireworks.forEach(b=>b.pause());
      } else {
        partyStart=performance.now()-elapsed;
        fireworks.forEach(b=>b.play());
        partyFrame=requestAnimationFrame(animateParty);
      }
      return;
    }
    if(document.hidden && state.playing) act('pause');
    schedule();
  });
  window.addEventListener('resize',fit);
  reduced.addEventListener('change',fit);

  // The editor stores photos in this browser only. Personal text never enters SVG markup.
  let editing=0, busy=false, confirming=false;
  const file=$('photo'),note=$('note'),place=$('location'),order=$('photo-order'),proof=$('proof'),draft=[];
  let highlightTimer, statusTimer;
  function saveStatus(message) {
    clearTimeout(statusTimer);
    $('save-status').textContent=message;
    if(message) statusTimer=setTimeout(()=>saveStatus(''),2600);
  }
  function saveError(message,allowPreview=false) {
    $('error-message').textContent=message;
    $('temporary').hidden=!allowPreview;
    $('error').hidden=false;
    $('error').scrollIntoView({block:'nearest'});
  }
  // Match by draft index, not URL or stacking order. Copies may share a source.
  function identify(i=-1,brief=false) {
    clearTimeout(highlightTimer);
    const row=order.children[i];
    order.querySelector('.matched')?.classList.remove('matched');
    row?.classList.add('matched');
    for(const layer of proof.querySelectorAll('[data-piece]')) {
      layer.classList.toggle('muted',!!row && Number(layer.dataset.piece)!==i);
    }
    if(brief) highlightTimer=setTimeout(()=>identify(),1250);
  }
  function findPhoto(event) {
    const piece=event.target.closest('[data-piece]');
    if(!piece) {identify();return;}
    const i=Number(piece.dataset.piece);
    identify(i,event.type==='click');
    order.children[i]?.scrollIntoView({block:'nearest'});
  }
  proof.onpointerover=event=>{if(event.pointerType==='mouse') findPhoto(event);};
  proof.onpointerleave=event=>{if(event.pointerType==='mouse') identify();};
  proof.onclick=findPhoto;
  function preview() {
    identify();
    art.previewPhotos(proof,draft.map(photo=>photo.url),note.value.trim(),studio.spec());
  }
  function releasePhoto(photo) {
    if(photo.file) URL.revokeObjectURL(photo.url);
  }
  function discardPreview() {
    studio.close();
    draft.forEach(releasePhoto);
    draft.length=0;
    clearTimeout(highlightTimer);
    proof.replaceChildren();
    order.replaceChildren();
    file.value='';
  }
  function changePhoto(i,step) {
    const [photo]=draft.splice(i,1);
    if(step) draft.splice(i+step,0,photo);
    else if(!draft.some(other=>other.url===photo.url)) releasePhoto(photo);
    renderDraft();
    const row=order.children[Math.min(i+step,draft.length-1)];
    const next=row?.querySelector('[data-step="'+step+'"]:enabled')||row?.querySelector('[data-step]:enabled');
    (next||$('choose-photo')).focus();
  }
  function renderDraft() {
    $('photo-strip').hidden=!draft.length;
    $('save').textContent=draft.length?'Next →':'Save setup';
    $('quick-save').hidden=!draft.length;
    $('error').hidden=true;
    $('clear').textContent=draft.length?'Remove':'Remove memory';
    $('clear').setAttribute('aria-label','Remove memory');
    confirming=false;
    preview();
    order.replaceChildren();
    draft.forEach((photo,i)=>{
      const row=document.createElement('li');
      const ref=document.createElement('button');
      ref.type='button';
      ref.className='photo-ref';
      ref.setAttribute('aria-label','Highlight photo '+(i+1));
      ref.append(art.two(i+1),art.thumbnail(photo));
      ref.onclick=()=>identify(i,true);
      row.appendChild(ref);
      row.onpointerenter=event=>{if(event.pointerType==='mouse') identify(i);};
      row.onpointerleave=event=>{if(event.pointerType==='mouse') identify();};
      row.onfocusin=event=>{if(event.target.matches(':focus-visible')) identify(i);};
      row.onfocusout=()=>identify();
      for(const [step,icon,label] of [[-1,'↑','Move photo '+(i+1)+' up'],[1,'↓','Move photo '+(i+1)+' down'],[0,'×','Remove photo '+(i+1)]]) {
        const button=document.createElement('button');
        button.type='button';
        button.textContent=icon;
        button.title=label;
        button.setAttribute('aria-label',label);
        button.dataset.step=step;
        button.disabled=i+step<0||i+step>=draft.length;
        button.onclick=()=>changePhoto(i,step);
        row.appendChild(button);
      }
      order.appendChild(row);
    });
  }
  function showMonth(i) {
    discardPreview();editing=i;
    const entry=photos.get(i);
    $('month-name').textContent=art.months[i];
    note.value=entry?.note||'';
    place.value=entry?.location||'';
    $('clear').hidden=!entry;
    $('privacy').textContent=storage.persistent?'Photos and edits stay in this browser.':'Browser storage unavailable. Saving will retry.';
    entry?.urls.forEach(url=>draft.push({url}));
    studio.reset(draft,entry?.collage);
    renderDraft();
    [...$('choices').children].forEach((b,j)=>{
      b.setAttribute('aria-pressed',String(i===j));b.classList.toggle('filled',photos.has(j));
    });
  }
  art.months.forEach((name,i)=>{
    const button=document.createElement('button');
    button.type='button';button.textContent=art.two(i+1);button.setAttribute('aria-label',name);
    button.onclick=()=>showMonth(i);
    $('choices').appendChild(button);
  });
  $('edit').onclick=async()=>{
    if(state.phase==='midnight') return;
    saveStatus('');
    camera.stop();
    if(state.playing) act('pause');
    clearTimeout(timer);
    await ready;
    showMonth(state.active>=0?state.active:Math.max(0,art.months.findIndex((_,i)=>!photos.has(i))));
    editor.showModal();
    syncWind();
  };
  $('choose-photo').onclick=()=>file.click();
  file.onchange=()=>{
    if(!file.files.length) return;
    for(const photo of file.files) draft.push({file:photo,url:URL.createObjectURL(photo)});
    file.value='';
    renderDraft();
  };
  note.oninput=()=>{if(draft.length>1) preview();};
  $('close').onclick=()=>editor.close();
  function backToPhotos() {
    if(studio.isTracing()) {studio.leaveTrace();return;}
    studio.close();
    renderDraft();
    $('save').focus({preventScroll:true});
  }
  $('photos-back').onclick=backToPhotos;
  editor.oncancel=e=>{
    if(busy||studio.active()) e.preventDefault();
    if(!busy&&studio.active()) backToPhotos();
  };
  editor.onclose=()=>{discardPreview();syncWind();schedule();};
  async function save(submit) {
    if(busy||studio.isTracing()) return;
    const remove=submit===$('clear'),temporary=submit===$('temporary');
    const sources=draft.map(photo=>photo.file||photo.url),value=note.value.trim(),location=place.value.trim();
    if(submit===$('save') && sources.length) {
      studio.open(art.months[editing]);
      return;
    }
    if(studio.active()&&!studio.loaded()) {
      saveError('A photo is still loading or unreadable. If this persists, go back and try a JPEG or PNG.');
      return;
    }
    if(!remove && !sources.length && !value && !location) {
      saveError('Add a photo, a note or a location first.');return;
    }
    busy=true;
    editor.setAttribute('aria-busy','true');
    const items=[...editor.querySelectorAll('button:enabled,input:enabled')];
    items.forEach(b=>b.disabled=true);
    const previousLabel=submit.textContent;
    if(!remove) submit.textContent=temporary?'Applying…':'Saving…';
    try {
      if(remove) {await storage.remove(editing); photos.delete(editing);}
      else photos.set(editing,await storage.save(editing,sources,value,location,studio.spec(),{temporary}));
      await tintMonth(editing);
      if(state.active===editing) {art.makeCard(editing,photos.get(editing)); controls();}
      editor.close();
      if(!remove && state.phase==='months' && state.active!==editing) act('select',editing);
      saveStatus(temporary?'Preview only · not saved':art.months[editing]+(remove?' removed':' saved in this browser'));
    } catch(error) {
      saveError(error.message,!remove && error.name==='StorageError');
    } finally {
      busy=false;items.forEach(b=>b.disabled=false);
      editor.removeAttribute('aria-busy');
      submit.textContent=previousLabel;
    }
  }
  $('memory-form').onsubmit=event=>{
    event.preventDefault();
    save(studio.active()?$('finish'):$('save'));
  };
  $('quick-save').onclick=()=>save($('quick-save'));
  $('temporary').onclick=()=>save($('temporary'));
  $('clear').onclick=()=>{
    if(confirming)save($('clear'));
    else {
      confirming=true;$('clear').textContent='Remove it?';
      $('clear').setAttribute('aria-label','Remove it?');
      $('error').hidden=true;
    }
  };
  theatre.dataset.phase=state.phase;
  art.clock(state.phase);controls();fit();
  // A direct link to the final scene still leaves the closing gesture to the viewer.
  if(location.hash==='#midnight') {
    state.seen=art.months.map((_,i)=>i);
    act('next');
  }
  // Recheck caption breaks and place widths after the local typeface loads.
  document.fonts.ready.then(()=>{
    if(state.active>=0) art.makeCard(state.active,photos.get(state.active));
    if(editor.open) studio.active()?studio.draw():preview();
  });
})();
