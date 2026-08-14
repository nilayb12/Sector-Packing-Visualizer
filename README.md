# Sector Packing Visualizer

An offline-first web app for visualizing 5G/LTE sector coverage fans across a map. Load a CSV of sector data, select the sets you want to inspect, and see their coverage fans rendered as accurate geodesic polygons on an interactive MapLibre map — with tools for measuring distances between sites and their fan edges.

Built with [MapLibre GL JS](https://maplibre.org/) `v5.24.0` and [OpenFreeMap](https://openfreemap.org/) tiles. No API keys, no build step, no framework — just static HTML, CSS, and JavaScript.

## Features

- **Geodesic sector fans** — fans are rendered as true great-circle polygons via native MapLibre GeoJSON layers (GPU-accelerated), so they stay correctly shaped under both Mercator and globe projections at any latitude or radius.
- **Set-based selection** — pick one or more sets from the in-view list (or by ID) to draw their sectors. Selected sectors and their site markers persist across the map regardless of viewport.
- **Adjustable fan size** — a slider sets the coverage radius, in either fixed on-screen pixels (`px`) or real-world meters/kilometres (`m`).
- **Beamwidth control with auto-lock** — toggle sectors between 120° and 180°. When a CSV includes a `site_type` column and all selected sets share a type, beamwidth is set automatically (2-sector → 180°, 3-sector → 120°) and locked, indicated by a lock icon.
- **Measure tool** — click two points (which snap to sector apexes) to measure:
  - straight-line distance between the two points (**A ↔ B**),
  - each point to the nearest edge of the other's fan (**A → B edge**, **B → A edge**),
  - the shortest gap between the two fan outlines (**A edge ↔ B edge**).
  Each readout line can be toggled on/off by clicking its colour swatch.
- **Map menu** — a single top-left menu for map display options:
  - **Base map** — five OpenFreeMap styles (Dark, Fiord, Positron, Liberty, Bright),
  - **Projection** — flat (Mercator) or globe,
  - **Map labels** — independently toggle Places, POI, Roads, and Transit labels (off by default).
- **Search** — find a site by SAP/site ID (flies to it and highlights it), or find a set by ID (selects and draws it).
- **Site / set / sector counts** and a live count of drawn sectors.
- **Collapsible sidebar** to hand the full width to the map.

## Getting started

No installation or build is required.

1. Download or clone this repository.
2. Open `index.html` in a modern browser, **or** serve the folder over HTTP (recommended):

   ```bash
   # from inside the project folder
   python -m http.server 8000
   # then visit http://localhost:8000
   ```

   Serving over HTTP (or via a local stack such as XAMPP) avoids the occasional restrictions some browsers place on `file://` pages loading local scripts.

3. Load your data using the file picker or by dragging a CSV onto the drop zone.

An internet connection is required for the base map tiles (served by OpenFreeMap); all application logic runs locally.

## Data format

The app reads a CSV with the following columns. Column names are case-insensitive, and each field accepts any of the listed aliases.

| Field | Accepted column names | Required |
| --- | --- | --- |
| Site ID | `sap_id`, `site_id` | Yes |
| Sector ID | `sector_id`, `uid` | Yes |
| Azimuth (degrees) | `azimuth`, `az` | Yes |
| Latitude | `latitude`, `lat` | Yes |
| Longitude | `longitude`, `long`, `lon` | Yes |
| Set ID | `set_id` | Yes |
| Site type | `site_type`, `sector_count`, `sec_count` | Optional |

Notes:

- **Sector colour** is derived from the numeric suffix of the sector ID (the part after the last `_`): `1` = red, `2` = green, `3` = blue.
- **Azimuth** is a compass bearing in degrees (0 = North, increasing clockwise).
- **Site type**, when present, holds `2` or `3` and drives the automatic beamwidth lock described above. Files without it work exactly the same, minus the auto-lock.

Example:

```csv
sap_id,sector_id,azimuth,latitude,longitude,set_id,site_type
I-AP-AANV-ENB-B001,I-AP-AANV-ENB-B001_1,30,16.6559,82.0335,55,2
```

## Project structure

```
sector_packing_visualizer/
├── index.html        # markup and layout
├── css/
│   └── styles.css    # all styling
└── js/
    ├── map.js        # map setup, GeoJSON layers, style/projection/labels, Map menu
    └── app.js        # data parsing, sets, measure tool, search, sidebar
```

`map.js` loads before `app.js`; both run in shared global scope.

## Notes & limitations

- The **edge-to-edge** measurement samples each fan's outline (~50 points per fan), so its value is accurate to roughly the sampling resolution rather than exact — well within tolerance for planning clearances.
- The **map-label categories** are matched against the style's layer names by pattern; the exact grouping can vary slightly between base-map styles.
- Very large fan radii (hundreds of km) are geodesically correct but, like any 2D map, are subject to the base projection's inherent area distortion.

## Licence

Icons are from [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT). Map tiles and styles are provided by [OpenFreeMap](https://openfreemap.org/). Add your own project licence here.
