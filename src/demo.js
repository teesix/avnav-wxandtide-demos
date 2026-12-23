// Demo van de RWS-laag (PoC): opstart van het navigatiescherm.
import {maakKaart} from './kaart.js';
import {maakApi, toast} from './pluginapi.js';

// de kaarten; de eerste is de standaard (Leno, 21-12: BRT gemodificeerd)
const KAARTEN = [
    {naam: 'BRT gemodificeerd', tegels: 'kaart/pdok/{z}/{x}/{y}.jpg', minzoom: 12, maxzoom: 16, grens: [4.65855, 52.8839, 6.8647, 53.5583]},
    {naam: 'Free Nautical Chart', tegels: 'kaart/fnc/{z}/{x}/{y}.png', minzoom: 8, maxzoom: 16, grens: [4.4, 52.85, 7.212524, 53.7]},
];
// beide kaarten in de balk onder het scherm, welke ook gekozen is (Leno, 21-12)
const BRON = 'Kaarten: BRT gemodificeerd © Kadaster (via PDOK), CC BY 4.0, Free Nautical Chart, FNC NL (RWS), CC0';
let huidigeKaart = KAARTEN[0];
const kaart = maakKaart({doel: 'kaart', ...huidigeKaart, midden: [5.25, 53.3], zoom: 12});
const toonBron = () => { document.getElementById('kaartBron').textContent = BRON; };
toonBron();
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

// Charts: kiezen tussen de kaarten, in een venster zoals ChartSelectDialog van AvNav
// (components/ChartsSelectDialog.tsx r. 180-210, ListItems.tsx r. 43-105, OverlayDialog.tsx r. 299-302)
knop('NavSelectChart', () => {
    if (document.querySelector('.overlay_cover_active')) return;
    const anker = document.querySelector('#navpage .leftPart.dialogAnchor');
    const cover = document.createElement('div');
    cover.className = 'overlay_cover_active'; cover.style.zIndex = '120';
    cover.innerHTML = '<div class="dialog ChartSelectDialog"><h3 class="dialogTitle">Select Chart</h3><div class="listContainer">' +
        KAARTEN.map((k, i) => `<div class="noOverlays listEntry${k === huidigeKaart ? ' activeEntry' : ''} border" data-i="${i}">` +
            `<div class="listSlot"><div class="iconFrame"><span class="icon Charts"></span></div></div>` +
            `<div class="listMain listSlot"><div class="primary">${k.naam}</div></div></div>`).join('') +
        '</div><div class="dialogButtons"><div class="button dialogButton DBCancel"><div class="iconFrame"><span class="icon Cancel"></span></div></div></div></div>';
    anker.insertBefore(cover, anker.firstChild);
    cover.addEventListener('click', (ev) => { if (ev.target === cover) cover.remove(); });
    cover.querySelector('.DBCancel').addEventListener('click', () => cover.remove());
    cover.querySelectorAll('.listEntry').forEach(e => e.addEventListener('click', () => {
        huidigeKaart = KAARTEN[Number(e.dataset.i)];
        kaart.zetKaart(huidigeKaart); toonBron(); cover.remove();
    }));
});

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

// Bevriezen (fase 6, Leno 21-12): knoppen die in de demo niets doen, bevriezen bij aanraken; na 2 s een melding,
// na 5 s ontdooien ze langzaam. Werkende knoppen: zoomen, Charts, Tools en de knoppen van de plugins.
const BEVRIES = {melding: 2000, ontdooi: 5000, toastDuur: 4000, tekst: 'Niet beschikbaar in de demo'};
const WERKEND = ['ZoomIn', 'ZoomOut', 'NavSelectChart', 'NavActions', 'DBCancel', 'ahnwpToggle'];
document.addEventListener('click', (ev) => {
    const b = ev.target.closest('.buttonContainer.main .button, .MainActionDialog .listEntry');
    if (!b || WERKEND.some(n => b.classList.contains(n)) || [...b.classList].some(c => c.startsWith('rws-laag-') || c.startsWith('autohide-'))) return;
    if (b.classList.contains('bevroren')) return;
    // ijs in lagen: blauwe waas, wit met schilfertjes, scheuren (tijden in bevriezen.css; Leno 22-12)
    b.classList.add('bevroren');
    const ijs = document.createElement('span');
    ijs.className = 'ijs';
    ijs.innerHTML = '<i class="waas"></i><i class="wit"></i><i class="schilfers"></i><i class="scheur"></i>';
    b.appendChild(ijs);
    setTimeout(() => toast(BEVRIES.tekst, BEVRIES.toastDuur), BEVRIES.melding);
    setTimeout(() => { ijs.classList.add('ontdooit'); setTimeout(() => { ijs.remove(); b.classList.remove('bevroren'); }, 3000); }, BEVRIES.ontdooi);
}, true);

// de drie plugins, elk met een eigen API zoals AvNav die per plugin maakt
// derde kolom: wat de plugin bij de start in zijn opslag vindt; vierde kolom: afwijkende widget-instellingen
const plugins = [
    // tijdbalk bijna doorzichtig (standaard 15 %); strook van de verborgen tijdbalk is standaard onzichtbaar (0.3.19);
    // diepgang 0,6 m (standaard 1,5 m)
    ['rws-laag', 'plugin/rws-laag/', {instellingen: {loket}, weergave: {barTransparency: 90, draft: 0.6}}, {}],
    // schaalbalk 3x zo lang (standaard 180 px)
    ['scalebar-double-uom', 'plugin/scalebar/', {}, {maxWidthUnit: '%', maxWidth: 35}],
    ['autohide-nav-widget-panels', 'plugin/autohide/', {}, {}],
];
for (const [naam, map, opslagStart, widgetStart] of plugins) {
    const basis = new URL(map, location.href).href;
    const mod = await import(basis + 'plugin.mjs');
    await mod.default(maakApi({kaart, pluginNaam: naam, basis, opslagStart, widgetStart}));
}
// data direct bij het openen: één keer 'Fetch now', zoals een gebruiker het in het RWS-paneel doet; het paneel
// blijft daarbij onzichtbaar. 'Fetch automatically' blijft uit (Leno, 21-12).
{
    const verberg = document.createElement('style');
    verberg.textContent = '.rwslPaneel{visibility:hidden!important}';
    document.head.append(verberg);
    try {
        document.querySelector('.button[class*="rwsInstel"]')?.click();
        document.querySelector('.rwslPaneel [name=ophalen]')?.click();
        document.querySelector('.rwslPaneel [name=sluit]')?.click();
    } finally {
        verberg.remove();
    }
}
window.demoKlaar = true;
