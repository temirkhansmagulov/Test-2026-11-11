/* State, persistence (localStorage), undo/redo, import/export. */
(function () {
  'use strict';

  const KEY = 'spatial-planner:v1';
  const PALETTE = ['#e11d48', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#475569'];

  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const now = () => new Date().toISOString();
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function newPlan(name) {
    const general = { id: uid(), name: 'General', color: '#2563eb', visible: true };
    return { id: uid(), name: name || 'Untitled plan', createdAt: now(), view: null, layers: [general], items: [] };
  }

  function newItem(plan, type, geom, extra) {
    const layer = plan.layers[0];
    const n = plan.items.filter((i) => i.type === type).length + 1;
    const names = { point: 'Point', line: 'Line', route: 'Route', area: 'Area', circle: 'Circle' };
    return Object.assign({
      id: uid(),
      type,
      title: `${names[type]} ${n}`,
      notes: '',
      color: layer ? layer.color : PALETTE[5],
      layerId: layer ? layer.id : null,
      status: 'planned',
      start: '',
      end: '',
      tags: [],
      comments: [],
      geom,
      route: type === 'route' ? { mode: 'foot', path: null, distance: null, duration: null } : undefined,
      createdAt: now(),
      updatedAt: now(),
    }, extra || {});
  }

  /* ---------- Demo plan, shown on first visit ---------- */
  function demoPlan() {
    const p = newPlan('Weekend in Lisbon (example)');
    p.layers[0].name = 'Sights';
    p.layers[0].color = '#2563eb';
    const food = { id: uid(), name: 'Food & drink', color: '#ea580c', visible: true };
    const stay = { id: uid(), name: 'Stay', color: '#16a34a', visible: true };
    p.layers.push(food, stay);
    const day1 = '2026-11-14', day2 = '2026-11-15';
    const mk = (type, geom, o) => {
      const it = newItem(p, type, geom, o);
      p.items.push(it);
      return it;
    };
    mk('point', [38.7106, -9.1395], {
      title: 'Hotel', layerId: stay.id, color: stay.color, status: 'confirmed',
      start: `${day1}T14:00`, end: `${day2}T11:00`, tags: ['booked'],
      notes: 'Check-in from 14:00. Booking ref in email.',
    });
    mk('point', [38.7071, -9.1458], {
      title: 'Time Out Market', layerId: food.id, color: food.color, status: 'planned',
      start: `${day1}T16:00`, end: `${day1}T17:30`, tags: ['food'],
      notes: 'Late lunch. Try the bifana stalls.',
      comments: [{ id: uid(), text: 'Gets very busy after 18:00 — go early.', at: now() }],
    });
    mk('route', [[38.7071, -9.1458], [38.7107, -9.1366], [38.7139, -9.1335]], {
      title: 'Walk up to the castle', status: 'planned', start: `${day1}T17:30`, end: `${day1}T18:15`,
      notes: 'Uphill! Tram 28 is the lazy option.',
      route: { mode: 'foot', path: null, distance: null, duration: null },
    });
    mk('point', [38.7139, -9.1335], {
      title: 'São Jorge Castle', status: 'planned', start: `${day1}T18:15`, end: `${day1}T19:30`,
      tags: ['must-see', 'sunset'], notes: 'Sunset views over the river.',
    });
    mk('area', [[38.7146, -9.1318], [38.7138, -9.1268], [38.7112, -9.1262], [38.7098, -9.1296], [38.7116, -9.1330]], {
      title: 'Wander around Alfama', status: 'idea', start: `${day1}T19:30`, end: `${day1}T21:00`,
      tags: ['explore'], notes: 'No fixed plan — get lost in the alleys, find a fado bar.',
    });
    mk('point', [38.6979, -9.2068], {
      title: 'Jerónimos Monastery', status: 'planned', start: `${day2}T10:00`, end: `${day2}T11:30`,
      tags: ['must-see'], notes: 'Buy tickets online to skip the line.',
    });
    mk('circle', { center: [38.6975, -9.2032], radius: 120 }, {
      title: 'Pastéis de Belém', layerId: food.id, color: food.color, status: 'planned',
      start: `${day2}T11:30`, end: `${day2}T12:00`, tags: ['food'], notes: 'Anywhere around here for custard tarts.',
    });
    mk('line', [[38.6916, -9.2160], [38.6935, -9.2050], [38.6955, -9.1950], [38.6975, -9.1860]], {
      title: 'Riverside stroll', status: 'idea', start: `${day2}T12:30`, end: `${day2}T13:30`,
      notes: 'Belém Tower → MAAT along the water.',
    });
    p.view = { center: [38.705, -9.17], zoom: 13 };
    return p;
  }

  /* ---------- Persistence ---------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && Array.isArray(s.plans) && s.plans.length) return s;
      }
    } catch (e) { /* storage unavailable or corrupt: start fresh */ }
    const p = demoPlan();
    return { version: 1, activePlanId: p.id, plans: [p], prefs: { basemap: 'osm', labels: true, sequence: false } };
  }

  let state = load();
  const listeners = [];
  const undoStack = [];
  const redoStack = [];
  let saveTimer = null;
  let storageOk = true;

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
        storageOk = true;
      } catch (e) {
        if (storageOk) emit({ type: 'storage-error' });
        storageOk = false;
      }
    }, 150);
  }

  function emit(evt) { listeners.forEach((fn) => fn(evt || { type: 'change' })); }

  const Store = {
    PALETTE,
    uid,
    clone,
    newItem: (type, geom, extra) => newItem(Store.plan(), type, geom, extra),
    get state() { return state; },
    plan() {
      return state.plans.find((p) => p.id === state.activePlanId) || state.plans[0];
    },
    item(id) { return Store.plan().items.find((i) => i.id === id); },
    layer(id) { return Store.plan().layers.find((l) => l.id === id); },
    on(fn) { listeners.push(fn); },

    /** Apply a mutation with an undo snapshot. `opts.silent` skips re-render notification. */
    commit(fn, opts) {
      opts = opts || {};
      if (!opts.noUndo) {
        // Merge rapid edits to the same field (typing) into one undo step.
        const last = undoStack[undoStack.length - 1];
        const t = Date.now();
        if (!(opts.mergeKey && last && last.key === opts.mergeKey && t - last.t < 1500)) {
          undoStack.push({ snap: JSON.stringify(state), key: opts.mergeKey || null, t });
          if (undoStack.length > 100) undoStack.shift();
        } else {
          last.t = t;
        }
        redoStack.length = 0;
      }
      fn(state);
      save();
      emit({ type: opts.silent ? 'silent' : 'change' });
    },
    undo() {
      const e = undoStack.pop();
      if (!e) return false;
      redoStack.push(JSON.stringify(state));
      state = JSON.parse(e.snap);
      save();
      emit({ type: 'reset' });
      return true;
    },
    redo() {
      const s = redoStack.pop();
      if (!s) return false;
      undoStack.push({ snap: JSON.stringify(state), key: null, t: 0 });
      state = JSON.parse(s);
      save();
      emit({ type: 'reset' });
      return true;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,

    newPlan,
    touch(item) { item.updatedAt = now(); },

    /* ---------- Export ---------- */
    exportPlan(plan) {
      return { format: 'spatial-planner', version: 1, plan: clone(plan) };
    },
    exportBackup() {
      return { format: 'spatial-planner-backup', version: 1, exportedAt: now(), plans: clone(state.plans) };
    },
    toGeoJSON(plan) {
      const ll = (p) => [p[1], p[0]];
      const features = plan.items.map((it, idx) => {
        let geometry;
        if (it.type === 'point') geometry = { type: 'Point', coordinates: ll(it.geom) };
        else if (it.type === 'circle') geometry = { type: 'Point', coordinates: ll(it.geom.center) };
        else if (it.type === 'area') {
          const ring = it.geom.map(ll);
          ring.push(ring[0]);
          geometry = { type: 'Polygon', coordinates: [ring] };
        } else if (it.type === 'route') geometry = { type: 'LineString', coordinates: ((it.route && it.route.path) || it.geom).map(ll) };
        else geometry = { type: 'LineString', coordinates: it.geom.map(ll) };
        const layer = plan.layers.find((l) => l.id === it.layerId);
        return {
          type: 'Feature',
          geometry,
          properties: {
            id: it.id, order: idx + 1, kind: it.type, title: it.title, notes: it.notes, color: it.color,
            layer: layer ? layer.name : null, status: it.status, start: it.start || null, end: it.end || null,
            tags: it.tags, comments: it.comments,
            radius: it.type === 'circle' ? it.geom.radius : undefined,
            waypoints: it.type === 'route' ? it.geom.map(ll) : undefined,
            routeMode: it.type === 'route' && it.route ? it.route.mode : undefined,
          },
        };
      });
      return { type: 'FeatureCollection', name: plan.name, features };
    },

    /* ---------- Import ---------- */
    /** Returns array of plans parsed from any supported file format. */
    parseImport(data, fallbackName) {
      if (!data || typeof data !== 'object') throw new Error('Not a JSON object');
      const fresh = (p) => {
        const c = clone(p);
        c.id = uid();
        if (!Array.isArray(c.layers) || !c.layers.length) c.layers = newPlan().layers;
        c.items = (c.items || []).map((i) => Object.assign({}, i, { id: uid() }));
        // Keep layer references valid
        const ids = new Set(c.layers.map((l) => l.id));
        c.items.forEach((i) => { if (!ids.has(i.layerId)) i.layerId = c.layers[0].id; });
        return c;
      };
      if (data.format === 'spatial-planner' && data.plan) return [fresh(data.plan)];
      if (data.format === 'spatial-planner-backup' && Array.isArray(data.plans)) return data.plans.map(fresh);
      if (data.type === 'FeatureCollection' || data.type === 'Feature') return [fromGeoJSON(data, fallbackName)];
      if (Array.isArray(data.plans)) return data.plans.map(fresh);
      throw new Error('Unrecognised file. Use a Spatial Planner export or GeoJSON.');
    },

    addPlans(plans) {
      Store.commit((s) => {
        plans.forEach((p) => s.plans.push(p));
        s.activePlanId = plans[0].id;
      });
    },
  };

  function fromGeoJSON(gj, name) {
    const plan = newPlan(gj.name || name || 'Imported');
    const layersByName = {};
    const getLayer = (n, color) => {
      if (!n) return plan.layers[0];
      if (!layersByName[n]) {
        if (plan.layers.length === 1 && plan.layers[0].name === 'General' && !plan.items.length && !Object.keys(layersByName).length) {
          plan.layers[0].name = n;
          if (color) plan.layers[0].color = color;
          layersByName[n] = plan.layers[0];
        } else {
          layersByName[n] = { id: uid(), name: n, color: color || PALETTE[plan.layers.length % PALETTE.length], visible: true };
          plan.layers.push(layersByName[n]);
        }
      }
      return layersByName[n];
    };
    const feats = gj.type === 'Feature' ? [gj] : gj.features || [];
    const ll = (c) => [c[1], c[0]];
    const add = (type, geom, props) => {
      const p = props || {};
      const layer = getLayer(p.layer, p.color);
      const it = newItem(plan, type, geom, {
        notes: p.notes || p.description || '',
        color: p.color || layer.color,
        layerId: layer.id,
        status: ['idea', 'planned', 'confirmed', 'done'].includes(p.status) ? p.status : 'planned',
        start: p.start || '',
        end: p.end || '',
        tags: Array.isArray(p.tags) ? p.tags : [],
        comments: Array.isArray(p.comments) ? p.comments : [],
      });
      if (p.title || p.name) it.title = p.title || p.name;
      plan.items.push(it);
      return it;
    };
    feats.sort((a, b) => ((a.properties || {}).order || 0) - ((b.properties || {}).order || 0));
    feats.forEach((f) => {
      const g = f.geometry;
      const p = f.properties || {};
      if (!g) return;
      switch (g.type) {
        case 'Point':
          if (p.kind === 'circle' && p.radius) add('circle', { center: ll(g.coordinates), radius: p.radius }, p);
          else add('point', ll(g.coordinates), p);
          break;
        case 'MultiPoint': g.coordinates.forEach((c) => add('point', ll(c), p)); break;
        case 'LineString':
          if (p.kind === 'route' && Array.isArray(p.waypoints)) {
            const it = add('route', p.waypoints.map(ll), p);
            it.route = { mode: p.routeMode || 'foot', path: g.coordinates.map(ll), distance: null, duration: null };
          } else add('line', g.coordinates.map(ll), p);
          break;
        case 'MultiLineString': g.coordinates.forEach((l) => add('line', l.map(ll), p)); break;
        case 'Polygon': add('area', g.coordinates[0].slice(0, -1).map(ll), p); break;
        case 'MultiPolygon': g.coordinates.forEach((poly) => add('area', poly[0].slice(0, -1).map(ll), p)); break;
        default: break;
      }
    });
    return plan;
  }

  window.Store = Store;
})();
