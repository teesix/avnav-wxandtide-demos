// Demo van de RWS-laag (PoC): opstart van het navigatiescherm.
import {maakKaart} from './kaart.js';
import {maakApi} from './pluginapi.js';

const kaart = maakKaart({
    doel: 'kaart',
    tegels: 'kaart/fnc/{z}/{x}/{y}.png',
    minzoom: 8, maxzoom: 16,
    midden: [5.25, 53.3], zoom: 11,
});
window.demoKaart = kaart;

// knoppen van AvNav: alleen zoomen werkt
const knop = (naam, f) => { const b = document.querySelector('.buttonContainer.main .button.' + naam); if (b) b.addEventListener('click', f); };
knop('ZoomIn', () => kaart.veranderZoom(+1));
knop('ZoomOut', () => kaart.veranderZoom(-1));
window.addEventListener('resize', () => kaart.updateSize());

// Het loket is een map met vaste bestanden naast de pagina. Een statische server kan geen POST /vraag
// beantwoorden; de pagina geeft daarop de status uit /gebieden terug (de data staat al klaar, er hoeft niets verwerkt te worden).
const loket = new URL('loket', location.href).href;
const echteFetch = window.fetch.bind(window);
window.fetch = async (url, opties = {}) => {
    const u = String(url);
    if (u.startsWith(loket + '/vraag/') && (opties.method || 'GET').toUpperCase() === 'POST') {
        const gebied = u.slice((loket + '/vraag/').length);
        const g = await (await echteFetch(loket + '/gebieden', {signal: opties.signal})).json();
        const st = (g.gebieden || []).find(x => x.gebied === gebied);
        return new Response(JSON.stringify(st || {fout: 'onbekend gebied'}), {status: st ? 200 : 404, headers: {'Content-Type': 'application/json'}});
    }
    return echteFetch(url, opties);
};

// Tools: het venster 'Navigation tools' zoals in AvNav (vastgelegd in av/tools.html). Alleen de rij van autohide
// doet iets (die zet de plugin er zelf in); Cancel of een tik naast het venster sluit het (OverlayDialog.tsx r. 48-52).
knop('NavActions', () => {
    if (document.querySelector('.overlay_cover_active')) return;
    const anker = document.querySelector('#navpage .leftPart.dialogAnchor');
    anker.insertBefore(document.getElementById('toolsVenster').content.cloneNode(true), anker.firstChild);
    const cover = anker.querySelector(':scope > .overlay_cover_active');
    cover.addEventListener('click', (ev) => { if (ev.target === cover) cover.remove(); });
    cover.querySelector('.DBCancel').addEventListener('click', () => cover.remove());
});

// de drie plugins, elk met een eigen API zoals AvNav die per plugin maakt
const plugins = [
    ['rws-laag', 'plugin/rws-laag/', {instellingen: {loket}}],
    ['scalebar-double-uom', 'plugin/scalebar/', {}],
    ['autohide-nav-widget-panels', 'plugin/autohide/', {}],
];
for (const [naam, map, opslagStart] of plugins) {
    const basis = new URL(map, location.href).href;
    const mod = await import(basis + 'plugin.mjs');
    await mod.default(maakApi({kaart, pluginNaam: naam, basis, opslagStart}));
}
window.demoKlaar = true;
