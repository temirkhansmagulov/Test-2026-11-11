/* Spatial Planner — UI and map wiring. */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const TYPE_META = {
    point: { icon: '📍', label: 'Point' },
    line: { icon: '╱', label: 'Line' },
    route: { icon: '↝', label: 'Route' },
    area: { icon: '⬠', label: 'Area' },
    circle: { icon: '◯', label: 'Circle' },
  };
  const STATUS_META = {
    idea: { icon: '💡', label: 'Idea' },
    planned: { icon: '🗓', label: 'Planned' },
    confirmed: { icon: '✅', label: 'Confirmed' },
    done: { icon: '✔', label: 'Done' },
  };
  const TOOL_SHAPE = { point: 'Marker', line: 'Line', route: 'Line', area: 'Polygon', rect: 'Rectangle', circle: 'Circle' };
  const TOOL_HINT = {
    point: 'Click the map to drop a point. Esc to cancel.',
    line: 'Click to add vertices. Click the last point (or double-click) to finish.',
    route: 'Click waypoints in order; the route follows roads and paths. Click the last point to finish.',
    area: 'Click to outline a region. Click the first point to close it.',
    rect: 'Press and drag — or click two corners — to draw a box.',
    circle: 'Click the centre, then click again to set the radius.',
  };

  const ui = {
    tool: 'select',
    selectedId: null,
    focusDay: null, // 'YYYY-MM-DD'
    filterText: '',
    filterStatus: '',
    tab: 'items',
  };

  /* ================= Map setup ================= */
  const map = L.map('map', { zoomControl: false, worldCopyJump: true, doubleClickZoom: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);

  const BASEMAPS = {
    osm: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }),
    light: () => L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 20, subdomains: 'abcd',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }),
    sat: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    }),
    topo: () => L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17, subdomains: 'abc',
      attribution: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
    }),
  };
  let baseLayer = null;
  function setBasemap(key) {
    if (!BASEMAPS[key]) key = 'osm';
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = BASEMAPS[key]().addTo(map);
    baseLayer.bringToBack();
    $('#basemapSelect').value = key;
  }

  map.pm.setGlobalOptions({
    snappable: true,
    snapDistance: 14,
    allowSelfIntersection: true,
    continueDrawing: false,
    finishOn: null,
  });
  if (map.pm.setLang) map.pm.setLang('en');

  const itemsLayer = L.layerGroup().addTo(map);
  const decoLayer = L.layerGroup().addTo(map); // badges, sequence arrows
  let rendered = {}; // itemId -> { main, edit }
  let searchMarker = null;

  /* ================= Helpers ================= */
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
  const startDay = (it) => (it.start ? it.start.slice(0, 10) : null);
  const endDay = (it) => (it.end ? it.end.slice(0, 10) : startDay(it));

  function onDay(it, day) {
    const s = startDay(it);
    if (!s) return false;
    const e = endDay(it) < s ? s : endDay(it);
    return s <= day && day <= e;
  }
  function daysOf(it) {
    const out = [];
    if (!it.start) return out;
    let d = startDay(it);
    const e = endDay(it) < d ? d : endDay(it);
    for (let i = 0; i < 60 && d <= e; i++) { out.push(d); d = addDays(d, 1); }
    return out;
  }

  const fmtDayLong = (k) => parseDay(k).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const fmtTime = (v) => (v && v.length > 10 ? v.slice(11, 16) : '');
  function fmtWhen(it) {
    if (!it.start) return '';
    const s = new Date(it.start);
    const sameDay = !it.end || it.end.slice(0, 10) === it.start.slice(0, 10);
    const d = s.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    let out = `${d} ${fmtTime(it.start)}`;
    if (it.end) {
      out += sameDay ? `–${fmtTime(it.end)}` : ` → ${new Date(it.end).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${fmtTime(it.end)}`;
    }
    return out.trim();
  }
  function fmtAgo(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function itemPoints(it) {
    switch (it.type) {
      case 'point': return [it.geom];
      case 'circle': {
        const [lat, lng] = it.geom.center;
        const dLat = it.geom.radius / 111320;
        const dLng = it.geom.radius / (111320 * Math.cos((lat * Math.PI) / 180));
        return [[lat - dLat, lng - dLng], [lat + dLat, lng + dLng]];
      }
      case 'route': return (it.route && it.route.path) || it.geom;
      default: return it.geom;
    }
  }
  function entryPoint(it) {
    if (it.type === 'point') return it.geom;
    if (it.type === 'circle') return it.geom.center;
    if (it.type === 'area') return Geo.centroid(it.geom);
    return itemPoints(it)[0];
  }
  function exitPoint(it) {
    if (it.type === 'line' || it.type === 'route') { const p = itemPoints(it); return p[p.length - 1]; }
    return entryPoint(it);
  }
  function labelPoint(it) {
    if (it.type === 'point') return it.geom;
    if (it.type === 'circle') return it.geom.center;
    if (it.type === 'area') return Geo.centroid(it.geom);
    const p = itemPoints(it);
    return p[Math.floor((p.length - 1) / 2)];
  }

  function layerOf(it) { return Store.layer(it.layerId) || Store.plan().layers[0]; }

  function matchesFilter(it) {
    const l = layerOf(it);
    if (l && l.visible === false) return false;
    if (ui.filterStatus && it.status !== ui.filterStatus) return false;
    if (ui.filterText) {
      const q = ui.filterText.toLowerCase();
      const hay = [it.title, it.notes, (it.tags || []).join(' '), l ? l.name : ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }
  const inFocus = (it) => !ui.focusDay || onDay(it, ui.focusDay);

  function pinIcon(color, label, cls) {
    const html = `<svg width="30" height="40" viewBox="0 0 30 40" aria-hidden="true">
      <path d="M15 39C15 39 28.5 24 28.5 14.5A13.5 13.5 0 1 0 1.5 14.5C1.5 24 15 39 15 39Z" fill="${esc(color)}" stroke="#fff" stroke-width="2"/>
    </svg><span class="pin-label">${esc(label)}</span>`;
    return L.divIcon({ className: `pin ${cls || ''}`, html, iconSize: [30, 40], iconAnchor: [15, 39], tooltipAnchor: [12, -26], popupAnchor: [0, -36] });
  }
  function badgeIcon(color, label, cls) {
    return L.divIcon({ className: `badge ${cls || ''}`, html: `<span style="background:${esc(color)}">${esc(label)}</span>`, iconSize: [22, 22], iconAnchor: [11, 11], tooltipAnchor: [10, 0] });
  }

  function toast(msg, action) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>`;
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = () => { action.fn(); el.hidden = true; };
      el.appendChild(b);
    }
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, action ? 6000 : 3200);
  }

  function download(name, obj, type) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: type || 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const fileSafe = (s) => (s || 'plan').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'plan';

  /* ================= Map rendering ================= */
  function styleFor(it, selected, dim) {
    const s = {
      color: it.color,
      weight: selected ? 6 : 4,
      opacity: dim ? 0.25 : 0.95,
      fillColor: it.color,
      fillOpacity: dim ? 0.05 : selected ? 0.3 : 0.18,
      dashArray: null,
      lineCap: 'round',
      lineJoin: 'round',
    };
    if (it.status === 'idea') s.dashArray = '2 8';
    if (it.status === 'done' && !dim) { s.opacity = 0.55; s.fillOpacity = 0.08; }
    return s;
  }

  function renderMap() {
    const plan = Store.plan();
    itemsLayer.clearLayers();
    decoLayer.clearLayers();
    rendered = {};
    const labels = Store.state.prefs.labels !== false;

    plan.items.forEach((it, idx) => {
      if (!matchesFilter(it)) return;
      const sel = it.id === ui.selectedId;
      const dim = !inFocus(it) && !sel;
      const num = String(idx + 1);
      const style = styleFor(it, sel, dim);
      let main;
      let edit = null;
      let anchor = null; // what the label tooltip attaches to

      if (it.type === 'point') {
        main = L.marker(it.geom, {
          icon: pinIcon(it.color, num, [sel ? 'selected' : '', dim ? 'dim' : '', `st-${it.status}`].join(' ')),
          draggable: sel, riseOnHover: true, zIndexOffset: sel ? 1000 : 0, pmIgnore: true,
          keyboard: true, title: it.title,
        });
        main.on('dragend', () => {
          const ll = main.getLatLng();
          Store.commit(() => { const x = Store.item(it.id); x.geom = [ll.lat, ll.lng]; Store.touch(x); });
        });
        anchor = main;
      } else if (it.type === 'circle') {
        main = L.circle(it.geom.center, Object.assign({ radius: it.geom.radius, pmIgnore: !sel }, style));
      } else if (it.type === 'area') {
        main = L.polygon(it.geom, Object.assign({ pmIgnore: !sel }, style));
      } else if (it.type === 'line') {
        main = L.polyline(it.geom, Object.assign({ pmIgnore: !sel }, style));
      } else if (it.type === 'route') {
        const computed = it.route && it.route.path;
        main = L.polyline(computed || it.geom, Object.assign({ pmIgnore: true }, style, computed ? {} : { dashArray: '6 8' }));
        if (sel) {
          edit = L.polyline(it.geom, { color: '#111', weight: 2, opacity: 0.6, dashArray: '4 6', interactive: true, pmIgnore: false });
          edit.addTo(itemsLayer);
        }
      }

      main.on('click', (e) => {
        if (ui.tool !== 'select') return;
        L.DomEvent.stopPropagation(e);
        select(it.id);
      });
      main.addTo(itemsLayer);
      rendered[it.id] = { main, edit };

      if (it.type !== 'point') {
        anchor = L.marker(labelPoint(it), {
          icon: badgeIcon(it.color, num, [dim ? 'dim' : '', sel ? 'selected' : ''].join(' ')),
          interactive: true, pmIgnore: true, keyboard: false, zIndexOffset: -100,
        }).on('click', (e) => { if (ui.tool !== 'select') return; L.DomEvent.stopPropagation(e); select(it.id); });
        anchor.addTo(decoLayer);
      }

      if (labels && !dim && anchor) {
        anchor.bindTooltip(esc(it.title), { permanent: true, direction: 'right', className: 'item-label', interactive: false });
      } else {
        (anchor || main).bindTooltip(esc(it.title), { direction: 'top', className: 'item-label' });
      }
    });

    renderSequence();
    enableEditing();
  }

  function enableEditing() {
    const it = ui.selectedId && Store.item(ui.selectedId);
    const r = it && rendered[it.id];
    if (!r || ui.tool !== 'select') return;
    const target = it.type === 'route' ? r.edit : it.type === 'point' ? null : r.main;
    if (!target || !target.pm) return;
    target.pm.enable({ allowSelfIntersection: true, snappable: true, draggable: true });
    const commitGeom = () => {
      Store.commit(() => {
        const x = Store.item(it.id);
        if (!x) return;
        if (x.type === 'circle') {
          const c = target.getLatLng();
          x.geom = { center: [c.lat, c.lng], radius: Math.round(target.getRadius()) };
        } else if (x.type === 'area') {
          let lls = target.getLatLngs();
          while (Array.isArray(lls[0])) lls = lls[0];
          x.geom = lls.map((p) => [p.lat, p.lng]);
        } else {
          x.geom = target.getLatLngs().map((p) => [p.lat, p.lng]);
          if (x.type === 'route') x.route.path = null;
        }
        Store.touch(x);
      });
      if (it.type === 'route') computeRoute(it.id);
    };
    target.on('pm:edit', commitGeom);
    target.on('pm:dragend', commitGeom);
  }

  function renderSequence() {
    if (!Store.state.prefs.sequence) return;
    const plan = Store.plan();
    let list = plan.items.filter(matchesFilter);
    if (ui.focusDay) {
      list = list.filter(inFocus).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
    }
    if (list.length < 2) return;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--seq').trim() || '#111';
    for (let i = 1; i < list.length; i++) {
      const a = exitPoint(list[i - 1]);
      const b = entryPoint(list[i]);
      if (!a || !b) continue;
      L.polyline([a, b], { color, weight: 2.5, opacity: 0.7, dashArray: '1 7', lineCap: 'round', interactive: false, pmIgnore: true }).addTo(decoLayer);
      // Direction arrow at the midpoint. Mercator is conformal, so the angle is zoom-independent.
      const pa = map.project(a, 10), pb = map.project(b, 10);
      if (pa.distanceTo(pb) < 1) continue;
      const ang = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
      const mid = map.unproject(pa.add(pb).divideBy(2), 10);
      L.marker(mid, {
        icon: L.divIcon({ className: 'seq-arrow', html: `<span style="transform:rotate(${ang}deg);color:${color}">➤</span>`, iconSize: [16, 16], iconAnchor: [8, 8] }),
        interactive: false, pmIgnore: true, keyboard: false,
      }).addTo(decoLayer);
    }
  }

  /* ================= Drawing tools ================= */
  function setTool(tool) {
    if (map.pm.globalDrawModeEnabled()) map.pm.disableDraw();
    ui.tool = tool;
    $$('#toolbar button').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    const hint = $('#drawHint');
    if (tool === 'select') {
      hint.hidden = true;
      document.body.classList.remove('drawing');
      renderMap();
      return;
    }
    // Deselect (closes the details panel and stops editing) while drawing something new.
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (ui.selectedId) {
      ui.selectedId = null;
      renderMap();
      renderList();
      renderAgenda();
      renderDetails();
    }
    document.body.classList.add('drawing');
    hint.textContent = TOOL_HINT[tool];
    hint.hidden = false;
    const color = (Store.plan().layers[0] || {}).color || '#2563eb';
    const opts = {
      pathOptions: { color, fillColor: color, fillOpacity: 0.2, weight: 4 },
      templineStyle: { color, weight: 3, dashArray: '6 6' },
      hintlineStyle: { color, dashArray: '4 6', weight: 2 },
      markerStyle: { icon: pinIcon(color, '+') },
      snappable: true,
      finishOn: tool === 'line' || tool === 'route' ? 'dblclick' : null,
      allowSelfIntersection: true,
    };
    map.pm.enableDraw(TOOL_SHAPE[tool], opts);
  }

  map.on('pm:drawend', () => {
    if (ui.tool !== 'select') setTool('select');
  });

  map.on('pm:create', (e) => {
    const tool = ui.tool;
    const layer = e.layer;
    map.removeLayer(layer);
    let type, geom;
    switch (e.shape) {
      case 'Marker': {
        const ll = layer.getLatLng(); type = 'point'; geom = [ll.lat, ll.lng]; break;
      }
      case 'Circle': {
        const c = layer.getLatLng(); type = 'circle'; geom = { center: [c.lat, c.lng], radius: Math.round(layer.getRadius()) }; break;
      }
      case 'Polygon':
      case 'Rectangle': {
        let lls = layer.getLatLngs();
        while (Array.isArray(lls[0])) lls = lls[0];
        type = 'area'; geom = lls.map((p) => [p.lat, p.lng]); break;
      }
      case 'Line': {
        type = tool === 'route' ? 'route' : 'line';
        geom = layer.getLatLngs().map((p) => [p.lat, p.lng]);
        if (geom.length < 2) return;
        break;
      }
      default: return;
    }
    const it = Store.newItem(type, geom);
    if (ui.focusDay) { it.start = `${ui.focusDay}T09:00`; }
    ui.selectedId = it.id;
    ui.tool = 'select';
    Store.commit(() => { Store.plan().items.push(it); });
    if (type === 'route') computeRoute(it.id);
    setTimeout(() => { const t = $('#dTitle'); t.focus(); t.select(); }, 30);
  });

  /* ================= Routing ================= */
  const routeTimers = {};
  function computeRoute(id) {
    clearTimeout(routeTimers[id]);
    routeTimers[id] = setTimeout(async () => {
      const it = Store.item(id);
      if (!it || it.type !== 'route') return;
      const mode = (it.route && it.route.mode) || 'foot';
      const key = JSON.stringify([it.geom, mode]);
      if (id === ui.selectedId) $('#dRouteStatus').textContent = mode === 'straight' ? '' : 'Finding route…';
      let res, error = null;
      try {
        res = await Geo.route(it.geom, mode);
      } catch (err) {
        error = err.name === 'AbortError' ? 'Routing timed out' : err.message || 'Routing failed';
        res = await Geo.route(it.geom, 'straight');
      }
      Store.commit(() => {
        const x = Store.item(id);
        if (!x || JSON.stringify([x.geom, (x.route || {}).mode || 'foot']) !== key) return; // changed meanwhile
        x.route = { mode, path: res.path, distance: res.distance, duration: res.duration, error };
      }, { noUndo: true });
      if (error) toast(`Routing unavailable (${error}) — showing a straight line instead.`);
    }, 250);
  }

  /* ================= Selection & details ================= */
  function select(id, opts) {
    opts = opts || {};
    ui.selectedId = id;
    renderAll();
    // Wait for the render (which may resize the map when the details panel opens) before panning.
    if (id && opts.pan) requestAnimationFrame(() => requestAnimationFrame(() => zoomTo(Store.item(id), opts.zoom)));
    if (id && window.innerWidth < 760) $('#sidebar').classList.remove('open');
  }

  function zoomTo(it, force) {
    if (!it) return;
    const pts = itemPoints(it);
    // On phones the details panel is a bottom sheet over the map: keep the item above it.
    const sheet = window.innerWidth < 760 && !$('#details').hidden ? $('#details').offsetHeight : 0;
    const size = map.getSize();
    const visible = L.latLngBounds(
      map.containerPointToLatLng([size.x * 0.1, size.y * 0.1]),
      map.containerPointToLatLng([size.x * 0.9, Math.max(size.y * 0.2, size.y - sheet - 20)]),
    );
    if (it.type === 'point') {
      const ll = L.latLng(it.geom);
      if (force || !visible.contains(ll)) {
        const z = Math.max(map.getZoom(), 15);
        map.flyTo(map.unproject(map.project(ll, z).add([0, sheet / 2]), z), z, { duration: 0.6 });
      }
      return;
    }
    const b = L.latLngBounds(pts);
    if (force || !visible.contains(b)) {
      map.flyToBounds(b, { paddingTopLeft: [60, 60], paddingBottomRight: [60, 60 + sheet], maxZoom: 17, duration: 0.6 });
    }
  }

  function fitAll(items) {
    const pts = [];
    (items || Store.plan().items.filter(matchesFilter)).forEach((it) => pts.push(...itemPoints(it)));
    if (!pts.length) return false;
    map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 16 });
    return true;
  }

  function setVal(el, v) { if (document.activeElement !== el && el.value !== v) el.value = v; }

  function renderDetails() {
    const it = ui.selectedId && Store.item(ui.selectedId);
    const panel = $('#details');
    const wasHidden = panel.hidden;
    panel.hidden = !it;
    document.body.classList.toggle('has-details', !!it);
    // The details panel takes width from the map on desktop: tell Leaflet its size changed.
    if (wasHidden !== panel.hidden) map.invalidateSize({ pan: false });
    if (!it) return;
    const plan = Store.plan();
    const idx = plan.items.indexOf(it);

    $('#dType').innerHTML = `${TYPE_META[it.type].icon} ${TYPE_META[it.type].label}`;
    $('#dType').style.setProperty('--c', it.color);
    setVal($('#dTitle'), it.title);
    setVal($('#dStatus'), it.status);
    const ls = $('#dLayer');
    const opts = plan.layers.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
    if (ls.dataset.sig !== opts) { ls.innerHTML = opts; ls.dataset.sig = opts; }
    setVal(ls, it.layerId);
    setVal($('#dStart'), it.start || '');
    setVal($('#dEnd'), it.end || '');
    setVal($('#dTags'), (it.tags || []).join(', '));
    setVal($('#dNotes'), it.notes || '');

    const sw = $('#dSwatches');
    const colors = Array.from(new Set([...plan.layers.map((l) => l.color), ...Store.PALETTE]));
    sw.innerHTML = colors.map((c) => `<button type="button" class="swatch${c.toLowerCase() === (it.color || '').toLowerCase() ? ' on' : ''}" style="--c:${esc(c)}" data-color="${esc(c)}" aria-label="Color ${esc(c)}"></button>`).join('')
      + `<label class="swatch custom" title="Custom color"><input type="color" value="${esc(it.color)}" id="dCustomColor"><span>+</span></label>`;

    // Route
    $('#dRouteBox').hidden = it.type !== 'route';
    if (it.type === 'route') {
      const mode = (it.route && it.route.mode) || 'foot';
      $$('#dRouteMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
      const st = $('#dRouteStatus');
      if (it.route && it.route.error) st.textContent = `⚠ ${it.route.error}. Drawn as straight segments.`;
      else if (it.route && it.route.path) st.textContent = mode === 'straight' ? 'Straight segments between waypoints.' : 'Drag the dashed waypoint line to reshape the route.';
      else st.textContent = mode === 'straight' ? '' : 'Finding route…';
    }

    // Measurements
    $('#dMeasure').innerHTML = measureHTML(it);
    const rIn = $('#dRadius');
    if (rIn) {
      rIn.onchange = () => {
        const v = Math.max(1, parseFloat(rIn.value) || 0);
        Store.commit(() => { const x = Store.item(it.id); x.geom = Object.assign({}, x.geom, { radius: v }); Store.touch(x); });
      };
    }

    $('#dOrder').textContent = `#${idx + 1} of ${plan.items.length}`;
    $('#dUp').disabled = idx <= 0;
    $('#dDown').disabled = idx >= plan.items.length - 1;

    // Comments
    const cs = it.comments || [];
    $('#dCommentCount').textContent = cs.length ? cs.length : '';
    $('#dComments').innerHTML = cs.map((c) => `
      <li data-id="${esc(c.id)}">
        <div class="c-text">${esc(c.text).replace(/\n/g, '<br>')}</div>
        <div class="c-meta"><time title="${esc(new Date(c.at).toLocaleString())}">${esc(fmtAgo(c.at))}</time>
          <button class="link danger" data-del-comment="${esc(c.id)}">Delete</button></div>
      </li>`).join('') || '<li class="muted empty-c">No comments yet.</li>';

    $('#dMeta').textContent = `Created ${new Date(it.createdAt).toLocaleString()} · Updated ${fmtAgo(it.updatedAt)}`;
  }

  function measureHTML(it) {
    const rows = [];
    const row = (k, v) => rows.push(`<div><dt>${k}</dt><dd>${v}</dd></div>`);
    if (it.type === 'point') {
      const [lat, lng] = it.geom;
      row('Coordinates', `<span class="mono">${lat.toFixed(5)}, ${lng.toFixed(5)}</span> <button class="link" data-copy="${lat.toFixed(6)}, ${lng.toFixed(6)}">Copy</button>`);
      row('Open in', `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}" target="_blank" rel="noopener">OpenStreetMap ↗</a>`);
    } else if (it.type === 'line') {
      row('Length', Geo.fmtDistance(Geo.pathLength(it.geom)));
      row('Vertices', it.geom.length);
    } else if (it.type === 'area') {
      const ring = it.geom.concat([it.geom[0]]);
      row('Area', Geo.fmtArea(Geo.polygonArea(it.geom)));
      row('Perimeter', Geo.fmtDistance(Geo.pathLength(ring)));
    } else if (it.type === 'circle') {
      row('Radius', `<input type="number" id="dRadius" min="1" step="10" value="${Math.round(it.geom.radius)}"> m`);
      row('Area', Geo.fmtArea(Math.PI * it.geom.radius ** 2));
    } else if (it.type === 'route') {
      const r = it.route || {};
      row('Distance', Geo.fmtDistance(r.distance != null ? r.distance : Geo.pathLength(it.geom)));
      if (r.duration != null) row('Est. time', Geo.fmtDuration(r.duration));
      row('Waypoints', it.geom.length);
    }
    return `<dl>${rows.join('')}</dl>`;
  }

  function updateItem(fn, mergeKey) {
    const id = ui.selectedId;
    if (!id) return;
    Store.commit(() => { const it = Store.item(id); if (it) { fn(it); Store.touch(it); } }, { mergeKey: mergeKey ? `${mergeKey}:${id}` : null });
  }

  function deleteItem(id) {
    const it = Store.item(id);
    if (!it) return;
    Store.commit(() => { const p = Store.plan(); p.items = p.items.filter((x) => x.id !== id); });
    if (ui.selectedId === id) { ui.selectedId = null; renderAll(); }
    toast(`Deleted “${it.title}”`, { label: 'Undo', fn: () => { Store.undo(); } });
  }

  function moveItem(id, toIndex) {
    Store.commit(() => {
      const items = Store.plan().items;
      const from = items.findIndex((x) => x.id === id);
      if (from < 0) return;
      const [x] = items.splice(from, 1);
      items.splice(Math.max(0, Math.min(items.length, toIndex)), 0, x);
    });
  }

  /* ================= Sidebar: list ================= */
  function renderList() {
    const plan = Store.plan();
    const list = $('#itemList');
    const rows = [];
    plan.items.forEach((it, idx) => {
      if (!matchesFilter(it)) return;
      const l = layerOf(it);
      const when = fmtWhen(it);
      const focus = inFocus(it);
      rows.push(`<li class="item${it.id === ui.selectedId ? ' selected' : ''}${focus ? '' : ' out'} st-${esc(it.status)}" data-id="${esc(it.id)}" draggable="true" tabindex="0">
        <span class="grip" title="Drag to reorder">⋮⋮</span>
        <span class="num" style="--c:${esc(it.color)}">${idx + 1}</span>
        <div class="item-main">
          <div class="item-title"><span class="t-icon">${TYPE_META[it.type].icon}</span>${esc(it.title)}</div>
          <div class="item-sub">
            <span class="st" title="${STATUS_META[it.status].label}">${STATUS_META[it.status].icon}</span>
            ${when ? `<span>${esc(when)}</span>` : ''}
            ${l ? `<span class="lyr"><i style="background:${esc(l.color)}"></i>${esc(l.name)}</span>` : ''}
            ${(it.comments || []).length ? `<span title="Comments">💬 ${it.comments.length}</span>` : ''}
          </div>
          ${(it.tags || []).length ? `<div class="tags">${it.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
      </li>`);
    });
    list.innerHTML = rows.join('');
    $('#itemsEmpty').hidden = plan.items.length > 0;
    if (plan.items.length && !rows.length) list.innerHTML = '<li class="muted none">No items match the filter.</li>';

    // Summary
    let len = 0;
    plan.items.forEach((it) => {
      if (it.type === 'line') len += Geo.pathLength(it.geom);
      if (it.type === 'route') len += (it.route && it.route.distance) || Geo.pathLength(it.geom);
    });
    const days = new Set();
    plan.items.forEach((it) => daysOf(it).forEach((d) => days.add(d)));
    const done = plan.items.filter((i) => i.status === 'done').length;
    $('#planSummary').innerHTML = plan.items.length
      ? `${plan.items.length} item${plan.items.length === 1 ? '' : 's'} · ${Geo.fmtDistance(len)} of lines &amp; routes · ${days.size} day${days.size === 1 ? '' : 's'} scheduled · ${done} done`
      : '';
  }

  // Drag-and-drop reordering
  let dragId = null;
  const listEl = $('#itemList');
  listEl.addEventListener('dragstart', (e) => {
    const li = e.target.closest('li.item');
    if (!li) return;
    dragId = li.dataset.id;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  listEl.addEventListener('dragend', () => { dragId = null; $$('.item', listEl).forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
  listEl.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    const li = e.target.closest('li.item');
    $$('.item', listEl).forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    if (!li || li.dataset.id === dragId) return;
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
  });
  listEl.addEventListener('drop', (e) => {
    e.preventDefault();
    const li = e.target.closest('li.item');
    if (!dragId || !li || li.dataset.id === dragId) return;
    const items = Store.plan().items;
    const before = li.classList.contains('drop-before');
    const from = items.findIndex((x) => x.id === dragId);
    let to = items.findIndex((x) => x.id === li.dataset.id) + (before ? 0 : 1);
    if (from < to) to -= 1;
    moveItem(dragId, to);
  });
  listEl.addEventListener('click', (e) => {
    const li = e.target.closest('li.item');
    if (li) select(li.dataset.id, { pan: true });
  });
  listEl.addEventListener('keydown', (e) => {
    const li = e.target.closest('li.item');
    if (!li) return;
    if (e.key === 'Enter') select(li.dataset.id, { pan: true });
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const idx = Store.plan().items.findIndex((x) => x.id === li.dataset.id);
      moveItem(li.dataset.id, idx + (e.key === 'ArrowUp' ? -1 : 1));
      setTimeout(() => { const n = $(`li.item[data-id="${li.dataset.id}"]`); if (n) n.focus(); }, 30);
    }
  });

  /* ================= Sidebar: timeline ================= */
  function renderAgenda() {
    const plan = Store.plan();
    const items = plan.items.filter(matchesFilter);
    const byDay = {};
    const unscheduled = [];
    items.forEach((it) => {
      if (!it.start) { unscheduled.push(it); return; }
      daysOf(it).forEach((d) => { (byDay[d] = byDay[d] || []).push(it); });
    });
    let days = Object.keys(byDay).sort();
    if (ui.focusDay) days = [ui.focusDay];
    const idxOf = (it) => plan.items.indexOf(it) + 1;

    const entry = (it, day) => {
      const multi = startDay(it) !== endDay(it) && it.end;
      let time = '';
      if (it.start) {
        if (!multi) time = `${fmtTime(it.start)}${it.end ? `–${fmtTime(it.end)}` : ''}`;
        else if (day === startDay(it)) time = `from ${fmtTime(it.start)}`;
        else if (day === endDay(it)) time = `until ${fmtTime(it.end)}`;
        else time = 'all day';
      }
      return `<li class="ag-item${it.id === ui.selectedId ? ' selected' : ''} st-${esc(it.status)}" data-id="${esc(it.id)}" style="--c:${esc(it.color)}">
        <span class="ag-time">${esc(time) || '—'}</span>
        <span class="ag-bar"></span>
        <span class="ag-title">${TYPE_META[it.type].icon} ${esc(it.title)} <small class="muted">#${idxOf(it)}</small></span>
      </li>`;
    };

    let html = days.map((d) => {
      const list = (byDay[d] || []).slice().sort((a, b) => {
        const ka = startDay(a) < d ? '00:00' : fmtTime(a.start);
        const kb = startDay(b) < d ? '00:00' : fmtTime(b.start);
        return ka.localeCompare(kb);
      });
      return `<section class="ag-day${d === ui.focusDay ? ' focus' : ''}">
        <h4 data-day="${d}">${esc(fmtDayLong(d))} <small class="muted">${list.length} item${list.length === 1 ? '' : 's'}</small></h4>
        <ol>${list.map((it) => entry(it, d)).join('') || '<li class="muted none">Nothing scheduled — draw something while this day is selected to schedule it here.</li>'}</ol>
      </section>`;
    }).join('');
    if (!ui.focusDay && unscheduled.length) {
      html += `<section class="ag-day"><h4>Unscheduled <small class="muted">${unscheduled.length}</small></h4><ol>${unscheduled.map((it) => entry(it, null)).join('')}</ol></section>`;
    }
    if (!html) html = '<p class="muted">No items yet. Give items a start time in their details to see them here.</p>';
    $('#agenda').innerHTML = html;

    $('#dayInput').value = ui.focusDay || '';
    $('#dayAll').classList.toggle('on', !ui.focusDay);
    $('#dayHint').textContent = ui.focusDay
      ? `Focused on ${fmtDayLong(ui.focusDay)}. Other items are faded on the map; new items get this date.`
      : 'Showing every item. Pick a day to see only what happens then — the map follows.';
  }

  function scheduledDays() {
    const s = new Set();
    Store.plan().items.forEach((it) => daysOf(it).forEach((d) => s.add(d)));
    return Array.from(s).sort();
  }

  function setFocusDay(d, fit) {
    ui.focusDay = d || null;
    renderAll();
    if (fit && d) {
      const items = Store.plan().items.filter((it) => matchesFilter(it) && onDay(it, d));
      fitAll(items);
    }
  }

  $('#agenda').addEventListener('click', (e) => {
    const li = e.target.closest('.ag-item');
    if (li) { select(li.dataset.id, { pan: true }); return; }
    const h = e.target.closest('h4[data-day]');
    if (h) setFocusDay(h.dataset.day, true);
  });
  $('#dayInput').addEventListener('change', (e) => setFocusDay(e.target.value, true));
  $('#dayAll').addEventListener('click', () => setFocusDay(null));
  $('#dayPrev').addEventListener('click', () => stepDay(-1));
  $('#dayNext').addEventListener('click', () => stepDay(1));
  function stepDay(dir) {
    const days = scheduledDays();
    if (!ui.focusDay) {
      const d = days.length ? (dir > 0 ? days[0] : days[days.length - 1]) : dayKey(new Date());
      setFocusDay(d, true);
      return;
    }
    setFocusDay(addDays(ui.focusDay, dir), true);
  }

  /* ================= Sidebar: layers ================= */
  function renderLayers() {
    const plan = Store.plan();
    const active = document.activeElement;
    if (active && active.closest && active.closest('#layerList') && active.classList.contains('l-name')) return; // don't clobber typing
    $('#layerList').innerHTML = plan.layers.map((l) => {
      const n = plan.items.filter((i) => i.layerId === l.id).length;
      return `<li data-id="${esc(l.id)}">
        <input type="checkbox" class="l-vis" ${l.visible !== false ? 'checked' : ''} title="Show / hide" aria-label="Show ${esc(l.name)}">
        <input type="color" class="l-color" value="${esc(l.color)}" aria-label="Layer color">
        <input type="text" class="l-name" value="${esc(l.name)}" aria-label="Layer name">
        <span class="muted l-count">${n}</span>
        <button class="icon-btn small l-only" title="Show only this layer">◉</button>
        <button class="icon-btn small danger l-del" title="Delete layer" ${plan.layers.length <= 1 ? 'disabled' : ''}>✕</button>
      </li>`;
    }).join('');
  }
  $('#layerList').addEventListener('change', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const id = li.dataset.id;
    if (e.target.classList.contains('l-vis')) Store.commit(() => { Store.layer(id).visible = e.target.checked; });
    if (e.target.classList.contains('l-color')) {
      const c = e.target.value;
      Store.commit(() => {
        const l = Store.layer(id); const old = l.color; l.color = c;
        Store.plan().items.forEach((it) => { if (it.layerId === id && it.color === old) it.color = c; });
      });
    }
    if (e.target.classList.contains('l-name')) {
      const v = e.target.value.trim();
      e.target.blur();
      if (v) Store.commit(() => { Store.layer(id).name = v; });
    }
  });
  $('#layerList').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const id = li.dataset.id;
    if (e.target.classList.contains('l-only')) {
      Store.commit(() => { Store.plan().layers.forEach((l) => { l.visible = l.id === id; }); });
    }
    if (e.target.classList.contains('l-del')) {
      const plan = Store.plan();
      const l = Store.layer(id);
      const n = plan.items.filter((i) => i.layerId === id).length;
      const target = plan.layers.find((x) => x.id !== id);
      if (n && !confirm(`Delete layer “${l.name}”? Its ${n} item(s) will move to “${target.name}”.`)) return;
      Store.commit(() => {
        const p = Store.plan();
        p.items.forEach((i) => { if (i.layerId === id) i.layerId = target.id; });
        p.layers = p.layers.filter((x) => x.id !== id);
      });
    }
  });
  $('#addLayerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#newLayerName').value.trim();
    if (!name) return;
    const color = $('#newLayerColor').value;
    Store.commit(() => { Store.plan().layers.push({ id: Store.uid(), name, color, visible: true }); });
    $('#newLayerName').value = '';
    $('#newLayerColor').value = Store.PALETTE[Store.plan().layers.length % Store.PALETTE.length];
  });

  /* ================= Plans ================= */
  function renderPlans() {
    const s = Store.state;
    const sel = $('#planSelect');
    sel.innerHTML = s.plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    sel.value = Store.plan().id;
    document.title = `${Store.plan().name} · Spatial Planner`;
  }

  function activatePlan(id) {
    ui.selectedId = null;
    ui.focusDay = null;
    Store.commit((s) => { s.activePlanId = id; }, { noUndo: true });
    restoreView();
  }

  function restoreView() {
    const p = Store.plan();
    if (p.view && p.view.center) map.setView(p.view.center, p.view.zoom);
    else if (!fitAll()) map.setView([30, 0], 2);
  }

  $('#planSelect').addEventListener('change', (e) => activatePlan(e.target.value));
  $('#planMenuBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#planMenu').hidden = !$('#planMenu').hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.plan-picker')) $('#planMenu').hidden = true; });

  $('#planMenu').addEventListener('click', async (e) => {
    const action = e.target.dataset.action;
    if (!action) return;
    $('#planMenu').hidden = true;
    const plan = Store.plan();
    switch (action) {
      case 'new-plan': {
        const name = prompt('Name for the new plan:', 'New plan');
        if (name == null) return;
        const p = Store.newPlan(name.trim() || 'New plan');
        p.view = { center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() };
        ui.selectedId = null; ui.focusDay = null;
        Store.commit((s) => { s.plans.push(p); s.activePlanId = p.id; });
        break;
      }
      case 'rename-plan': {
        const name = prompt('Rename plan:', plan.name);
        if (name && name.trim()) Store.commit(() => { Store.plan().name = name.trim(); });
        break;
      }
      case 'duplicate-plan': {
        const [copy] = Store.parseImport(Store.exportPlan(plan));
        copy.name = `${plan.name} (copy)`;
        Store.addPlans([copy]);
        toast('Plan duplicated');
        break;
      }
      case 'delete-plan': {
        if (!confirm(`Delete plan “${plan.name}” and its ${plan.items.length} item(s)? You can undo with Ctrl+Z.`)) return;
        ui.selectedId = null; ui.focusDay = null;
        Store.commit((s) => {
          s.plans = s.plans.filter((p) => p.id !== plan.id);
          if (!s.plans.length) s.plans.push(Store.newPlan('My plan'));
          s.activePlanId = s.plans[0].id;
        });
        restoreView();
        break;
      }
      case 'export-json': download(`${fileSafe(plan.name)}.plan.json`, Store.exportPlan(plan)); break;
      case 'export-geojson': download(`${fileSafe(plan.name)}.geojson`, Store.toGeoJSON(plan), 'application/geo+json'); break;
      case 'export-backup': download(`spatial-planner-backup-${dayKey(new Date())}.json`, Store.exportBackup()); break;
      case 'import': $('#importFile').click(); break;
      case 'share-link': shareLink(plan); break;
      default: break;
    }
  });

  $('#importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const plans = Store.parseImport(data, f.name.replace(/\.(geo)?json$/i, ''));
      ui.selectedId = null; ui.focusDay = null;
      Store.addPlans(plans);
      if (!fitAll()) restoreView();
      toast(`Imported ${plans.length} plan${plans.length === 1 ? '' : 's'}`);
    } catch (err) {
      toast(`Couldn’t import: ${err.message}`);
    }
  });

  /* Share link: plan JSON, deflate-compressed and base64url-encoded in the URL hash. Nothing is uploaded. */
  const b64u = (bytes) => { let s = ''; bytes.forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64u = (str) => { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
  async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

  async function shareLink(plan) {
    const json = new TextEncoder().encode(JSON.stringify(Store.exportPlan(plan)));
    let hash;
    if (window.CompressionStream) hash = `#p=${b64u(await pipe(json, new CompressionStream('deflate-raw')))}`;
    else hash = `#j=${b64u(json)}`;
    const url = `${location.href.split('#')[0]}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
      toast(url.length > 8000 ? 'Link copied — it is long; exporting a file may be more reliable.' : 'Share link copied to clipboard');
    } catch (e) {
      prompt('Copy this link:', url);
    }
  }

  async function readSharedHash() {
    const h = location.hash;
    if (!/^#[pj]=/.test(h)) return;
    try {
      let bytes = unb64u(h.slice(3));
      if (h[1] === 'p') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      const plans = Store.parseImport(data);
      if (confirm(`Open shared plan “${plans[0].name}” (${plans[0].items.length} items)? It will be added to your plans.`)) {
        Store.addPlans(plans);
        restoreView();
      }
    } catch (e) {
      toast('That share link could not be read.');
    }
    history.replaceState(null, '', location.pathname + location.search);
  }

  /* ================= Search ================= */
  let searchSeq = 0;
  $('#searchForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#searchInput').value.trim();
    const box = $('#searchResults');
    if (!q) { box.hidden = true; return; }
    const seq = ++searchSeq;
    box.hidden = false;
    box.innerHTML = '<div class="muted sr-msg">Searching…</div>';
    try {
      const results = await Geo.geocode(q);
      if (seq !== searchSeq) return;
      box.innerHTML = results.length
        ? results.map((r, i) => `<button type="button" data-i="${i}"><strong>${esc(r.name)}</strong><small>${esc(r.detail)}</small></button>`).join('')
        : '<div class="muted sr-msg">No places found.</div>';
      box.onclick = (ev) => {
        const b = ev.target.closest('button[data-i]');
        if (!b) return;
        showSearchResult(results[+b.dataset.i]);
        box.hidden = true;
      };
    } catch (err) {
      box.innerHTML = `<div class="muted sr-msg">Search failed: ${esc(err.message)}</div>`;
    }
  });
  $('#searchInput').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#searchResults').hidden = true; e.target.blur(); } });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) $('#searchResults').hidden = true; });

  function showSearchResult(r) {
    if (searchMarker) map.removeLayer(searchMarker);
    if (r.bbox) map.flyToBounds([[r.bbox[0], r.bbox[2]], [r.bbox[1], r.bbox[3]]], { maxZoom: 17, duration: 0.8 });
    else map.flyTo([r.lat, r.lng], 16, { duration: 0.8 });
    const html = document.createElement('div');
    html.className = 'sr-popup';
    html.innerHTML = `<strong>${esc(r.name)}</strong><small>${esc(r.detail)}</small><button class="btn small">＋ Add to plan</button>`;
    searchMarker = L.marker([r.lat, r.lng], { icon: pinIcon('#111827', '?', 'search'), pmIgnore: true }).addTo(map);
    searchMarker.bindPopup(html, { closeButton: true }).openPopup();
    html.querySelector('button').onclick = () => {
      const it = Store.newItem('point', [r.lat, r.lng], { title: r.name, notes: r.detail || '' });
      if (ui.focusDay) it.start = `${ui.focusDay}T09:00`;
      map.removeLayer(searchMarker); searchMarker = null;
      ui.selectedId = it.id;
      Store.commit(() => { Store.plan().items.push(it); });
    };
  }

  /* ================= Details panel events ================= */
  $('#dTitle').addEventListener('input', (e) => updateItem((it) => { it.title = e.target.value; }, 'title'));
  $('#dTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#dStatus').addEventListener('change', (e) => updateItem((it) => { it.status = e.target.value; }));
  $('#dLayer').addEventListener('change', (e) => updateItem((it) => {
    const oldL = Store.layer(it.layerId);
    const newL = Store.layer(e.target.value);
    if (oldL && newL && it.color === oldL.color) it.color = newL.color; // follow layer color unless customised
    it.layerId = e.target.value;
  }));
  function toLocalInput(d) { return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  $('#dStart').addEventListener('change', (e) => updateItem((it) => {
    const prev = it.start;
    it.start = e.target.value;
    // Keep the duration when moving the start; default to one hour.
    if (it.start && it.end && prev) {
      const dur = new Date(it.end) - new Date(prev);
      if (dur >= 0) it.end = toLocalInput(new Date(new Date(it.start).getTime() + dur));
    } else if (it.start && !it.end) {
      it.end = toLocalInput(new Date(new Date(it.start).getTime() + 3600e3));
    }
    if (!it.start) it.end = '';
  }));
  $('#dEnd').addEventListener('change', (e) => updateItem((it) => { it.end = e.target.value; }));
  $('#dTags').addEventListener('input', (e) => updateItem((it) => { it.tags = e.target.value.split(',').map((t) => t.trim()).filter(Boolean); }, 'tags'));
  $('#dNotes').addEventListener('input', (e) => updateItem((it) => { it.notes = e.target.value; }, 'notes'));
  $('#dSwatches').addEventListener('click', (e) => {
    const b = e.target.closest('.swatch[data-color]');
    if (b) updateItem((it) => { it.color = b.dataset.color; });
  });
  $('#dSwatches').addEventListener('change', (e) => {
    if (e.target.id === 'dCustomColor') updateItem((it) => { it.color = e.target.value; });
  });
  $('#dRouteMode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    const id = ui.selectedId;
    updateItem((it) => { it.route = { mode: b.dataset.mode, path: null, distance: null, duration: null }; });
    computeRoute(id);
  });
  $('#dMeasure').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Coordinates copied'); } catch (err) { prompt('Coordinates:', b.dataset.copy); }
  });
  $('#dUp').addEventListener('click', () => { const i = Store.plan().items.findIndex((x) => x.id === ui.selectedId); moveItem(ui.selectedId, i - 1); });
  $('#dDown').addEventListener('click', () => { const i = Store.plan().items.findIndex((x) => x.id === ui.selectedId); moveItem(ui.selectedId, i + 1); });
  $('#dZoom').addEventListener('click', () => zoomTo(Store.item(ui.selectedId), true));
  $('#dClose').addEventListener('click', () => select(null));
  $('#dDelete').addEventListener('click', () => deleteItem(ui.selectedId));
  $('#dDuplicate').addEventListener('click', () => {
    const it = Store.item(ui.selectedId);
    if (!it) return;
    const c = Store.clone(it);
    c.id = Store.uid();
    c.title = `${it.title} (copy)`;
    c.comments = [];
    c.createdAt = c.updatedAt = new Date().toISOString();
    // Offset slightly so the copy is visible.
    const off = (p) => [p[0] - 0.0004, p[1] + 0.0004];
    if (c.type === 'point') c.geom = off(c.geom);
    else if (c.type === 'circle') c.geom.center = off(c.geom.center);
    else { c.geom = c.geom.map(off); if (c.route && c.route.path) c.route.path = c.route.path.map(off); }
    const idx = Store.plan().items.indexOf(it);
    ui.selectedId = c.id;
    Store.commit(() => { Store.plan().items.splice(idx + 1, 0, c); });
  });

  $('#dCommentForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#dCommentText');
    const text = t.value.trim();
    if (!text) return;
    updateItem((it) => { (it.comments = it.comments || []).push({ id: Store.uid(), text, at: new Date().toISOString() }); });
    t.value = '';
  });
  $('#dCommentText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#dCommentForm').requestSubmit(); }
  });
  $('#dComments').addEventListener('click', (e) => {
    const id = e.target.dataset.delComment;
    if (id) updateItem((it) => { it.comments = it.comments.filter((c) => c.id !== id); });
  });

  /* ================= Global UI ================= */
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    ui.tab = t.dataset.tab;
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== ui.tab; });
  }));
  $('#toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tool]');
    if (b) setTool(b.dataset.tool === ui.tool ? 'select' : b.dataset.tool);
  });
  $('#filterInput').addEventListener('input', (e) => { ui.filterText = e.target.value.trim(); renderAll(); });
  $('#statusFilter').addEventListener('change', (e) => { ui.filterStatus = e.target.value; renderAll(); });
  $('#showSequence').addEventListener('change', (e) => Store.commit((s) => { s.prefs.sequence = e.target.checked; }, { noUndo: true }));
  $('#showLabels').addEventListener('change', (e) => Store.commit((s) => { s.prefs.labels = e.target.checked; }, { noUndo: true }));
  $('#basemapSelect').addEventListener('change', (e) => { setBasemap(e.target.value); Store.commit((s) => { s.prefs.basemap = e.target.value; }, { noUndo: true, silent: true }); });
  $('#fitBtn').addEventListener('click', () => { if (!fitAll()) toast('Nothing to show yet'); });
  $('#undoBtn').addEventListener('click', () => { if (!Store.undo()) toast('Nothing to undo'); });
  $('#redoBtn').addEventListener('click', () => { if (!Store.redo()) toast('Nothing to redo'); });
  $('#toggleSidebar').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

  map.on('click', () => {
    if (ui.tool === 'select' && ui.selectedId) select(null);
    if (window.innerWidth < 760) $('#sidebar').classList.remove('open');
  });
  map.on('moveend', () => {
    const c = map.getCenter();
    Store.commit(() => { Store.plan().view = { center: [+c.lat.toFixed(6), +c.lng.toFixed(6)], zoom: map.getZoom() }; }, { noUndo: true, silent: true });
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (e.key === 'Escape') {
      if (ui.tool !== 'select') setTool('select');
      else if (typing) e.target.blur();
      else if (ui.selectedId) select(null);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) Store.redo(); else Store.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); Store.redo(); return; }
    if (typing || mod || e.altKey) return;
    const keys = { v: 'select', p: 'point', l: 'line', r: 'route', a: 'area', x: 'rect', c: 'circle' };
    const k = e.key.toLowerCase();
    if (keys[k]) { setTool(keys[k]); e.preventDefault(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && ui.selectedId) { e.preventDefault(); deleteItem(ui.selectedId); return; }
    if (k === 'f') fitAll();
  });

  /* ================= Render loop ================= */
  let raf = null;
  function renderAll() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = null;
      if (ui.selectedId && !Store.item(ui.selectedId)) ui.selectedId = null;
      renderPlans();
      renderDetails(); // first: it may resize the map
      renderMap();
      renderList();
      renderAgenda();
      renderLayers();
      $('#showSequence').checked = !!Store.state.prefs.sequence;
      $('#showLabels').checked = Store.state.prefs.labels !== false;
      $('#undoBtn').disabled = !Store.canUndo();
      $('#redoBtn').disabled = !Store.canRedo();
    });
  }

  let lastPlanId = Store.plan().id;
  Store.on((evt) => {
    if (evt.type === 'storage-error') { toast('Could not save to browser storage — export your plan to keep it.'); return; }
    if (evt.type === 'silent') return;
    if (evt.type === 'reset' && Store.plan().id !== lastPlanId) restoreView();
    lastPlanId = Store.plan().id;
    renderAll();
  });

  // Boot
  Store.state.prefs = Store.state.prefs || {};
  setBasemap(Store.state.prefs.basemap || 'osm');
  restoreView();
  renderAll();
  // Compute any routes that were saved without a path (e.g. the example plan).
  Store.plan().items.forEach((it) => {
    if (it.type === 'route' && (!it.route || !it.route.path)) computeRoute(it.id);
  });
  readSharedHash();

  window.SpatialPlanner = { map, ui, select, setTool, setFocusDay }; // handy for debugging
})();
