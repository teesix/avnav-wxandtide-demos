// Demo van de RWS-laag (PoC): nagebootste plugin-API van AvNav, uitgebreid vanuit plugin/test/testpagina.html.
// Waar iets uit AvNav (tag release-20261102, MIT, (c) Andreas Vogel) komt, staat de bron erbij.

// AvNav components/MapWidget.jsx r. 18-80: de context die een kaartwidget krijgt (zonder de React-omhulling)
function maakKaartContext(kaart) {
    const ref = {drawing: undefined};
    const uc = {
        lonLatToPixel: (lon, lat) => {
            if (!ref.drawing) return [0, 0];
            const mapcoord = ref.drawing.pointToMap([lon, lat]);
            return ref.drawing.pixelToDevice(ref.drawing.pointToCssPixel(mapcoord));
        },
        pixelToLonLat: (x, y) => {
            if (!ref.drawing) return [0, 0];
            x = x / ref.drawing.getDevPixelRatio();
            y = y / ref.drawing.getDevPixelRatio();
            return ref.drawing.pointFromMap(ref.drawing.cssPixelToCoord([x, y]));
        },
        getScale: () => { if (!ref.drawing) return 1; return ref.drawing.useHdpi ? ref.drawing.devPixelRatio : 1; },
        getRotation: () => { if (!ref.drawing) return 0; return ref.drawing.getRotation(); },
        getContext: () => { if (!ref.drawing) return; return ref.drawing.getContext(); },
        getDimensions: () => {
            if (!ref.drawing) return [0, 0];
            const cv = ref.drawing.getContext().canvas;
            return [cv.width * ref.drawing.getDevPixelRatio(), cv.height * ref.drawing.getDevPixelRatio()];
        },
        triggerRender: () => { window.setTimeout(() => kaart.teken(), 0); },
    };
    return {uc, ref};
}

// AvNav util/Addons.ts r. 489-503 (buildButtonStyles): tekst en icoon van een gebruikersknop via CSS
function knopStijl(button, name) {
    const label = button.shortText;
    let style = '';
    if (button.longText) style += `.button.longText.${name}::after{\ncontent:"${button.longText}";\n}\n`;
    if (label) style += `.button.${name}::after{\ncontent:"${label.substring(0, 7)}";\n}\n`;
    if (button.icon) style += `.button.${name} .icon{\nbackground-image: url("${button.icon}");\n}\n`;
    return style;
}

// AvNav components/Toast.tsx: één melding tegelijk onderaan in .app, weg na 15 s (keys.ts r. 497) of bij een tik
let toastTimer;
export function toast(tekst, tijd) {
    const app = document.querySelector('.app');
    let t = app.querySelector(':scope > .toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast '; t.addEventListener('click', () => t.remove()); app.appendChild(t); }
    t.textContent = tekst;
    clearInterval(toastTimer);
    toastTimer = setInterval(() => { t.remove(); clearInterval(toastTimer); }, tijd || 15000);
}

// gedeelde store (zoals globalStore in AvNav) met luisteraars voor storeKeys van knoppen
const store = {}, luisteraars = new Set();

export function maakApi({kaart, pluginNaam, basis, opslagStart = {}, widgetStart = {}}) {
    const opslag = {...opslagStart};       // alleen in het geheugen: na herladen weer de standaardwaarden
    const addonCss = document.getElementById('avnav-addon-styles') || Object.assign(document.head.appendChild(document.createElement('style')), {id: 'avnav-addon-styles'});
    return {
        log: (t) => console.log(t),
        showToast: (t, tijd) => toast(t, tijd),
        // AvNav util/pluginmanager.ts r. 355
        getStoreBaseKey: () => 'ext.' + pluginNaam,
        setStoreData: (k, v) => { store[k] = v; luisteraars.forEach(f => f()); },
        getStoreData: (k, d) => k in store ? store[k] : d,
        getLocalStorage: (k, d) => k in opslag ? opslag[k] : d,
        setLocalStorage: (k, v) => { opslag[k] = v; },
        registerWidget: (w, parameters) => {
            if (w.type !== 'map') return;
            // de widget staat in de layout zoals hij na 'Add' in de layout-editor staat: met de standaardwaarden
            const props = Object.fromEntries(Object.entries(parameters || {}).filter(([, v]) => v && typeof v === 'object' && 'default' in v).map(([k, v]) => [k, v.default]));
            // instellingen van de demo, zoals een gebruiker ze in de layout-editor zou wijzigen
            Object.assign(props, widgetStart);
            const {uc, ref} = maakKaartContext(kaart);
            if (typeof w.initFunction === 'function') {
                try { w.initFunction.call(uc, uc, props); } catch (e) { console.log('error in user init function for ' + w.name + ': ' + e); }
            }
            // AvNav MapWidget.jsx r. 100-109
            kaart.registreerKaartWidget(w.name, (drawing) => {
                ref.drawing = drawing;
                try { w.renderCanvas.call(uc, drawing.getContext().canvas, props, uc); } catch (e) { console.log('error in user renderCanvas function for ' + w.name + ': ' + e); }
                ref.drawing = undefined;
            });
            kaart.teken();
        },
        // AvNav util/Addons.ts r. 59-68 en gui/MainNav.tsx r. 455: knop achteraan in de knoppenbalk, naam = plugin-knopnaam
        registerUserButton: (button, page) => {
            // AvNav Addons.ts r. 263-280: zonder pagina hoort de knop bij de addon-pagina, niet bij het kaartscherm
            if (!(page === 'navpage' || (Array.isArray(page) && page.includes('navpage')))) return;
            const name = pluginNaam + '-' + button.name;
            // AvNav pluginmanager.ts r. 316: icoon relatief aan de map van de plugin
            const icon = button.icon ? new URL(button.icon, basis).href : undefined;
            addonCss.textContent += knopStijl({...button, icon}, name);
            const b = document.createElement('div');
            b.className = ' button ' + name;
            b.innerHTML = `<div class="iconFrame"><span class="icon ${name}"></span></div>`;
            b.addEventListener('click', (ev) => button.onClick(ev));
            const balk = document.querySelector('.buttonContainer.main');
            balk.insertBefore(b, balk.querySelector(':scope > .hidden'));
            // storeKeys + updateFunction: visible=false verbergt de knop (AvNav Button.tsx)
            if (button.storeKeys) {
                const werkBij = () => {
                    const w = Object.fromEntries(Object.entries(button.storeKeys).map(([k, sk]) => [k, store[sk]]));
                    const r = button.updateFunction ? button.updateFunction(w) : w;
                    b.style.display = r && r.visible === false ? 'none' : '';
                };
                luisteraars.add(werkBij); werkBij();
            }
        },
        showDialog: async () => () => {},
    };
}
