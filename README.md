# avnav-wxandtide-demos

Demo van de RWS-laag (PoC) in een nagebootst AvNav-navigatiescherm. Bij de start privé, zonder Pages.

- `site/` is de pagina zoals Pages hem serveert. De data (`site/loket/`) zet `avnav-rws-demo-feed` er op de tak `gh-pages` bij.
- `src/` broncode; `npm run bouw` maakt `site/index.html` (uit `av/`) en `site/demo.js`.
- `av/` het navigatiescherm en het Tools-venster zoals AvNav ze opbouwt (tag `release-20261102`), vastgelegd uit de draaiende webapp.
- `tools/neem-plugins-over.sh` zet de drie plugins in `site/plugin/` (versies in `site/plugin/VERSIES.txt`).

Overgenomen uit AvNav (MIT, Andreas Vogel): `src/drawing.js` (ongewijzigd), delen van `mapholder.js`, `navlayer.js`,
`MapWidget.jsx`, `Addons.ts`, `Toast.tsx` (bron per regel in de code), de CSS en de iconen in `site/avnav/`.
