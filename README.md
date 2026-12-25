# Sector Packing Visualizer

An offline-first web app for visualizing 5G/LTE sector coverage fans across a map. Load a CSV of sector data, select the sets you want to inspect, and see their coverage fans rendered as accurate geodesic polygons on an interactive MapLibre map — with tools for measuring distances between sites and their fan edges.

Built with [MapLibre GL JS](https://maplibre.org/) `v5.24.0` and [OpenFreeMap](https://openfreemap.org/) tiles. No API keys, no build step, no framework — just static HTML, CSS, and JavaScript.

## Features

- **Geodesic sector fans** — fans are rendered as true great-circle polygons via native MapLibre GeoJSON layers (GPU-accelerated), so they stay correctly shaped under both Mercator and globe projections at any latitude or radius.
- **Set-based selection** — pick one or more sets from the in-view list (or by ID) to draw their sectors. Selected sectors and their site markers persist across the map regardless of viewport.
- **Adjustable fan size** — a slider sets the coverage radius, in either fixed on-screen pixels (`px`) or real-world meters/kilometres (`m`).
- **Actual beamwidth per set** — when the CSV includes a `site_type` column, every sector is drawn at its real beamwidth (2-sector sites → 180°, 3-sector sites → 120°), so selections mixing both types are shown correctly. Files without `site_type` draw every sector at 120°. (A manual 120°/180° toggle still exists in the code but is hidden; see `index.html`.)
- **Site dot tooltip** — hovering (or, on touch screens, tapping) a yellow site dot shows a small table of that site's sectors: sector ID, set ID and azimuth.
- **Searched site** — the searched site is ringed; clicking its dot shows or hides that site's own sectors (and nothing else). Dots of sites in selected sets are hover-only. Clicks on dots are ignored while the measure tool is active. To remove the searched site from the map, click the × in the search box (or press Esc in the box).
- **Export** — a configurable export dialog (download icon in the sidebar header):
  - **Include** any combination of: selected sets, sets in view, the searched site, set IDs typed as lists/ranges (`12, 40-55, 300`), pasted site IDs, or the entire dataset (duplicates removed; unknown IDs are reported).
  - **Filters**: site type (2/3-sector) and "only inside the current map view".
  - **Layouts**: one row per sector, one row per site (sector / azimuth / set ID side by side), or a per-set summary (sectors, sites, centre point).
  - **Columns**: pick columns, including derived ones (sector number, beamwidth, sectors/sites in set), with headers either as written in your CSV or standardised.
  - **Formats**: CSV, GeoJSON or KML. Geo formats export fan polygons at the current size (per sector), site points (per site) or set centre points (per set), ready for QGIS or Google Earth.
  - **Measurements**: every completed A → B measurement is logged for the session and can be exported as CSV.
- **Measure tool** — click two points (which snap to sector apexes) to measure:
  - straight-line distance between the two points (**A ↔ B**),
  - each point to the nearest edge of the other's fan (**A → B edge**, **B → A edge**),
  - the shortest gap between the two fan outlines (**A edge ↔ B edge**).
  Each readout line can be toggled on/off by clicking its colour swatch.
- **Map menu** — a single top-left menu for map display options:
  - **Base map** — five OpenFreeMap styles (Dark, Fiord, Positron, Liberty, Bright) plus **Satellite** (Esri World Imagery), with an optional place-names overlay,
  - **Projection** — flat (Mercator) or globe,
  - **Map labels** — independently toggle Places, POI, Roads, and Transit labels (off by default; vector basemaps only),
  - **Font** — IBM Plex Sans (default), Roboto, Barlow or Jost. Fonts are bundled in `fonts/`, so they work offline; your choice is remembered.
- **Search** — find a site by SAP/site ID (flies to it and highlights it), or find a set by ID (selects and draws it).
- **Site / set / sector counts** and a live count of drawn sectors.
- **Legend** (bottom-left of the map) — appears while anything is drawn: sector colours with how many of each are drawn, the selected set IDs, the beamwidth(s) and fan size in use, and what the site markers mean. Click its header to fold it; it folds itself on small windows when a measurement needs the room. The measure tool sits just above it.
- **Fit to selection** — the button above the zoom controls zooms to everything drawn (or the whole dataset if nothing is selected).
- **Cursor coordinates** — latitude/longitude under the mouse at the bottom of the map (on touch screens: of the tapped point); click to copy.
- **Messages** — short notices at the top of the map confirm actions (data loaded, set added, export saved, coordinates copied) and flag problems (set not found, no matching site).
- **Consistent buttons** — the app's own buttons use the same states: muted at rest, bright icon/text with an accent border on hover, and accent fill with dark icon/text when selected or active. MapLibre's built-in zoom and compass buttons keep their native look.
- **Collapsible sidebar** to hand the full width to the map (button, or press `[`).
- **Phones and touch screens**:
  - On screens up to 680 px wide the panel becomes a **bottom sheet** over a full-screen map, with three heights: *peek* (title and search), *half* (stats, size and sets) and *full* (long set list). Drag the handle, the title row or the "Sets in view" row; tap the handle to step up. The map controls, legend and measure tool ride just above the sheet.
  - **Tap instead of hover**: tapping a site dot or a fan opens its tooltip; tapping empty map closes it. The searched site's dot still toggles its sectors on tap.
  - **Coordinates** show the tapped point, at the top centre of the map.
  - "Sets in view", the export's "inside the current map view" filter, fit to selection and search all use the part of the map above the sheet. At full height the list keeps the half-height view.
  - Larger buttons on touch screens; held sideways, phones keep the side panel (a little wider). Desktop with a mouse is unchanged.
- **Theme** — System (default; follows your Windows light/dark setting, live), Light or Dark, from the switch in the sidebar header. Your choice is remembered.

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
- **Site type**, when present, holds `2` or `3` and sets each sector's beamwidth (2 → 180°, 3 → 120°). Files without it draw all sectors at 120°.
- Original values (coordinates, azimuths, sector IDs, header names) are kept exactly as loaded, so exports round-trip to the source format.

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
├── fonts/            # bundled interface fonts + their licences (SIL OFL)
└── js/
    ├── map.js        # map setup, GeoJSON layers, style/projection/labels, Map menu
    ├── app.js        # data parsing + indexes, sets, measure tool, tooltips, search, sidebar, phone bottom sheet
    └── export.js     # export dialog: CSV / GeoJSON / KML, measurement log
```

Scripts load in the order `map.js` → `app.js` → `export.js` and share global scope.

## Notes & limitations

- The **edge-to-edge** measurement samples each fan's outline (~50 points per fan), so its value is accurate to roughly the sampling resolution rather than exact — well within tolerance for planning clearances.
- The **map-label categories** are matched against the style's layer names by pattern; the exact grouping can vary slightly between base-map styles.
- Very large fan radii (hundreds of km) are geodesically correct but, like any 2D map, are subject to the base projection's inherent area distortion.
- GeoJSON/KML exports are capped at 50,000 fan polygons (400,000 points) to keep files usable; CSV has no cap.
- The phone layout was tested in Microsoft Edge's phone emulation (touch on). Real iPhone Safari and on-device speed with the full dataset are still to be checked.
- In `px` size mode, exported fan polygons use the on-screen size converted to metres at the current zoom; switch Size to `m` for a fixed real-world radius.

## Licence

Icons are from [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT). Map tiles and styles are provided by [OpenFreeMap](https://openfreemap.org/); satellite imagery by [Esri](https://www.esri.com/) World Imagery (free for light, non-commercial use; check licensing before wider use). Fonts IBM Plex Sans, Roboto, Barlow and Jost are under the SIL Open Font License (see `fonts/`). Add your own project licence here.
