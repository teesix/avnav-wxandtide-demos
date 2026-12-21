// Demo van de RWS-laag (PoC): kaart van het navigatiescherm.
// Waar iets uit AvNav (tag release-20261102, MIT, (c) Andreas Vogel) komt, staat de bron erbij.
import OlMap from 'ol/Map.js';
import OlView from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import XYZ from 'ol/source/XYZ.js';
import {defaults as interactionDefaults, MouseWheelZoom} from 'ol/interaction.js';
import {fromLonLat, toLonLat, transformExtent} from 'ol/proj.js';
import {Drawing} from './drawing.js';

// AvNav viewer/map/mapholder.js r. 70-95: Context voor de aparte laag van de kaartwidgets
class Context {
    constructor() { this.width = undefined; this.height = undefined; this.context = undefined; }
    check(width, height, opt_clear) {
        if (width === this.width && height === this.height) { if (opt_clear) this.clear(); return; }
        this.width = width; this.height = height;
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        this.context = canvas.getContext('2d');
    }
    clear() { if (!this.context) return; this.context.canvas.width = this.width; }
}

// uitzoomen mag verder dan de kaart gaat (Leno, 21-12): daaronder toont OpenLayers de tegels van het
// laagste niveau van de kaart verkleind
const VRIJ_UIT = 7;
// alleen tegels binnen de uitsnede opvragen (grens: [west, zuid, oost, noord] uit de metadata van de mbtiles)
const naarExtent = (grens) => grens ? transformExtent(grens, 'EPSG:4326', 'EPSG:3857') : undefined;
export function maakKaart({doel, tegels, minzoom, maxzoom, grens, midden, zoom}) {
    const kaartWidgets = new Map();   // naam -> callback(drawing, center)
    let olmap;
    // omrekenen zoals AvNav mapholder.js (coordToPixel r. 476, pixelToCoord r. 485, pointToMap r. 1618, pointFromMap r. 1627)
    const omrekenaar = {
        coordToPixel: (p) => olmap.getPixelFromCoordinate(p),
        pixelToCoord: (p) => olmap.getCoordinateFromPixel(p),
        pointToMap: (p) => fromLonLat(p),
        pointFromMap: (p) => toLonLat(p),
    };
    // AvNav mapholder.js r. 180: Drawing met useHdpi; standaard aan (util/keys.jsx r. 548)
    const drawing = new Drawing(omrekenaar, true);
    const widgetLaag = new Context();

    // AvNav mapholder.js r. 1076-1093: standaardinteracties zonder draaien, eigen wielzoom
    const interactions = interactionDefaults({altShiftDragRotate: false, pinchRotate: false, mouseWheelZoom: false});
    interactions.push(new MouseWheelZoom());

    const laag = new TileLayer({source: new XYZ({url: tegels, minZoom: minzoom, maxZoom: maxzoom}), extent: naarExtent(grens)});
    // AvNav mapholder.js r. 1094-1105 (controls leeg); kaartgrenzen hier op de demo afgestemd
    olmap = new OlMap({
        target: doel,
        layers: [laag],
        interactions,
        controls: [],
        view: new OlView({center: fromLonLat(midden), zoom, minZoom: VRIJ_UIT, maxZoom: maxzoom, constrainRotation: false}),
    });

    // AvNav mapholder.js onPostCompose r. 1994-2018: kaartwidgets op een eigen laag, daarna op de kaart
    laag.on('postrender', (evt) => {
        if (evt.context.canvas.width < 1 || evt.context.canvas.height < 1) return;
        drawing.setContext(evt.context);
        drawing.setDevPixelRatio(evt.frameState.pixelRatio);
        drawing.setPixelTransform(evt.inversePixelTransform);
        drawing.setRotation(evt.frameState.viewState.rotation);
        // AvNav navlayer.js r. 232-241: kruisje in het midden; standaard zwart, 55 px, lijn 2 (util/keys.jsx r. 423-425)
        const center = evt.frameState.viewState.center, maat = 55, stijl = {color: 'black', width: 2};
        drawing.drawLineToContext([drawing.pointAtPixelOffset(center, -maat / 2, 0), drawing.pointAtPixelOffset(center, maat / 2, 0)], stijl);
        drawing.drawLineToContext([drawing.pointAtPixelOffset(center, 0, -maat / 2), drawing.pointAtPixelOffset(center, 0, maat / 2)], stijl);
        widgetLaag.check(evt.context.canvas.width, evt.context.canvas.height, true);
        drawing.setContext(widgetLaag.context);
        for (const [naam, cb] of kaartWidgets) {
            try { cb(drawing, evt.frameState.viewState.center); } catch (e) { console.log('kaartwidget ' + naam + ': ' + e); }
        }
        evt.context.drawImage(widgetLaag.context.canvas, 0, 0, widgetLaag.width, widgetLaag.height);
    });

    // AvNav mapholder.js changeZoom r. 1316 en clampZoom r. 946: zoomen per hele stap, binnen de grenzen
    function veranderZoom(stap) {
        const v = olmap.getView();
        const z = Math.min(v.getMaxZoom(), Math.max(v.getMinZoom(), Math.round(v.getZoom()) + stap));
        v.setZoom(z);
    }

    // andere kaart: zelfde midden; alleen inzoomen is begrensd door de kaart
    function zetKaart(k) {
        laag.setSource(new XYZ({url: k.tegels, minZoom: k.minzoom, maxZoom: k.maxzoom}));
        laag.setExtent(naarExtent(k.grens));
        const v = olmap.getView();
        v.setMaxZoom(k.maxzoom);
        v.setZoom(Math.min(k.maxzoom, v.getZoom()));
    }

    return {
        olmap, drawing, veranderZoom, zetKaart,
        registreerKaartWidget: (naam, cb) => { if (cb) kaartWidgets.set(naam, cb); else kaartWidgets.delete(naam); },
        teken: () => olmap.render(),
        updateSize: () => olmap.updateSize(),
    };
}
