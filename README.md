# Spatial Planner

Planning on a map, the way a calendar handles planning in time. You draw points, lines, routes, areas and circles, attach notes and comments, put them in order, and schedule them by day.

It is a static site with no build step and no server code. To run it, serve the folder over HTTP and open it:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

(Opening `index.html` straight from disk mostly works too, but some browsers restrict `file://` pages.)

## What you can do

- **Draw**: points 📍, lines, **routes** that follow roads and paths (walk, bike or drive), areas/regions, boxes and circles (radius). Shortcuts: `P` `L` `R` `A` `X` `C`, `V` to select, `Esc` to cancel.
- **Edit shapes**: select an item, then drag its vertices or the whole shape. Points can be dragged. For routes, drag the dashed waypoint line and the route is recalculated.
- **Describe**: title, notes, tags, color, status (idea, planned, confirmed, done) and layer.
- **Comment**: each item has a timestamped comment thread.
- **Order**: drag items in the list, or use ↑/↓ (or `Alt+↑/↓`). Numbers on the map follow the order. *Connect in order* draws the sequence as arrows between items.
- **Schedule**: give items a start and end time. The **Timeline** tab works like an agenda grouped by day. Pick a day and the map fades everything else and connects that day's stops in time order. Anything you draw while a day is selected gets that date.
- **Measure**: line length, route distance and estimated time, area and perimeter, circle radius and area, coordinates.
- **Layers**: group items, show or hide them, recolor them.
- **Search places** (OpenStreetMap Nominatim), or type `lat, lng`, then add the result to your plan.
- **Multiple plans**, plus undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Save and share**: everything autosaves in your browser (localStorage). Export a plan as JSON or GeoJSON, back up all plans, import files (including GeoJSON from other tools), or copy a **share link**. The share link carries the whole plan compressed in the URL, so nothing is uploaded.

## Online services used

All of these are called directly from the browser:

- Map tiles: OpenStreetMap, CARTO, Esri World Imagery, OpenTopoMap
- Routing: FOSSGIS OSRM (`routing.openstreetmap.de`). If it can't be reached, routes are drawn as straight segments.
- Place search: Nominatim

These are free community services with fair-use policies. For heavy use, point `js/geo.js` and the tile URLs in `js/app.js` at your own or a commercial provider.

## Code layout

- `index.html`: page structure
- `css/style.css`: styles, with light/dark themes and a mobile layout
- `js/geo.js`: measurement, routing and geocoding
- `js/store.js`: data model, persistence, undo/redo, import/export, example plan
- `js/app.js`: map, drawing tools, list, timeline, layers and details panel
- `vendor/`: [Leaflet](https://leafletjs.com) 1.9.4 and [Leaflet-Geoman](https://geoman.io) (free edition) 2.17.0, both MIT licensed
