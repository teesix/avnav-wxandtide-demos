/*
 * rws-laag 0.3.20
 * AvNav-plugin: verwachte stroming en actuele diepte (RWS DCSM-FM via het loket) als laag op de kaart,
 * met een eigen tijdbalk. Proof of concept volgens FO RWS-laag v0.17.
 * Niet voor navigatie.
 * GPL-3.0-or-later
 */
import {sha256, gunzip, Run, Bodem, contour, koppel, afronden, diepteVeld, KN_PER_MS} from './rwsdata.mjs';

const NAAM = 'rws-laag';
const CLS = 'rwsl';
const DB_NAAM = 'rws-laag';
const STATUS_INTERVAL_MS = 10 * 60e3;

const STANDAARD = {
    loket: '',
    fallback: '', sleutel: '',
    gebied: 'wadden',
    variant: '800m-60min',
    bodem: 'actueel',               // actueel | vorige
    actueelTotDagen: 0,             // 0 = alleen nu (eenmalig)
    autoOphalen: false,
    autoPerUur: 6,
    autoVan: 6, autoTot: 23,
    alleenWifi: false,
};

// Weergave- en gedragsinstellingen, in het instellingenscherm achter RWS ⚙ → ⚙ (Engels, zoals AvNav).
const WIDGET_PARAMS = {
    showCurrent: {type: 'BOOLEAN', default: true, displayName: 'current arrows'},
    currentColor: {type: 'COLOR', default: '#0b2470', displayName: 'arrow colour'},
    arrowSize: {type: 'FLOAT', default: 1, list: [0.3, 3], displayName: 'arrow size', description: 'factor for the arrow length; the whole arrow scales with the current speed'},
    showCurrentValues: {type: 'BOOLEAN', default: true, displayName: 'current values', description: 'speed next to the arrows when zoomed in (map width 20 km or less)'},
    currentUnit: {type: 'SELECT', default: 'kn', list: ['kn', 'm/s'], displayName: 'current unit'},
    showDepth: {type: 'BOOLEAN', default: true, displayName: 'depth lines'},
    depth1: {type: 'FLOAT', default: 0, list: [-5, 30], displayName: 'depth line 1 (m)', description: 'water depth at the selected time (water level minus seabed); 0 = the edge where flats fall dry'},
    depth1Color: {type: 'COLOR', default: '#c8a000', displayName: 'depth line 1 colour'},
    depth2: {type: 'FLOAT', default: 2, list: [-5, 30], displayName: 'depth line 2 (m)', description: 'water depth at the selected time, in metres'},
    depth2Color: {type: 'COLOR', default: '#00b8d4', displayName: 'depth line 2 colour'},
    depth3: {type: 'FLOAT', default: 5, list: [-5, 30], displayName: 'depth line 3 (m)', description: 'water depth at the selected time, in metres'},
    depth3Color: {type: 'COLOR', default: '#1e5bd6', displayName: 'depth line 3 colour'},
    depthLineWidth: {type: 'FLOAT', default: 1.5, list: [0.5, 6], displayName: 'depth line width'},
    showDraft: {type: 'BOOLEAN', default: true, displayName: 'draft line', description: 'line at draft plus keel clearance'},
    draft: {type: 'FLOAT', default: 1.5, list: [0, 10], displayName: 'draft (m)'},
    keelClearance: {type: 'FLOAT', default: 0.3, list: [0, 5], displayName: 'keel clearance (m)', description: 'added to the draft; the red line lies where the water is just deep enough'},
    draftColor: {type: 'COLOR', default: '#e0201b', displayName: 'draft line colour'},
    draftLineWidth: {type: 'FLOAT', default: 1.5, list: [0.5, 6], displayName: 'draft line width'},
    depthSmoothing: {type: 'NUMBER', default: 50, list: [0, 100], displayName: 'line smoothing (0-100)', description: 'rounds the depth and draft lines; 0 = raw lines with all detail, 50 = light, 100 = strong'},
    showDepthLabels: {type: 'BOOLEAN', default: true, displayName: 'depth values on the lines', description: 'the depth in metres along each line'},
    barSide: {type: 'SELECT', default: 'right', list: ['right', 'left'], displayName: 'time bar side', description: 'the bar moves aside for AvNav\'s buttons by itself'},
    barWidth: {type: 'NUMBER', default: 64, list: [40, 160], displayName: 'time bar width (px)'},
    barTransparency: {type: 'NUMBER', default: 15, list: [0, 100], displayName: 'time bar transparency (%)', description: 'only the white background: 0 = solid, 100 = fully clear; scale, text and buttons stay solid'},
    barTop: {type: 'NUMBER', default: 60, list: [0, 400], displayName: 'time bar top margin (px)', description: 'space above the bar, for example for the compass'},
    barBottom: {type: 'NUMBER', default: 120, list: [0, 400], displayName: 'time bar bottom margin (px)', description: 'keeps the bar clear of the panel at the bottom'},
    barToEdge: {type: 'BOOLEAN', default: true, displayName: 'time bar to the edge when buttons hide', description: 'with AvNav\'s auto hide buttons on, the bar moves over to the screen edge; the bottom right corner stays free to bring the buttons back'},
    barLineWidth: {type: 'FLOAT', default: 1.5, list: [1, 4], displayName: 'time bar line width (px)', description: 'thickness of the hour ticks; day lines are twice as thick'},
    autoHide: {type: 'BOOLEAN', default: false, displayName: 'auto hide time bar', description: 'hide the time bar after a while without touching it; a long press on its place (light strip) brings it back, a short tap there works as usual on the map'},
    barAutoHide: {type: 'NUMBER', default: 30, list: [2, 600], displayName: 'auto hide after (s)', description: 'seconds without touching the time bar before it hides; switch auto hide on in the first RWS screen'},
    stripTransparency: {type: 'NUMBER', default: 100, list: [0, 100], displayName: 'hidden time bar strip transparency (%)', description: 'the light strip left at the place of a hidden time bar; a long press on it brings the bar back. 100 = invisible, the long press still works'},
    playSpeed: {type: 'SELECT', default: '30 min/s', list: ['15 min/s', '30 min/s', '1 h/s', '2 h/s'], displayName: 'playback speed', description: 'model time per real second; playback pauses while you move the map'},
};
const AUTO_MIN = 6, AUTO_MAX = 23; // nachtgrens van het loket (NACHT = 23-6)
const UREN = Array.from({length: 24}, (_, u) => [u, String(u).padStart(2, '0') + ':00']);
const WP_STANDAARD = Object.fromEntries(Object.entries(WIDGET_PARAMS).map(([k, v]) => [k, v.default]));
const SPEELSNELHEID = {'15 min/s': 0.25, '30 min/s': 0.5, '1 h/s': 1, '2 h/s': 2};

// ---------- opslag aan boord (FO keuze 7: C proberen, anders A) ----------
// C (bestandsfuncties van de AvNav-server) heeft geen officiële plugin-API; deze proof of concept
// gebruikt daarom A: IndexedDB in de browser, met een verzoek om blijvende opslag.
class Opslag {
    constructor() { this.db = undefined; this.blijvend = undefined; }
    async open() {
        if (this.db) return this.db;
        if (navigator.storage && navigator.storage.persist) {
            try { this.blijvend = await navigator.storage.persist(); } catch (e) { this.blijvend = false; }
        }
        this.db = await new Promise((ok, fout) => {
            const r = indexedDB.open(DB_NAAM, 1);
            r.onupgradeneeded = () => r.result.createObjectStore('bestanden');
            r.onsuccess = () => ok(r.result);
            r.onerror = () => fout(r.error);
        });
        return this.db;
    }
    async _tx(modus, fn) {
        const db = await this.open();
        return new Promise((ok, fout) => {
            const tx = db.transaction('bestanden', modus);
            const r = fn(tx.objectStore('bestanden'));
            tx.oncomplete = () => ok(r && r.result);
            tx.onerror = () => fout(tx.error);
        });
    }
    lees(sleutel) { return this._tx('readonly', s => s.get(sleutel)); }
    schrijf(sleutel, waarde) { return this._tx('readwrite', s => s.put(waarde, sleutel)); }
    wis(sleutel) { return this._tx('readwrite', s => s.delete(sleutel)); }
    sleutels() { return this._tx('readonly', s => s.getAllKeys()); }
}

// ---------- loket met fallback (R15) ----------
class Loket {
    constructor(inst) { this.inst = inst; this.gebruikt = undefined; }
    adressen() { return [this.inst.loket, this.inst.fallback].map(a => (a || '').trim().replace(/\/+$/, '')).filter(Boolean); }
    async haal(pad, opties = {}, timeoutMs = 20000) {
        let laatsteFout;
        for (const adres of this.adressen()) {
            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), timeoutMs);
            try {
                const kop = Object.assign({}, opties.headers || {});
                if (opties.method === 'POST' && (this.inst.sleutel || '').trim()) kop['X-Sleutel'] = this.inst.sleutel.trim();
                const r = await fetch(adres + pad, {...opties, headers: kop, signal: ctl.signal});
                if (r.status === 401) throw Object.assign(new Error('access key missing or wrong; enter it under RWS ⚙'), {sleutelFout: true});
                if (r.status === 429) throw new Error('too many requests, try again in a minute');
                if (!r.ok && r.status >= 500) throw new Error(`server ${r.status}`);
                this.gebruikt = adres;
                return r;
            } catch (e) {
                laatsteFout = e.name === 'AbortError' ? new Error('loket antwoordt niet') : e;
            } finally { clearTimeout(timer); }
        }
        throw laatsteFout || new Error('geen loket-adres ingesteld');
    }
    async json(pad, opties) {
        const r = await this.haal(pad, opties);
        if (!r.ok) throw new Error(`${pad}: ${r.status}`);
        return r.json();
    }
    async bytes(pad, timeoutMs = 300000) {
        const r = await this.haal(pad, {}, timeoutMs);
        if (!r.ok) throw new Error(`${pad}: ${r.status}`);
        return r.arrayBuffer();
    }
    get opFallback() { return this.gebruikt && this.adressen()[0] !== this.gebruikt; }
}

const fmtTijd = (t, metDatum = true) => {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    const tijd = `${p(d.getHours())}:${p(d.getMinutes())}`;
    return metDatum ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${tijd}` : tijd;
};
const DAGEN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MAANDEN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default async (api) => {
    const inst = Object.assign({}, STANDAARD, api.getLocalStorage('instellingen', {}) || {});
    const bewaarInst = () => api.setLocalStorage('instellingen', inst);
    // venster voor automatisch ophalen binnen de nachtgrens van het loket houden (oude opslag kon breder zijn)
    if (!(inst.autoVan >= AUTO_MIN && inst.autoTot <= AUTO_MAX && inst.autoVan < inst.autoTot)) { inst.autoVan = AUTO_MIN; inst.autoTot = AUTO_MAX; }
    const opslag = new Opslag();
    const loket = new Loket(inst);
    const storeTijd = api.getStoreBaseKey() + '.tijd';
    const log = (t) => { if (api.log) api.log(NAAM + ': ' + t); };

    // toestand
    let run, bodem, tijd = Date.now(), realtime = true, afspelen;
    // is er een vorige bodemversie op dit apparaat (anders is 'previous version' niet te kiezen)
    let heeftVorige = false;
    let laatsteKaartBeweging = 0, vorigKaartBeeld = '', geenLaagSinds = 0, geenLaagGeduwd = false;
    let tekenFout = '';
    let status = '', serverRun, bezigTot, volgendeServer, vraagTot, gestartOp, gestartRun, laatsteStatus = 0, laatsteAutoOphalen = 0, wachtOpVariant;
    const gelezen = new Set(api.getLocalStorage('gelezen', []) || []);
    const kaartContexten = new Set();
    // weergave-instellingen uit de widget (laatst getekende); tot de eerste tekening de standaard
    let wp = Object.assign({}, WP_STANDAARD, api.getLocalStorage('weergave', {}) || {});
    // opgeslagen waarden van oudere versies controleren: buiten de huidige grenzen of van het verkeerde soort
    // wordt de standaard (vroeger betekende 'auto hide after' 0 bijvoorbeeld 'nooit'; nu is 2 het minimum)
    for (const [k, d] of Object.entries(WIDGET_PARAMS)) {
        let v = wp[k];
        if (d.type === 'FLOAT' || d.type === 'NUMBER') {
            v = Number(v);
            if (!isFinite(v) || (d.list && (v < d.list[0] || v > d.list[1]))) v = d.default;
        } else if (d.type === 'BOOLEAN') { if (typeof v !== 'boolean') v = d.default; }
        else if (d.type === 'SELECT') { if (!d.list.includes(v)) v = d.default; }
        else if (typeof v !== 'string' || !v) v = d.default;
        wp[k] = v;
    }
    const bewaarWp = () => api.setLocalStorage('weergave', wp);
    const timers = [];
    const elke = (fn, ms) => timers.push(setInterval(fn, ms));

    const herteken = () => {
        api.setStoreData(storeTijd, tijd);
        for (const c of kaartContexten) { try { c.triggerRender(); } catch (e) { /* weg */ } }
        tekenBalk();
    };
    // status mag een functie zijn: dan wordt hij elke seconde opnieuw opgebouwd (aftellen in minuten)
    const zetStatus = (t) => { status = t; tekenBalk(); };
    const statusTekst = () => (typeof status === 'function' ? status() : status) || '';
    const nogTeGaan = () => {
        const min = Math.round((bezigTot - Date.now()) / 6e4);
        return min >= 1 ? `expected in about ${min} min` : 'expected any moment now';
    };

    // ---------- laden uit de opslag ----------
    async function laadRun(index, variant) {
        const opgeslagen = await opslag.lees('data:' + variant.bestand);
        if (!opgeslagen) return false;
        run = new Run(index, variant, await gunzip(opgeslagen));
        return true;
    }
    async function laadBodem(versie) {
        const meta = await opslag.lees('bodemmeta:' + versie);
        if (!meta) return false;
        const gem = await opslag.lees('bodem:' + meta.bestand);
        const extra = (meta.extra || []).find(e => e.id === 'ondiepst');
        const ond = extra ? await opslag.lees('bodem:' + extra.bestand) : undefined;
        if (!gem) return false;
        bodem = new Bodem(meta, await gunzip(gem), ond ? await gunzip(ond) : undefined);
        return true;
    }
    async function laadUitOpslag() {
        try {
            const st = await opslag.lees('stand:' + inst.gebied);
            if (st && st.index) {
                const v = st.index.varianten.find(x => x.id === st.variant);
                if (v) await laadRun(st.index, v);
            }
            heeftVorige = !!(st && st.bodemVorige);
            const versie = st && (inst.bodem === 'vorige' && st.bodemVorige ? st.bodemVorige : st.bodemActueel);
            if (versie) await laadBodem(versie);
            if (run) zetStatus('');
            else zetStatus('No data on this device yet. Tap RWS ⚙, then Fetch now.');
        } catch (e) {
            log('laden uit opslag: ' + e);
            zetStatus('Storage not readable: ' + e.message);
        }
    }

    // ---------- ophalen (R7) ----------
    async function haalBestand(pad, verwachtSha) {
        const buf = await loket.bytes(pad);
        if (verwachtSha) {
            const sha = await sha256(buf);
            if (sha !== verwachtSha) throw new Error('checksum mismatch; file discarded');
        }
        return buf;
    }
    // bodem (R16): alleen downloaden als de versie verandert; werkt 'stand' bij (opslaan doet de aanroeper)
    async function werkBodemBij(st2, stand) {
        const bv = st2 && st2.bodem;
        if (bv && bv.actueel) {
            for (const versie of [bv.actueel, bv.vorige].filter(Boolean)) {
                if (await opslag.lees('bodemmeta:' + versie)) continue;
                const info = (bv.versies || []).find(x => x.versie === versie);
                if (!info) continue;
                const meta = await loket.json(`/bodem/${inst.gebied}/${info.json}`);
                const bestanden = [{bestand: meta.bestand, sha256: meta.sha256},
                    ...(meta.extra || []).filter(e => e.id === 'ondiepst')];
                for (const b of bestanden) {
                    await opslag.schrijf('bodem:' + b.bestand, await haalBestand(`/bodem/${inst.gebied}/${b.bestand}`, b.sha256));
                }
                await opslag.schrijf('bodemmeta:' + versie, meta);
            }
            stand.bodemActueel = bv.actueel;
            stand.bodemVorige = bv.vorige || undefined;
            heeftVorige = !!stand.bodemVorige;
        }
    }
    // in slaapstand (niemand gebruikt het scherm) alleen nog de bodem bijhouden, hooguit eens per 6 uur
    async function bodemCheck() {
        const st2 = await vraagStatus();
        const stand = (await opslag.lees('stand:' + inst.gebied)) || {};
        await werkBodemBij(st2, stand);
        await opslag.schrijf('stand:' + inst.gebied, stand);
        const versie = inst.bodem === 'vorige' && stand.bodemVorige ? stand.bodemVorige : stand.bodemActueel;
        if (versie && (!bodem || bodem.versie !== versie)) { await laadBodem(versie); herteken(); }
    }
    // status van het loket overnemen (na Fetch now, en bij het openen van het paneel)
    function leesStatus(st) {
        const t = (x) => x ? Date.parse(x) : undefined;
        serverRun = st.pakket ? t(st.pakket.run) : undefined;
        volgendeServer = t(st.volgende_update_verwacht);
        vraagTot = t(st.vraag_tot);
        gestartOp = t(st.gestart);
        gestartRun = t(st.gestart_run);
        bezigTot = st.bezig && st.klaar_verwacht ? t(st.klaar_verwacht) : undefined;
    }
    // alleen lezen (GET), start geen verwerking; hooguit eens per minuut
    async function verversStatus() {
        if (Date.now() - laatsteStatus < 60e3) return;
        const st = await vraagStatus();
        if (st) { leesStatus(st); tekenBalk(); }
    }
    async function vraagStatus() {
        const g = await loket.json('/gebieden');
        laatsteStatus = Date.now();
        const gebied = (g.gebieden || []).find(x => x.gebied === inst.gebied);
        toonMeldingen(g.meldingen || []);
        return gebied;
    }
    // Wacht de server nog op verwerking (nieuwe run of een gekozen fijnere variant), dan zelf nog eens
    // kijken als die klaar zou moeten zijn: hooguit 4 keer na een tik op Fetch now, minstens 1 minuut ertussen.
    let naKijkTimer, naKijkRest = 0;
    function planNaKijken() {
        clearTimeout(naKijkTimer);
        const wacht = (wachtOpVariant && run && run.variant.id !== inst.variant) || (bezigTot && bezigTot > Date.now()) || (!run && bezigTot);
        if (!wacht || naKijkRest <= 0) return;
        naKijkRest--;
        const ms = Math.min(20 * 6e4, Math.max(6e4, (bezigTot || Date.now()) - Date.now() + 6e4));
        naKijkTimer = setTimeout(() => ophalen({stil: true, naKijk: true}), ms);
    }
    async function ophalen({stil = false, naKijk = false} = {}) {
        if (!naKijk) naKijkRest = stil ? 0 : 4;
        try {
            zetStatus('Fetching...');
            const body = {variant: inst.variant};
            // Keep current: steeds 1 dag vooruit, bij elke ophaalbeurt opnieuw
            if (inst.actueelTotDagen > 0) body.tot = new Date(Date.now() + 864e5).toISOString();
            // zonder geldige sleutel start het loket geen verwerking, maar het gepubliceerde pakket kan wel binnenkomen
            let st, sleutelFout = '';
            try {
                st = await loket.json('/vraag/' + inst.gebied, {
                    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
                });
            } catch (e) {
                if (!e.sleutelFout) throw e;
                sleutelFout = e.message;
            }
            const st2 = await vraagStatus().catch(() => undefined);
            if (!st) st = st2 || {};
            leesStatus(st);
            const stand = (await opslag.lees('stand:' + inst.gebied)) || {};
            await werkBodemBij(st2, stand);
            // stroming en waterstand: alleen als de run nieuwer is dan wat er al staat
            if (serverRun && (!run || serverRun > run.runTijd || (run.variant.id !== inst.variant && run.variant.id !== wachtOpVariant))) {
                const index = await loket.json('/index/' + inst.gebied);
                // varianten worden alleen gemaakt als er vraag naar is; tot de gekozen klaar is, de standaard
                const gekozen = (index.varianten || []).find(v => v.id === inst.variant);
                const variant = gekozen || index.varianten.find(v => v.id === '800m-60min') || index.varianten[0];
                if (!gekozen) wachtOpVariant = inst.variant; else wachtOpVariant = undefined;
                zetStatus(`Downloading ${(variant.bytes / 1e6).toFixed(1)} MB...`);
                const buf = await haalBestand(`/bestand/${inst.gebied}/${variant.bestand}`, variant.sha256);
                const nieuw = new Run(index, variant, await gunzip(buf));
                await opslag.schrijf('data:' + variant.bestand, buf);
                const oud = stand.index && stand.index.varianten.find(v => v.id === stand.variant);
                stand.index = index; stand.variant = variant.id;
                await opslag.schrijf('stand:' + inst.gebied, stand);
                if (oud && oud.bestand !== variant.bestand) await opslag.wis('data:' + oud.bestand);
                run = nieuw;
            } else {
                await opslag.schrijf('stand:' + inst.gebied, stand);
            }
            const versie = inst.bodem === 'vorige' && stand.bodemVorige ? stand.bodemVorige : stand.bodemActueel;
            if (versie && (!bodem || bodem.versie !== versie)) await laadBodem(versie);
            laatsteAutoOphalen = Date.now();
            if (sleutelFout) {
                zetStatus('No new processing started: ' + sleutelFout + '. The latest published package was fetched.');
            } else if (!run) {
                zetStatus(() => 'No current server data at the moment' + (bezigTot ? ', ' + nogTeGaan() : '') + '.');
            } else if (wachtOpVariant && run.variant.id !== inst.variant) {
                const v = inst.variant, nu = run.variant.id;
                zetStatus(() => `Detail ${v} is being made${bezigTot ? ', ' + nogTeGaan() : ''}; until then ${nu}.`);
            } else if (bezigTot && bezigTot > Date.now()) {
                zetStatus(() => 'Newer run is being processed, ' + nogTeGaan() + '.');
            } else {
                zetStatus(loket.opFallback ? 'Via fallback server.' : '');
            }
            herteken();
            planNaKijken();
        } catch (e) {
            log('ophalen: ' + e);
            zetStatus('Fetch failed: ' + e.message);
            if (!stil) api.showToast('RWS layer: ' + e.message, 5000);
        }
    }

    // Schermactiviteit: zonder aanraking of toets in de afgelopen 24 uur gaat de plugin in slaapstand.
    // Dan geen automatisch ophalen meer (en dus ook geen verlenging van Keep current op de server);
    // alleen de bodem wordt nog bijgehouden.
    let laatsteActiviteit = Date.now(), laatsteBodemCheck = Date.now();
    const activiteit = () => { laatsteActiviteit = Date.now(); };
    window.addEventListener('pointerdown', activiteit, true);
    window.addEventListener('keydown', activiteit, true);
    const slaapt = () => Date.now() - laatsteActiviteit > 24 * 36e5;
    elke(() => {
        if (!slaapt() || Date.now() - laatsteBodemCheck < 6 * 36e5) return;
        laatsteBodemCheck = Date.now();
        bodemCheck().catch(e => log('bodemcheck: ' + e));
    }, 10 * 60e3);
    // automatisch ophalen (optie, standaard uit; FO keuze 3 en 5), alleen binnen het venster en als
    // het scherm het afgelopen etmaal gebruikt is
    elke(() => {
        if (!inst.autoOphalen || slaapt()) return;
        const u = new Date().getHours();
        if (u < inst.autoVan || u >= inst.autoTot) return;
        if (Date.now() - laatsteAutoOphalen < inst.autoPerUur * 36e5) return;
        const verb = navigator.connection;
        if (inst.alleenWifi && verb && verb.type && verb.type !== 'wifi' && verb.type !== 'ethernet') return;
        if (Date.now() - laatsteStatus < STATUS_INTERVAL_MS) return;
        ophalen({stil: true});
    }, 60e3);

    // ---------- meldingen (R17) ----------
    // eigen venster: wegklikken met Gelezen, links klikbaar; pas na Gelezen telt hij als gelezen
    const melding = document.createElement('div');
    melding.className = CLS + 'Melding';
    melding.style.display = 'none';
    document.body.appendChild(melding);
    let meldingRij = [];
    const esc = (t) => String(t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
    const metLinks = (t) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
    function toonVolgendeMelding() {
        const m = meldingRij[0];
        if (!m) { melding.style.display = 'none'; return; }
        melding.innerHTML = `<h3>${esc(m.titel || 'Message')}</h3><p>${metLinks(m.tekst || '')}</p>
          <div class="${CLS}Knoppen"><button name="gelezen">OK</button></div>`;
        melding.querySelector('[name=gelezen]').addEventListener('click', () => {
            gelezen.add(m.id);
            api.setLocalStorage('gelezen', [...gelezen].slice(-200));
            meldingRij.shift();
            toonVolgendeMelding();
        });
        melding.style.display = '';
    }
    function toonMeldingen(lijst) {
        const nieuw = lijst.filter(m => m && m.id && !gelezen.has(m.id) && !(m.gebied && m.gebied !== inst.gebied)
            && !meldingRij.some(x => x.id === m.id));
        if (!nieuw.length) return;
        meldingRij = meldingRij.concat(nieuw);
        if (melding.style.display === 'none') toonVolgendeMelding();
    }

    // ---------- kaartlaag ----------
    function tekenKaart(ctx) {
        const g = ctx.getContext();
        if (!g || !run) return;
        const [w, h] = ctx.getDimensions();
        const sc = ctx.getScale() || 1;
        const rot = ctx.getRotation ? ctx.getRotation() : 0;
        const t = tijd;
        // zichtbaar gebied in lat/lon
        const hoeken = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => ctx.pixelToLonLat(x, y));
        const lons = hoeken.map(p => p[0]), lats = hoeken.map(p => p[1]);
        const ll = {lon0: Math.min(...lons), lon1: Math.max(...lons), lat0: Math.min(...lats), lat1: Math.max(...lats)};
        // beweegt de kaart (schuiven, zoomen, draaien)? dan pauzeert het afspelen even (zie Speel)
        const beeld = [ll.lon0, ll.lat0, ll.lon1, ll.lat1, rot, w, h].map(v => Number(v).toFixed(6)).join();
        if (beeld !== vorigKaartBeeld) { if (vorigKaartBeeld) laatsteKaartBeweging = performance.now(); vorigKaartBeeld = beeld; }
        const kmBreed = (ll.lon1 - ll.lon0) * 111.32 * Math.cos((ll.lat0 + ll.lat1) / 2 * Math.PI / 180);
        g.save();
        try {
            // elk onderdeel apart, zodat een fout in het ene het andere niet wegneemt; fouten komen in de status
            const fouten = [];
            if (!bodem && wp.showDepth) fouten.push('no seabed loaded');
            if (wp.showDepth && bodem) {
                try { tekenDiepte(ctx, g, ll, w, sc, t); } catch (e) { fouten.push('depth lines: ' + (e && e.message || e)); }
            }
            if (wp.showCurrent) {
                try { tekenStroming(ctx, g, ll, w, sc, rot, t, kmBreed); } catch (e) { fouten.push('current: ' + (e && e.message || e)); }
            }
            const nieuw = fouten.join('; ');
            if (nieuw !== tekenFout) { tekenFout = nieuw; if (nieuw) log('tekenen: ' + nieuw); setTimeout(tekenBalk, 0); }
        } catch (e) { log('tekenen: ' + e); }
        g.restore();
    }

    function tekenStroming(ctx, g, ll, w, sc, rot, t, kmBreed) {
        const r = run.rooster;
        const [i0, j0] = r.index(ll.lat0, ll.lon0), [i1, j1] = r.index(ll.lat1, ll.lon1);
        const cellenBreed = Math.max(1, j1 - j0);
        const pxPerCel = w / cellenBreed;
        const stap = Math.max(1, Math.ceil((70 * sc) / pxPerCel));
        const metGetal = wp.showCurrentValues && kmBreed <= 20;
        g.strokeStyle = wp.currentColor; g.fillStyle = wp.currentColor;
        g.lineWidth = 1.6 * sc;
        g.font = `${Math.round(9.5 * sc)}px sans-serif`;
        const lengtePerKn = 18 * sc * (wp.arrowSize || 1);
        const startI = Math.max(0, Math.floor(i0 / stap) * stap), startJ = Math.max(0, Math.floor(j0 / stap) * stap);
        for (let i = startI; i <= Math.min(r.nlat - 1, Math.ceil(i1)); i += stap) {
            for (let j = startJ; j <= Math.min(r.nlon - 1, Math.ceil(j1)); j += stap) {
                const s = run.stroming(i, j, t);
                if (!s) continue;
                // modelcellen van 800 m steken soms over de dijk; alleen tekenen waar de bodemkaart water kent
                if (bodem) {
                    const [bi, bj] = bodem.rooster.index(r.lat(i), r.lon(j));
                    const bri = Math.round(bi), brj = Math.round(bj);
                    if (bri < 0 || brj < 0 || bri >= bodem.rooster.nlat || brj >= bodem.rooster.nlon
                        || bodem.waarde(bri, brj) === undefined) continue;
                }
                const kn = Math.hypot(s[0], s[1]) * KN_PER_MS;
                if (kn < 0.05) continue;
                const [x, y] = ctx.lonLatToPixel(r.lon(j), r.lat(i));
                // richting op het scherm: noord = -y; de kaartrotatie zit al in lonLatToPixel
                const p2 = ctx.lonLatToPixel(r.lon(j) + s[0] * 1e-4 / Math.cos(r.lat(i) * Math.PI / 180), r.lat(i) + s[1] * 1e-4);
                const hoek = Math.atan2(p2[1] - y, p2[0] - x);
                // de hele pijl schaalt met de stroomsterkte (lengte, punt en lijndikte): zwakke stroming is klein
                const len = Math.min(70 * sc, kn * lengtePerKn);
                if (len < 2 * sc) continue;
                // slanke pijl: dunne schacht en een smalle punt met ingesneden achterkant
                const kop = Math.max(3 * sc, len * 0.32), breed = kop * 0.38, inkeping = kop * 0.72;
                g.save();
                g.translate(x, y); g.rotate(hoek);
                g.strokeStyle = wp.currentColor; g.fillStyle = wp.currentColor;
                g.lineWidth = Math.max(0.6 * sc, Math.min(1.6 * sc, len * 0.035));
                g.lineCap = 'round';
                g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len / 2 - inkeping, 0); g.stroke();
                g.beginPath(); g.moveTo(len / 2, 0); g.lineTo(len / 2 - kop, -breed); g.lineTo(len / 2 - inkeping, 0);
                g.lineTo(len / 2 - kop, breed); g.closePath(); g.fill();
                g.restore();
                if (metGetal) {
                    const waarde = wp.currentUnit === 'm/s' ? kn / KN_PER_MS : kn;
                    g.save(); g.translate(x, y); g.rotate(-rot);
                    g.fillStyle = wp.currentColor;
                    g.fillText(waarde.toFixed(1), 5 * sc, -5 * sc);
                    g.restore();
                }
            }
        }
    }

    // Dieptelijnen kosten veel rekenwerk (waterstand per bodemcel, contouren, koppelen). Tijdens schuiven en
    // zoomen roept AvNav het tekenen elk beeld aan; dan zou de kaart zelf geen tijd krijgen voor zijn tegels.
    // Daarom: de lijnen in roostercoördinaten bewaren voor een wat groter gebied en alleen opnieuw projecteren.
    // Herberekenen pas als het beeld buiten dat gebied komt, de zoom echt verandert of tijd/instellingen wijzigen,
    // en tijdens een beweging pas als de kaart even stilstaat.
    let diepteCache = null, diepteTimer;
    function berekenDiepte(t, i0, i1, j0, j1, stap, lijnen) {
        const r = bodem.rooster;
        const marge = Math.ceil(Math.max(i1 - i0, j1 - j0) * 0.25) + stap;
        const veld = diepteVeld(run, bodem, t, Math.floor(i0) - marge, Math.ceil(i1) + marge,
            Math.floor(j0) - marge, Math.ceil(j1) + marge, stap, 'gemiddeld');
        const lagen = lijnen.map(l => {
            const stukken = contour(veld.waarden, veld.nrij, veld.nkol, l.niveau);
            // meteen naar lon/lat, zodat tekenen alleen nog lonLatToPixel is
            const lon = (x) => r.lon(veld.j0 + x * veld.stap), lat = (y) => r.lat(veld.i0 + y * veld.stap);
            let polylijnen = [], geo;
            const sterkte = wp.depthSmoothing || 0;
            if (sterkte > 0) {
                // afgerond: eerst de stukjes tot lijnen koppelen, dan afronden (in roostercoördinaten)
                const gekoppeld = koppel(stukken).map(({punten, gesloten}) => afronden(punten, gesloten, sterkte));
                let n = 0; for (const p of gekoppeld) n += Math.max(0, p.length - 1);
                geo = new Float64Array(n * 4); let k = 0;
                for (const p of gekoppeld) for (let m = 1; m < p.length; m++, k += 4) {
                    geo[k] = lon(p[m - 1][0]); geo[k + 1] = lat(p[m - 1][1]); geo[k + 2] = lon(p[m][0]); geo[k + 3] = lat(p[m][1]);
                }
                if (wp.showDepthLabels) polylijnen = gekoppeld.map(p => p.map(([x, y]) => [lon(x), lat(y)]));
            } else {
                // ruw: precies de lijnstukjes uit de bodem, met alle detail
                geo = new Float64Array(stukken.length * 4);
                stukken.forEach(([x1, y1, x2, y2], k) => { geo[4 * k] = lon(x1); geo[4 * k + 1] = lat(y1); geo[4 * k + 2] = lon(x2); geo[4 * k + 3] = lat(y2); });
                if (wp.showDepthLabels) {
                    try { polylijnen = koppel(stukken).map(({punten}) => punten.map(([x, y]) => [lon(x), lat(y)])); }
                    catch (e) { log('labels: ' + e); }
                }
            }
            return {l, geo, polylijnen};
        });
        return {t, stap, sleutel: JSON.stringify(lijnen) + wp.showDepthLabels + '|' + wp.depthSmoothing + (bodem && bodem.versie) + run.runTijd,
            i0: veld.i0, j0: veld.j0, i1: veld.i0 + (veld.nrij - 1) * stap, j1: veld.j0 + (veld.nkol - 1) * stap, lagen};
    }
    function tekenDiepte(ctx, g, ll, w, sc, t) {
        const r = bodem.rooster;
        const [i0, j0] = r.index(ll.lat0, ll.lon0), [i1, j1] = r.index(ll.lat1, ll.lon1);
        // hooguit ongeveer 320 punten over de breedte, en niet fijner dan 3 px per punt
        const stap = Math.max(1, Math.ceil(Math.max((j1 - j0) / 320, (3 * sc) / (w / Math.max(1, j1 - j0)))));
        const lijnen = [];
        if (wp.showDepth) for (const k of [1, 2, 3]) lijnen.push({niveau: wp['depth' + k], kleur: wp['depth' + k + 'Color'], dikte: wp.depthLineWidth});
        // de diepganglijn rekent op dezelfde (gemiddelde) bodem als de dieptelijnen, zodat hij er
        // altijd logisch tussen ligt; met de ondiepste meting per cel lag hij op steile hellingen soms
        // dieper de geul in dan de 5 m-lijn
        if (wp.showDraft) lijnen.push({niveau: wp.draft + wp.keelClearance, kleur: wp.draftColor, dikte: wp.draftLineWidth});
        const sleutel = JSON.stringify(lijnen) + wp.showDepthLabels + '|' + wp.depthSmoothing + (bodem && bodem.versie) + run.runTijd;
        const beweegt = performance.now() - laatsteKaartBeweging < 300;
        const c = diepteCache;
        const binnen = c && Math.max(0, Math.floor(i0)) >= c.i0 && Math.min(r.nlat - 1, Math.ceil(i1)) <= c.i1
            && Math.max(0, Math.floor(j0)) >= c.j0 && Math.min(r.nlon - 1, Math.ceil(j1)) <= c.j1;
        const goed = c && c.sleutel === sleutel && c.t === t && binnen && stap >= c.stap / 2 && stap <= c.stap * 1.5;
        if (!goed) {
            // tijdens een beweging (en met iets bruikbaars in de cache) eerst het oude beeld tonen
            const bruikbaar = c && c.sleutel === sleutel && c.t === t;
            if (beweegt && bruikbaar) {
                clearTimeout(diepteTimer);
                diepteTimer = setTimeout(() => { diepteCache = null; for (const k of kaartContexten) { try { k.triggerRender(); } catch (e) { /* weg */ } } }, 300);
            } else {
                clearTimeout(diepteTimer);
                diepteCache = berekenDiepte(t, i0, i1, j0, j1, stap, lijnen);
            }
        }
        const cache = diepteCache;
        // Eén keer projecteren naar pixels (Path2D) en daarna alleen verschuiven, schalen en draaien:
        // de kaart (Mercator) is tussen twee beelden een gelijkvormigheidstransformatie, af te leiden
        // uit twee vaste punten.
        const [rA, rB] = [[r.lon(cache.j0), r.lat(cache.i0)], [r.lon(cache.j1), r.lat(cache.i1)]];
        if (!cache.paden) {
            cache.ref = [ctx.lonLatToPixel(rA[0], rA[1]), ctx.lonLatToPixel(rB[0], rB[1])];
            cache.paden = cache.lagen.map(({l, geo, polylijnen}) => {
                const pad = new Path2D();
                for (let k = 0; k < geo.length; k += 4) {
                    const a = ctx.lonLatToPixel(geo[k], geo[k + 1]), b = ctx.lonLatToPixel(geo[k + 2], geo[k + 3]);
                    pad.moveTo(a[0], a[1]); pad.lineTo(b[0], b[1]);
                }
                let labels = [];
                if (wp.showDepthLabels) {
                    try { labels = plekkenVoorLabels(polylijnen, sc, l); } catch (e) { log('labels: ' + e); }
                }
                return {l, pad, labels};
            });
        }
        const [a0, b0] = cache.ref;
        const A = ctx.lonLatToPixel(rA[0], rA[1]), B = ctx.lonLatToPixel(rB[0], rB[1]);
        const vx = b0[0] - a0[0], vy = b0[1] - a0[1], Vx = B[0] - A[0], Vy = B[1] - A[1];
        const lv = Math.hypot(vx, vy), schaal = lv > 0 ? Math.hypot(Vx, Vy) / lv : 1;
        const draai = lv > 0 ? Math.atan2(Vy, Vx) - Math.atan2(vy, vx) : 0;
        const cos = Math.cos(draai) * schaal, sin = Math.sin(draai) * schaal;
        const naar = (x, y) => [A[0] + cos * (x - a0[0]) - sin * (y - a0[1]), A[1] + sin * (x - a0[0]) + cos * (y - a0[1])];
        const labels = [];
        for (const {l, pad, labels: lb} of cache.paden) {
            g.save();
            g.setTransform(g.getTransform().multiply(new DOMMatrix([cos, sin, -sin, cos, A[0] - cos * a0[0] + sin * a0[1], A[1] - sin * a0[0] - cos * a0[1]])));
            g.strokeStyle = l.kleur;
            g.lineWidth = (l.dikte || 1.5) * sc / schaal;
            g.stroke(pad);
            g.restore();
            for (const p of lb) { const [x, y] = naar(p.x, p.y); let hoek = p.hoek + draai;
                while (hoek > Math.PI / 2) hoek -= Math.PI; while (hoek < -Math.PI / 2) hoek += Math.PI; // tekst rechtop
                labels.push({x, y, hoek, tekst: p.tekst, kleur: p.kleur}); }
        }
        // dieptegetallen op de lijn
        g.font = `${Math.round(9.5 * sc)}px sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const {x, y, hoek, tekst, kleur} of labels) {
            g.save(); g.translate(x, y); g.rotate(hoek);
            g.fillStyle = kleur; g.fillText(tekst, 0, 0);
            g.restore();
        }
        g.textAlign = 'start'; g.textBaseline = 'alphabetic';

        function plekkenVoorLabels(polylijnen, sc, l) {
            const uit = [];
            const tekst = String(Math.round(l.niveau * 10) / 10);
            const tussen = 280 * sc, eerste = 60 * sc, minLengte = 30 * sc;
            for (const punten of polylijnen) {
                const p = punten.map(([lon, lat]) => ctx.lonLatToPixel(lon, lat));
                let totaal = 0;
                for (let k = 1; k < p.length; k++) totaal += Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]);
                if (totaal < minLengte) continue;
                // korte lijn: één getal in het midden; lange lijn: om de zoveel pixels
                let volgende = totaal < eerste * 2 ? totaal / 2 : eerste, gelopen = 0;
                for (let k = 1; k < p.length && volgende <= totaal; k++) {
                    const dx = p[k][0] - p[k - 1][0], dy = p[k][1] - p[k - 1][1], d = Math.hypot(dx, dy);
                    while (d > 0 && gelopen + d >= volgende) {
                        const f = (volgende - gelopen) / d;
                        let hoek = Math.atan2(dy, dx);
                        if (hoek > Math.PI / 2) hoek -= Math.PI; else if (hoek < -Math.PI / 2) hoek += Math.PI; // tekst rechtop
                        uit.push({x: p[k - 1][0] + dx * f, y: p[k - 1][1] + dy * f, hoek, tekst, kleur: l.kleur});
                        volgende += tussen;
                    }
                    gelopen += d;
                }
            }
            return uit;
        }
    }

    api.registerWidget({
        name: 'rwsLaag',
        type: 'map',
        caption: 'RWS layer',
        storeKeys: {tijd: storeTijd},
        initFunction: function (context) { kaartContexten.add(context); },
        finalizeFunction: function (context) { kaartContexten.delete(context); },
        renderCanvas: function (canvas, props, context) { tekenKaart(context || this); },
    });

    // ---------- tijdbalk, statusregel en paneel (R5, R8, R13) ----------
    const balk = document.createElement('div');
    balk.className = CLS + 'Balk';
    balk.innerHTML = `
      <div class="${CLS}Kop"><button class="${CLS}Tijd" title="Date and time"></button>
        <button class="${CLS}Speel" title="Play">▶</button></div>
      <div class="${CLS}Schaal"><div class="${CLS}Lijn"></div></div>
      <div class="${CLS}Hint" style="display:none"><b>The map layer is not on the map yet.</b> Add it once: Layout edit (pencil) → Map Widgets → Add → rwsLaag, then save the layout.</div>`;
    document.body.appendChild(balk);
    // tikstrook op de plek van een verborgen tijdbalk: één tik haalt de balk terug. Hij krijgt dezelfde
    // plek als de balk (pasBalkAan) en schuift dus mee met de knoppen van AvNav.
    const terug = document.createElement('div');
    terug.className = CLS + 'Terug'; terug.style.display = 'none';
        document.body.appendChild(terug);
    const el = (s) => balk.querySelector('.' + CLS + s);
    const schaal = el('Schaal');
    // de balk staat er altijd bij het opbouwen van het scherm; alleen 'auto hide' laat hem verdwijnen
    let zichtbaar = true;
    // breedte, kant en transparantie uit de widget-instellingen
    // vrije ruimte naast AvNav's knoppen: de knoppenbalk, een tweede (overloop)kolom en de waypointknoppen
    // (Tools → show waypoint buttons) liggen aan de rand; de balk schuift ernaast in plaats van eroverheen
    function vrijeRanden() {
        const W = window.innerWidth, boven = wp.barTop, onder = window.innerHeight - wp.barBottom;
        let rechts = W, links = 0, gevonden = false;
        for (const e of document.querySelectorAll('.buttonContainer, .overlayContainer')) {
            const r = e.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) continue;
            gevonden = gevonden || e.classList.contains('buttonContainer');
            if (r.bottom < boven || r.top > onder) continue;
            if (r.left > W / 2) rechts = Math.min(rechts, r.left);
            else if (r.right < W / 2) links = Math.max(links, r.right);
        }
        // geen knoppen zichtbaar (AvNav 'auto hide buttons'): naar de rand, of op de plek naast de knoppen blijven
        const geenKnoppen = !gevonden && rechts === W;
        return { rechts: geenKnoppen ? (wp.barToEdge ? 8 : 64) : W - rechts + 4, links: links + 8 };
    }
    let laatstePlek = '', balkVak = null;
    function pasBalkAan() {
        const v = vrijeRanden();
        const W = window.innerWidth, H = window.innerHeight;
        const x0 = wp.barSide === 'left' ? v.links : W - v.rechts - wp.barWidth;
        balkVak = {x0, x1: x0 + wp.barWidth, y0: wp.barTop, y1: H - wp.barBottom};
        const plek = [wp.stripTransparency, wp.barToEdge, wp.barWidth, wp.barTransparency, wp.barLineWidth, wp.barTop, wp.barBottom, wp.barSide, v.rechts, v.links].join('|');
        if (plek === laatstePlek) return;
        laatstePlek = plek;
        balk.style.width = wp.barWidth + 'px';
        balk.style.setProperty('--rwsl-alpha', String(1 - (wp.barTransparency ?? 15) / 100));
        balk.style.setProperty('--rwsl-lijn', (wp.barLineWidth || 1.5) + 'px');
        balk.style.top = wp.barTop + 'px'; balk.style.bottom = wp.barBottom + 'px';
        if (wp.barSide === 'left') { balk.style.left = v.links + 'px'; balk.style.right = 'auto'; }
        else { balk.style.right = v.rechts + 'px'; balk.style.left = 'auto'; }
        for (const k of ['width', 'top', 'bottom', 'left', 'right']) terug.style[k] = balk.style[k];
        terug.style.opacity = String(1 - (wp.stripTransparency ?? 100) / 100);
        // het paneel aan de andere kant van de balk dan de knoppen
        if (wp.barSide === 'left') { paneel.style.left = (v.links + wp.barWidth + 8) + 'px'; paneel.style.right = 'auto'; }
        else { paneel.style.right = (v.rechts + wp.barWidth + 8) + 'px'; paneel.style.left = 'auto'; }
    }
    // AvNav-dialogen en keuzelijsten (overlay_cover_active) liggen onder onze balk, die bovenop de app staat:
    // de balk verbergen zolang zo'n dialoog over de plek van de balk valt (een klein menu ergens anders mag blijven)
    const avnavDialoogOpen = () => {
        for (const cover of document.querySelectorAll('.overlay_cover_active')) {
            if (!balkVak) return true;
            for (const d of cover.children) {
                const r = d.getBoundingClientRect();
                if (r.width < 4 || r.height < 4) continue;
                if (r.left < balkVak.x1 && r.right > balkVak.x0 && r.top < balkVak.y1 && r.bottom > balkVak.y0) return true;
            }
        }
        return false;
    };
    // autohide: na zoveel seconden zonder aanraking van de balk verbergen; lang aanraken van de kaart toont hem weer
    let laatsteAanraking = Date.now();
    balk.addEventListener('pointerdown', () => { laatsteAanraking = Date.now(); }, true);
    elke(() => {
        if (!wp.autoHide || !zichtbaar || afspelen) return;
        if (Date.now() - laatsteAanraking > (wp.barAutoHide || 30) * 1000) { zichtbaar = false; tekenBalk(); }
    }, 1000);
    // Strook van de verborgen balk: lang drukken (0,5 s, één vinger, niet slepen) haalt de balk terug.
    // Een korte tik gaat gewoon door naar de kaart (objectinfo); lang drukken elders op de kaart doet niets.
    // De strook zelf vangt geen aanrakingen (pointer-events: none); gekeken wordt naar de plek. Zo werkt het
    // ook als iets van AvNav erboven ligt (de strook voor verborgen knoppen aan de rand).
    let langTimer, langStart, langGedaan = false;
    const inStrook = (ev) => {
        if (zichtbaar || !wp.autoHide || terug.style.display !== '') return false;
        const r = terug.getBoundingClientRect();
        return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    };
    const stopLang = () => { clearTimeout(langTimer); langTimer = undefined; };
    // Let op: het loslaten (pointerup) nooit tegenhouden. OpenLayers volgt de vingers via pointerup op het
    // document; mist het die, dan blijft er een 'spookvinger' hangen en loopt zoomen en schuiven vast.
    let vingers = 0;
    const opNeer = (ev) => {
        // isPrimary = eerste vinger van een nieuwe aanraking: teller en oude lange aanraking opnieuw beginnen
        if (ev.isPrimary) { vingers = 0; langGedaan = false; }
        vingers++;
        // een tweede vinger (knijpzoomen) is nooit een lange aanraking
        if (!ev.isPrimary || vingers > 1) { stopLang(); return; }
        if (!inStrook(ev)) return;
        langGedaan = false; langStart = [ev.clientX, ev.clientY];
        const doel = ev.target, id = ev.pointerId;
        stopLang();
        langTimer = setTimeout(() => {
            langTimer = undefined; langGedaan = true;
            zichtbaar = true; laatsteAanraking = Date.now();
            tekenBalk();
            if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { /* geen trilling */ } }
            // de kaart laten weten dat deze aanraking afgebroken is: OpenLayers ruimt de vinger netjes op
            // en maakt er geen klik (objectinfo) van; het echte loslaten later negeert het dan
            try {
                doel.dispatchEvent(new PointerEvent('pointercancel', {pointerId: id, isPrimary: true, bubbles: true, button: -1, pointerType: 'touch'}));
            } catch (e) { /* oude browser: dan alleen de klik tegenhouden */ }
        }, 500);
    };
    const opBeweeg = (ev) => { if (langTimer && langStart && Math.hypot(ev.clientX - langStart[0], ev.clientY - langStart[1]) > 10) stopLang(); };
    // na een lange aanraking alleen de DOM-klik niet doorgeven
    const slik = (ev) => { if (langGedaan) { ev.stopPropagation(); ev.preventDefault(); langGedaan = false; } };
    const opLos = (ev) => { vingers = Math.max(0, vingers - 1); stopLang(); };
    window.addEventListener('pointerdown', opNeer, true);
    window.addEventListener('pointermove', opBeweeg, true);
    window.addEventListener('pointerup', opLos, true);
    const opAfbreek = (ev) => { if (ev.isTrusted) opLos(ev); else stopLang(); };
    window.addEventListener('pointercancel', opAfbreek, true);
    window.addEventListener('click', slik, true);
    window.addEventListener('contextmenu', (ev) => { if (langTimer || langGedaan) ev.preventDefault(); }, true);

    // regel onder Data in de instellingen: wat er aan boord staat en of er een nieuwere van die soort komt
    const datumTijd = (t) => { const d = new Date(t); return `${DAGEN[d.getDay()]} ${d.getDate()} ${MAANDEN[d.getMonth()]} ${d.getFullYear()} ${fmtTijd(t, false)}`; };
    // gepland: RWS publiceert een run pas ~4,5 h na de runtijd (volgende_update_verwacht van het loket). Daarna
    // pakt de server hem op zolang Keep current loopt (elke 10 min kijken, niet 's nachts), anders bij het
    // automatisch ophalen; verwerken duurt ~13 min.
    const VERWERK_MIN = 13, NACHT_VAN = 23, NACHT_TOT = 6;
    const naNacht = (t, van = NACHT_TOT, tot = NACHT_VAN) => {
        const d = new Date(t);
        if (d.getHours() >= tot) { d.setDate(d.getDate() + 1); d.setHours(van, 0, 0, 0); }
        else if (d.getHours() < van) d.setHours(van, 0, 0, 0);
        return d.getTime();
    };
    // De volgende run doorloopt deze fasen; de regel onder Data zegt in welke hij zit:
    //  1. RWS rekent hem door; vrijgave door RWS verwacht ~4,5 h na de modeltijd (volgende_update_verwacht)
    //  2. die tijd is voorbij maar de server heeft hem nog niet gezien (kijkt elke 10 min)
    //  3. vrijgegeven en gezien: de server downloadt en verwerkt (gestart / klaar_verwacht)
    //  4. klaar op de server: Fetch now (of het automatisch ophalen) haalt hem binnen
    function huidigeData() {
        const nu = Date.now();
        const bezig = bezigTot && bezigTot > nu;
        const vandaag = (t) => new Date(t).toDateString() === new Date().toDateString();
        const klok = (t) => fmtTijd(t, false) + (vandaag(t) ? '' : ' ' + DAGEN[new Date(t).getDay()]);
        const kort = (t) => `${DAGEN[new Date(t).getDay()]} ${fmtTijd(t, false)}`;
        if (!run) return 'On this device: no data yet.' + (bezig ? ` The server is downloading and processing, ETA ${klok(bezigTot)}.` : '');
        const s = `On this device: ${run.variant.id}, run ${datumTijd(run.runTijd)} (local time). `;
        if (wachtOpVariant && wachtOpVariant !== run.variant.id) return s + `Detail ${wachtOpVariant} is being made on the server` + (bezig ? `, ETA ${klok(bezigTot)}.` : '.');
        // 4. klaar op de server
        if (serverRun && serverRun > run.runTijd) return s + `Run from ${kort(serverRun)} is ready on this server, fetch now if desired.`;
        // 3. vrijgegeven, wordt verwerkt
        if (bezig) {
            const welke = gestartRun && gestartRun > run.runTijd ? `Run from ${kort(gestartRun)}` : 'A newer run';
            const gezien = gestartOp ? ` at ${klok(gestartOp)}` : '';
            return s + `${welke} has been released by RWS${gezien}. This server is downloading and processing it, ETA ${klok(bezigTot)}.`;
        }
        if (!volgendeServer) return s + 'No information about newer runs yet (open this screen again in a minute).';
        const volgende = (serverRun || run.runTijd) + 3 * 36e5;
        const keep = vraagTot && vraagTot > Math.max(volgendeServer, nu);
        const verwerk = VERWERK_MIN * 6e4;
        // wanneer de server na de vrijgave begint: bij Keep current de eerstvolgende controle (elke 10 min, niet 's nachts),
        // anders bij het automatisch ophalen; zonder beide niet vanzelf
        const startNa = (t) => keep ? naNacht(Math.ceil(t / 6e5) * 6e5)
            : inst.autoOphalen ? naNacht(Math.max(t, laatsteAutoOphalen + inst.autoPerUur * 36e5), inst.autoVan, inst.autoTot) : undefined;
        const hoe = keep ? '' : inst.autoOphalen ? ' at the next automatic fetch' : '';
        if (volgendeServer > nu) {
            // 1. RWS rekent
            const start = startNa(volgendeServer);
            return s + `Current run from ${kort(volgende)} is in progress at RWS, expected release around ${klok(volgendeServer)}. ` +
                (start ? `Download and processing by this server${hoe} takes about ${VERWERK_MIN} min: ETA ${klok(start + verwerk)}.`
                       : 'It is not processed automatically (Keep current and automatic fetch are off): use Fetch now after the release.');
        }
        // 2. vrijgave verwacht, nog niet gezien
        const start = startNa(nu);
        return s + `Run from ${kort(volgende)} is still in progress at RWS; release was expected at ${klok(volgendeServer)}, no output yet. ` +
            (start ? (keep ? 'Status update every 10 min; ' : `It is fetched${hoe}; `) + `ETA not before ${klok(start + verwerk)}.` : 'Use Fetch now once it is released.');
    }
    const bereik = () => run ? [run.begin, run.eind] : [Date.now(), Date.now() + 48 * 36e5];
    function tekenBalk() {
        const opNav = !!document.getElementById('navpage') || !!document.querySelector('.' + CLS + 'Test');
        const vrij = opNav && !avnavDialoogOpen();
        balk.style.display = zichtbaar && vrij ? '' : 'none';
        terug.style.display = !zichtbaar && wp.autoHide && vrij ? '' : 'none';
        const [a, b] = bereik();
        const dt = new Date(tijd);
        el('Tijd').innerHTML = `<b>${realtime ? '● ' : ''}${fmtTijd(tijd, false)}</b><small>${DAGEN[dt.getDay()]} ${dt.getDate()} ${MAANDEN[dt.getMonth()]}</small>`;
        el('Tijd').classList.toggle(CLS + 'Realtime', realtime);
        el('Speel').textContent = afspelen ? '❚❚' : '▶';
        // dagstrepen bij middernacht, tijd loopt naar boven
        let html = '';
        const h = schaal.clientHeight || 300;
        const dag0 = new Date(a); dag0.setHours(24, 0, 0, 0);
        for (let d = dag0.getTime(); d < b; d += 864e5) {
            const y = h - (d - a) / (b - a) * h;
            const dd = new Date(d);
            html += `<div class="${CLS}Dag" style="top:${y}px"><span>${DAGEN[dd.getDay()]} ${dd.getDate()}</span></div>`;
        }
        for (let u = Math.ceil(a / 36e5) * 36e5; u < b; u += 36e5) {
            const uur = new Date(u).getHours();
            if (uur === 0) continue;
            const y = h - (u - a) / (b - a) * h;
            html += uur % 6 ? `<div class="${CLS}Uur" style="top:${y}px"></div>`
                : `<div class="${CLS}Uur ${CLS}Uur6" style="top:${y}px"><span>${String(uur).padStart(2, '0')}</span></div>`;
        }
        const y = h - (Math.min(Math.max(tijd, a), b) - a) / (b - a) * h;
        html += `<div class="${CLS}Lijn" style="top:${y}px"></div>`;
        schaal.innerHTML = html;
        let s = run ? `Run ${DAGEN[new Date(run.runTijd).getDay()]} ${fmtTijd(run.runTijd, false)} (${Math.round((Date.now() - run.runTijd) / 36e5)} h old)` : 'No data on this device yet.';
        if (run && serverRun && serverRun > run.runTijd) s += ' · newer run available';
        if (run && (tijd < a || tijd > b)) s += ' · selected time outside the forecast';
        const st = statusTekst();
        if (st) s += (s ? ' · ' : '') + st;
        if (tekenFout) s += (s ? ' · ' : '') + 'Drawing error: ' + tekenFout;
        // status alleen in het paneel; op de kaart alleen een stipje bij ⚙ (groen actueel, oranje er komt of is iets nieuws, rood fout of geen data)
        const ps = paneel.querySelector('.' + CLS + 'PStatus');
        if (ps) ps.textContent = s;
        const hd = paneel.querySelector('.' + CLS + 'Huidig');
        if (hd) hd.textContent = huidigeData();
        const fout = !run || !!tekenFout || /failed|not readable|key/i.test(st);
        const nieuw = (serverRun && run && serverRun > run.runTijd) || /expected|being made|being processed|Fetching|Downloading/.test(st);
        stipKlasse = CLS + 'Stip ' + CLS + (fout ? 'Rood' : nieuw ? 'Oranje' : 'Groen');
        zetStip();
        // zonder kaartwidget tekent de plugin niets op de kaart: dan een duidelijke aanwijzing
        // pas melden als de kaartlaag een tijd ontbreekt: na een update van de plugin maakt AvNav de
        // kaartwidget pas opnieuw aan bij het volgende opbouwen van de kaart
        const geenLaagNu = run && kaartContexten.size === 0 && !!document.getElementById('navpage');
        if (!geenLaagNu) geenLaagSinds = 0; else if (!geenLaagSinds) geenLaagSinds = Date.now();
        if (geenLaagSinds && Date.now() - geenLaagSinds > 3000 && !geenLaagGeduwd) {
            // AvNav even laten herschikken; dat maakt de kaartwidget meestal opnieuw aan
            geenLaagGeduwd = true;
            window.dispatchEvent(new Event('resize'));
        }
        el('Hint').style.display = geenLaagSinds && Date.now() - geenLaagSinds > 15000 ? '' : 'none';
    }
    function zetTijdVanY(clientY) {
        const rect = schaal.getBoundingClientRect();
        const [a, b] = bereik();
        const f = 1 - (clientY - rect.top) / rect.height;
        tijd = Math.round((a + Math.min(1, Math.max(0, f)) * (b - a)) / 6e4) * 6e4; // vloeiend, op de minuut
        realtime = false;
        herteken();
    }
    schaal.addEventListener('pointerdown', (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        stopAfspelen();
        schaal.setPointerCapture(ev.pointerId);
        zetTijdVanY(ev.clientY);
        const mv = (e) => zetTijdVanY(e.clientY);
        const op = () => { schaal.removeEventListener('pointermove', mv); schaal.removeEventListener('pointerup', op); };
        schaal.addEventListener('pointermove', mv);
        schaal.addEventListener('pointerup', op);
    });
    // afspelen: vloeiend, per beeldje een klein stukje tijd; hooguit ongeveer 15 beeldjes per seconde
    function stopAfspelen() { if (afspelen) { cancelAnimationFrame(afspelen); afspelen = undefined; } }
    el('Speel').addEventListener('click', () => {
        if (afspelen) { stopAfspelen(); tekenBalk(); return; }
        realtime = false;
        let vorig = performance.now(), laatsteBeeld = 0;
        const stap = (nu) => {
            const dt = nu - vorig; vorig = nu;
            // zolang de kaart beweegt staat de tijd even stil: dan hoeven de lijnen niet elk beeld opnieuw
            // berekend te worden en krijgen de kaarttegels voorrang
            if (performance.now() - laatsteKaartBeweging < 400) { afspelen = requestAnimationFrame(stap); return; }
            const [a, b] = bereik();
            tijd += dt * (SPEELSNELHEID[wp.playSpeed] || 0.5) * 3600; // ms echte tijd -> ms modeltijd
            if (tijd > b) tijd = a;
            if (nu - laatsteBeeld >= 66) { laatsteBeeld = nu; herteken(); }
            afspelen = requestAnimationFrame(stap);
        };
        afspelen = requestAnimationFrame(stap);
        tekenBalk();
    });
    el('Tijd').addEventListener('click', () => {
        stopAfspelen();
        realtime = !realtime;
        if (realtime) tijd = Date.now();
        herteken();
    });
    // ⚙ staat als knop in de knoppenbalk van AvNav; het stipje hangen we zelf aan die knop
    let stipKlasse = '';
    function zetStip() {
        for (const knop of document.querySelectorAll('.button[class*="rwsInstel"]')) {
            let stip = knop.querySelector('.' + CLS + 'Stip');
            if (!stip) {
                stip = document.createElement('i');
                if (getComputedStyle(knop).position === 'static') knop.style.position = 'relative';
                knop.appendChild(stip);
            }
            if (stip.className !== stipKlasse) stip.className = stipKlasse;
        }
    }
    elke(zetStip, 1000);
    elke(() => { if (realtime) { tijd = Date.now(); herteken(); } else tekenBalk(); }, 60e3);
    window.addEventListener('resize', () => tekenBalk());
    // alleen tonen op de kaartpagina; AvNav wisselt pagina's binnen de app, dus even kijken
    // ook de knoppen en dialogen van AvNav volgen (waypointknoppen, overloopkolom, menu's). AvNav geeft
    // plugins daar geen gebeurtenis voor; de browser wel: een MutationObserver ziet knoppen en dialogen
    // verschijnen of verdwijnen, resize/orientationchange ziet draaien. Een trage controle elke 2 s vangt
    // de rest op (bijvoorbeeld iets dat alleen via CSS verschuift).
    function volgAvNav() {
        const opNav = !!document.getElementById('navpage') || !!document.querySelector('.' + CLS + 'Test');
        const vrij = opNav && !avnavDialoogOpen();
        const moet = zichtbaar && vrij ? '' : 'none';
        const moetTerug = !zichtbaar && wp.autoHide && vrij ? '' : 'none';
        if (balk.style.display !== moet || terug.style.display !== moetTerug) tekenBalk();
        if (vrij) pasBalkAan();
    }
    let volgGepland = false;
    const planVolg = () => { if (volgGepland) return; volgGepland = true; requestAnimationFrame(() => { volgGepland = false; volgAvNav(); }); };
    const eigen = (n) => n && n.closest && n.closest('.' + CLS + 'Balk, .' + CLS + 'Paneel, .' + CLS + 'Melding, .' + CLS + 'Terug');
    const waker = new MutationObserver((lijst) => {
        for (const m of lijst) {
            const doel = m.target.nodeType === 1 ? m.target : m.target.parentElement;
            if (!eigen(doel)) { planVolg(); return; }
        }
    });
    waker.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style']});
    window.addEventListener('resize', planVolg);
    window.addEventListener('orientationchange', planVolg);
    elke(volgAvNav, 2000);

    // ---------- verversvenster en instellingen ----------
    const paneel = document.createElement('div');
    paneel.className = CLS + 'Paneel';
    paneel.style.display = 'none';
    document.body.appendChild(paneel);
    // paneel dicht; stond de RWS-knop in AvNav's tweede (overloop)kolom, dan die kolom ook dichtklappen
    function sluitPaneel() {
        paneel.style.display = 'none';
        const meer = document.querySelector('.button.Overflow.active');
        if (meer) meer.click();
    }
    function toonPaneel() {
        const bekend = [
            {id: '800m-60min', bytes: 2.1e6, bytes_uitgepakt: 8e6}, {id: '800m-30min', bytes: 4e6, bytes_uitgepakt: 16e6},
            {id: '800m-10min', bytes: 12e6, bytes_uitgepakt: 48e6}, {id: '400m-60min', bytes: 6.5e6, bytes_uitgepakt: 32e6},
            {id: '400m-30min', bytes: 12.9e6, bytes_uitgepakt: 64e6}, {id: '400m-10min', bytes: 38.5e6, bytes_uitgepakt: 190e6}];
        // alle varianten die de server kan maken; grootte uit het pakket als die variant er al in zit
        const inPakket = new Map(((run && run.index.varianten) || []).map(v => [v.id, v]));
        const ids = (run && run.index.mogelijk ? run.index.mogelijk.map(m => m.id) : bekend.map(v => v.id));
        const varianten = ids.map(id => inPakket.get(id) || bekend.find(v => v.id === id) || {id, bytes: 0, bytes_uitgepakt: 0});
        const opt = (lijst, waarde) => lijst.map(([v, t]) => `<option value="${v}" ${String(v) === String(waarde) ? 'selected' : ''}>${t}</option>`).join('');
        const veld = (k, d) => {
            const v = wp[k], naam = esc((d.displayName || k).replace(/^./, c => c.toUpperCase()));
            // uitleg zichtbaar onder het veld (een tooltip werkt niet met aanraken)
            const uitleg = '', info = d.description ? `<span class="${CLS}Uitleg">${esc(d.description)}</span>` : '';
            if (d.type === 'BOOLEAN') return `<label${uitleg}><input type="checkbox" data-wp="${k}" ${v ? 'checked' : ''}> ${naam}${info}</label>`;
            if (d.type === 'COLOR') return `<label${uitleg}>${naam} <input type="color" data-wp="${k}" value="${esc(v)}">${info}</label>`;
            if (d.type === 'SELECT') return `<label${uitleg}>${naam} <select data-wp="${k}">${opt(d.list.map(x => [x, x]), v)}</select>${info}</label>`;
            const [min, max] = d.list || [];
            return `<label${uitleg}>${naam} <input type="number" data-wp="${k}" value="${v}" ${min !== undefined ? `min="${min}"` : ''} ${max !== undefined ? `max="${max}"` : ''} step="${d.type === 'FLOAT' ? 0.1 : 1}">${info}</label>`;
        };
        const groep = (titel, sleutels) => `<h4>${titel}</h4>` + sleutels.map(k => veld(k, WIDGET_PARAMS[k])).join('');
        const scherm = paneel.dataset.scherm || 'basis';
        if (scherm === 'basis') {
            // eerste laag: bediening
            paneel.innerHTML = `
          <div class="${CLS}PKop"><h3>RWS layer <span class="${CLS}Klein">0.3.20</span></h3><button name="instellingen" title="Settings">⚙</button></div>
          <p class="${CLS}PStatus"></p>
          <div class="${CLS}Knoppen"><button name="ophalen">Fetch now</button><button name="sluit">Close</button></div>
          <label><input type="checkbox" data-wp="showCurrent" ${wp.showCurrent ? 'checked' : ''}> Current arrows</label>
          <label><input type="checkbox" data-wp="showDepth" ${wp.showDepth ? 'checked' : ''}> Depth lines</label>
          <label><input type="checkbox" data-wp="showDraft" ${wp.showDraft ? 'checked' : ''}> Draft line</label>
          <label class="${CLS}Diepgang">Draft <input type="number" data-wp="draft" value="${wp.draft}" min="0" max="10" step="0.1"> m
            <span class="${CLS}Klein">+ ${wp.keelClearance} m keel clearance</span></label>
          <label><input type="checkbox" data-wp="autoHide" ${wp.autoHide ? 'checked' : ''}> Auto hide time bar</label>`;
        } else {
            // tweede laag: instellingen, eerst data, dan weergave en gedrag
            paneel.innerHTML = `
          <div class="${CLS}PKop"><h3>Settings</h3><button name="terug" title="Back">‹ Back</button></div>
          <p class="${CLS}Klein">Rijkswaterstaat / Deltares DCSM-FM via NOOS-Matroos. Not an official product; not for navigation.</p>
          <h4>Data</h4>
          <p class="${CLS}Huidig"></p>
          <label><input type="checkbox" name="actueel" ${inst.actueelTotDagen > 0 ? 'checked' : ''}> Keep current<span class="${CLS}Uitleg">the server processes every new run for the next day (renewed with each fetch), so a fresh one is ready when you fetch</span></label>
          <label><input type="checkbox" name="autoOphalen" ${inst.autoOphalen ? 'checked' : ''}> Fetch automatically (at most one run every
            <select name="autoPerUur">${opt([[3, '3'], [6, '6'], [12, '12']], inst.autoPerUur)}</select> hours)</label>
          <label>Fetch between <select name="autoVan">${opt(UREN.filter(([u]) => u >= AUTO_MIN && u < inst.autoTot), inst.autoVan)}</select> and <select name="autoTot">${opt(UREN.filter(([u]) => u > inst.autoVan && u <= AUTO_MAX), inst.autoTot)}</select><span class="${CLS}Uitleg">local time, between ${AUTO_MIN}:00 and ${AUTO_MAX}:00 (the server does not process new runs at night). Only when the screen was used in the last 24 hours</span></label>
          <label><input type="checkbox" name="alleenWifi" ${inst.alleenWifi ? 'checked' : ''}> Wi-Fi only<span class="${CLS}Uitleg">automatic fetching only on Wi-Fi</span></label>
          <label>Detail <select name="variant">${opt(varianten.map(v => [v.id, `${v.id.replace('-', ', ')}: ${(v.bytes / 1e6).toFixed(1)} MB per run, ${Math.round(v.bytes_uitgepakt / 1e6)} MB memory`]), inst.variant)}</select><span class="${CLS}Uitleg">grid for current and water level, and time step; finer means more download and memory.</span></label>
          <div class="${CLS}Waarschuwing" style="display:none">Needs a lot of memory; on an older tablet or a Raspberry Pi AvNav may become slow or fail to load the layer.</div>
          <label>Seabed <select name="bodem"><option value="actueel" ${inst.bodem !== 'vorige' || !heeftVorige ? 'selected' : ''}>current</option>${heeftVorige
              ? `<option value="vorige" ${inst.bodem === 'vorige' ? 'selected' : ''}>previous version</option>`
              : '<option value="vorige" disabled>no previous version</option>'}</select>
            <span class="${CLS}Klein">${bodem ? 'now: version ' + bodem.versie : ''}</span></label>
          <label>Server <input name="loket" value="${esc(inst.loket)}"><span class="${CLS}Uitleg">address of the RWS data service</span></label>
          <label>Fallback server <input name="fallback" value="${esc(inst.fallback)}" placeholder="(empty)"><span class="${CLS}Uitleg">used only when the server cannot be reached</span></label>
          <label>Access key</label>
          <div class="${CLS}Sleutel"><input name="sleutel" type="password" value="${esc(inst.sleutel || '')}" placeholder="(only if the server asks for one)" autocomplete="off"><button name="toonSleutel" type="button" title="Show or hide">👁</button></div>
          <p class="${CLS}Klein">Storage: in the browser${opslag.blijvend === true ? ', persistent' : opslag.blijvend === false ? ', not persistent (the browser may delete the data)' : ''}.</p>
          ${groep('General', ['depthSmoothing'])}
          ${groep('Current', ['showCurrent', 'currentColor', 'arrowSize', 'showCurrentValues', 'currentUnit'])}
          ${groep('Depth lines', ['showDepth', 'depth1', 'depth1Color', 'depth2', 'depth2Color', 'depth3', 'depth3Color', 'depthLineWidth', 'showDepthLabels'])}
          ${groep('Draft line', ['showDraft', 'keelClearance', 'draftColor', 'draftLineWidth'])}
          ${groep('Time bar', ['barSide', 'barToEdge', 'barWidth', 'barTop', 'barBottom', 'barTransparency', 'barLineWidth', 'barAutoHide', 'stripTransparency', 'playSpeed'])}
          <div class="${CLS}Knoppen"><button name="standaard">Reset display settings</button><button name="terug2">Back</button></div>`;
        }
        // foutmelding bij een veld: rood onderstreept en een regel uitleg, 5 seconden
        function meldVeld(e, tekst) {
            const l = e.closest('label') || e.parentElement;
            let m = l.querySelector('.' + CLS + 'FoutTekst');
            if (!m) { m = document.createElement('span'); m.className = CLS + 'FoutTekst'; l.appendChild(m); }
            m.textContent = tekst; e.classList.add(CLS + 'Fout');
            clearTimeout(m._t); m._t = setTimeout(() => { m.remove(); e.classList.remove(CLS + 'Fout'); }, 5000);
        }
        const waarsch = paneel.querySelector('.' + CLS + 'Waarschuwing');
        const checkGeheugen = () => {
            if (!waarsch) return;
            const v = varianten.find(x => x.id === inst.variant);
            waarsch.style.display = v && v.bytes_uitgepakt > 100e6 ? '' : 'none';
        };
        checkGeheugen();
        paneel.querySelectorAll('input,select').forEach(e => e.addEventListener('change', () => {
            const k = e.dataset.wp;
            if (k) {
                const d = WIDGET_PARAMS[k];
                if (e.type === 'checkbox') wp[k] = e.checked;
                else if (d.type === 'FLOAT' || d.type === 'NUMBER') {
                    // controle: een getal binnen de grenzen; anders aanpassen en dat bij het veld melden
                    const ruw = String(e.value).trim().replace(',', '.');
                    let v = Number(ruw), melding = '';
                    if (ruw === '' || !isFinite(v)) { v = wp[k]; melding = `not a number; kept ${v}`; }
                    else if (d.list && (v < d.list[0] || v > d.list[1])) {
                        v = Math.min(d.list[1], Math.max(d.list[0], v));
                        melding = `allowed ${d.list[0]} to ${d.list[1]}; set to ${v}`;
                    }
                    if (d.type === 'NUMBER' && Math.round(v) !== v) { v = Math.round(v); melding = melding || `whole numbers only; set to ${v}`; }
                    wp[k] = v; e.value = v;
                    if (melding) meldVeld(e, melding);
                } else wp[k] = e.value;
                if (k === 'autoHide') { zichtbaar = true; laatsteAanraking = Date.now(); setTimeout(sluitPaneel, 250); }
                bewaarWp(); pasBalkAan(); herteken();
                return;
            }
            const n = e.name;
            if (n === 'actueel') inst.actueelTotDagen = e.checked ? 1 : 0;
            else if (n === 'loket' || n === 'fallback') {
                // controle: een webadres (http of https); het reserve-adres mag leeg
                const v = e.value.trim().replace(/\/+$/, '');
                let goed = n === 'fallback' && v === '';
                try { const u = new URL(v); goed = goed || /^https?:$/.test(u.protocol); } catch (x) { /* geen adres */ }
                if (!goed) { meldVeld(e, `not a web address (https://...); kept ${inst[n] || '(empty)'}`); e.value = inst[n] || ''; return; }
                inst[n] = v; e.value = v;
            }
            else if (n === 'bodem' && e.value === 'vorige' && !heeftVorige) { meldVeld(e, 'no previous version; kept current'); e.value = 'actueel'; return; }
            else if (n === 'sleutel') inst[n] = e.value.trim();
            else if (e.type === 'checkbox') inst[n] = e.checked;
            else if (e.type === 'number' || ['actueelTotDagen', 'autoPerUur', 'autoVan', 'autoTot'].includes(n)) inst[n] = Number(e.value);
            else inst[n] = e.value;
            bewaarInst();
            checkGeheugen();
            if (n === 'bodem') laadUitOpslag().then(herteken);
            else herteken();
            if (n === 'autoVan' || n === 'autoTot') { const top = paneel.scrollTop; toonPaneel(); paneel.scrollTop = top; }
        }));
        // vinkjes alleen via het vakje zelf, niet via de tekst ernaast: voorkomt dat scrollen op de tablet ze omzet
        paneel.querySelectorAll('label').forEach(l => {
            if (!l.querySelector('input[type=checkbox]')) return;
            l.addEventListener('click', (ev) => { if (ev.target.tagName !== 'INPUT') ev.preventDefault(); });
        });
        const knop = (n, f) => { const b = paneel.querySelector(`[name=${n}]`); if (b) b.addEventListener('click', f); };
        knop('ophalen', () => ophalen());
        knop('toonSleutel', () => { const v = paneel.querySelector('[name=sleutel]'); v.type = v.type === 'password' ? 'text' : 'password'; });
        knop('sluit', sluitPaneel);
        knop('instellingen', () => { paneel.dataset.scherm = 'instellingen'; toonPaneel(); paneel.scrollTop = 0; });
        const terug = () => { paneel.dataset.scherm = 'basis'; toonPaneel(); };
        knop('terug', terug); knop('terug2', terug);
        knop('standaard', () => { wp = Object.assign({}, WP_STANDAARD); bewaarWp(); pasBalkAan(); herteken(); toonPaneel(); });
        paneel.style.display = '';
        tekenBalk();
    }

    api.registerUserButton({
        name: 'rwsInstel',
        shortText: 'RWS ⚙',
        longText: 'RWS layer: status, fetch and settings',
        onClick: () => {
            if (paneel.style.display !== 'none') { sluitPaneel(); return; }
            paneel.dataset.scherm = 'basis'; toonPaneel();
            verversStatus().catch(e => log('status: ' + e));
        },
    }, 'navpage');

    pasBalkAan();
    await laadUitOpslag();
    herteken();
    log('0.3.20 geladen');
    // AvNav roept dit aan bij het bijwerken of verwijderen van de plugin
    return () => {
        timers.forEach(clearInterval);
        clearTimeout(naKijkTimer);
        stopAfspelen();
        balk.remove();
        paneel.remove();
        melding.remove();
        window.removeEventListener('pointerdown', opNeer, true);
        window.removeEventListener('pointermove', opBeweeg, true);
        window.removeEventListener('pointerup', opLos, true);
        window.removeEventListener('pointercancel', opAfbreek, true);
        waker.disconnect();
        terug.remove();
        window.removeEventListener('resize', planVolg);
        window.removeEventListener('orientationchange', planVolg);
        window.removeEventListener('click', slik, true);
        window.removeEventListener('pointerdown', activiteit, true);
        window.removeEventListener('keydown', activiteit, true);
    };
};
