/*
 * AvNav scalebar - zoom proof scale bar
 * metric on top (km -> m), nautical below (nm -> yd/ft)
 *
 * This file is the single source. build.sh turns it into
 *   - plugin.mjs (zip plugin, AvNav 20261102+)
 *   - scalebar-user.js (paste into user.js, older AvNav versions)
 *
 * ScaleBar_km_m_nm_yd is replaced by build.sh
 */
'use strict';

var NM = 1852;          // m per nautical mile
var YD = 0.9144;        // m per yard
var FT = 0.3048;        // m per foot
var R = 6371008.8;      // mean earth radius (m)
var API;                // AvNav api, set at registration

function haversine(lon1, lat1, lon2, lat2) {
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// largest "nice" number (1, 2, 5 x 10^n) <= v
function niceFloor(v) {
    if (!(v > 0)) return 0;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var f = v / p;
    var n = f >= 5 ? 5 : (f >= 2 ? 2 : 1);
    return n * p;
}

function fmtNumber(v) {
    var s = (Math.round(v * 1000) / 1000).toString();
    return s.replace('.', ',');
}

function num(v, def) {
    var n = parseFloat(v);
    return isFinite(n) ? n : def;
}

/**
 * max bar length in CSS px.
 * props.maxWidthUnit 'px' (default; also for settings saved before 1.1.0, which have no unit) or '%' of mapWidth.
 */
function maxBarPx(props, mapWidth) {
    if (props.maxWidthUnit === '%') {
        var pct = Math.min(100, Math.max(5, num(props.maxWidth, 40)));
        return Math.max(60, Math.round(mapWidth * pct / 100));
    }
    return Math.max(60, num(props.maxWidth, 180));
}

/**
 * choose length and labels for one bar
 * @param mPerPx  meters per CSS pixel
 * @param maxPx   max bar length in CSS pixel
 * @param unit    'nm' (nautical) or 'km' (metric)
 * @param opt     {small:'yd'|'ft', metricSwitch:m, nauticalSwitch:nm}
 */
function chooseBar(mPerPx, maxPx, unit, opt) {
    opt = opt || {};
    var maxM = mPerPx * maxPx;
    var factor, name;
    if (unit === 'nm') {
        var sw = num(opt.nauticalSwitch, 0.1);
        var nm = niceFloor(maxM / NM);
        if (nm > 0 && nm >= sw) { factor = NM; name = 'nm'; }
        else if (opt.small === 'ft') { factor = FT; name = 'ft'; }
        else { factor = YD; name = 'yd'; }
    } else {
        var msw = num(opt.metricSwitch, 999);
        var km = niceFloor(maxM / 1000);
        if (km > 0 && km * 1000 > msw) { factor = 1000; name = 'km'; }
        else { factor = 1; name = 'm'; }
    }
    var value = niceFloor(maxM / factor);
    return {
        px: value * factor / mPerPx,
        labels: ['0', fmtNumber(value / 2), fmtNumber(value) + ' ' + name],
        segments: 4
    };
}

// map old (Dutch) parameter values to the current ones
var LEGACY_POSITION = {
    linksonder: 'bottomleft', rechtsonder: 'bottomright',
    linksboven: 'topleft', rechtsboven: 'topright'
};
function normPosition(p) {
    p = p || 'auto';
    return LEGACY_POSITION[p] || p;
}
function isTransparent(bg) {
    bg = bg || 'transparent';
    return bg === 'transparent' || bg === 'transparant';
}

function findViewport() {
    var list = document.querySelectorAll('.ol-viewport');
    for (var i = 0; i < list.length; i++) {
        if (list[i].offsetParent !== null && list[i].clientWidth > 0) return list[i];
    }
    return undefined;
}

function visibleRect(sel) {
    var el = document.querySelector(sel);
    if (!el || el.offsetParent === null) return undefined;
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return undefined;
    return r;
}

/**
 * for position "auto": free bottom left corner of the map,
 * next to the widget panels that lie on top of the map
 * returns {left, bottom} in CSS px relative to the viewport
 */
function autoCorner(vp) {
    var v = vp.getBoundingClientRect();
    var left = 0, bottom = 0;
    var lp = visibleRect('.widgetContainer.left');
    if (lp && lp.right > v.left && lp.left < v.left + 5 && lp.bottom > v.top) {
        left = Math.max(0, lp.right - v.left);
    }
    var bs = visibleRect('.bottomSection');
    if (bs && bs.top < v.bottom && bs.bottom >= v.bottom - 5) {
        bottom = Math.max(0, v.bottom - bs.top);
    }
    return {left: left, bottom: bottom};
}

/**
 * draw the bars, touching each other:
 *  - top bar (metric): ticks and labels above
 *  - bottom bar (nautical): ticks and labels below
 * ticks at 0, middle and end
 */
function drawBar(cv, top, bottom, p, dpr) {
    var fontPx = p.fontSize;
    var pad = 5;
    var barH = p.barHeight;
    var tick = 5;
    var gap = 1;
    var labelH = fontPx + gap;
    var ctx = cv.getContext('2d');
    ctx.font = fontPx + 'px sans-serif';
    var all = [top, bottom].filter(function (x) { return !!x; });
    var maxBarPx = 0, lastHalf = 0;
    all.forEach(function (b) {
        if (b.px > maxBarPx) maxBarPx = b.px;
        var w = ctx.measureText(b.labels[2]).width / 2;
        if (w > lastHalf) lastHalf = w;
    });
    var x0 = pad + Math.ceil(ctx.measureText('0').width / 2);
    var wCss = Math.ceil(x0 + maxBarPx + lastHalf + pad);
    var hCss = pad + (top ? labelH + tick + barH : 0) + (bottom ? barH + tick + labelH : 0) + pad;
    if (cv.width !== Math.round(wCss * dpr) || cv.height !== Math.round(hCss * dpr)) {
        cv.width = Math.round(wCss * dpr);
        cv.height = Math.round(hCss * dpr);
        cv.style.width = wCss + 'px';
        cv.style.height = hCss + 'px';
    }
    var night = !!p.night;
    var fg = night ? 'rgb(170,40,40)' : (p.color || '#000');
    var bg = night ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.75)';
    var fill2 = night ? 'rgba(0,0,0,0.6)' : '#fff';
    var halo = night ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.9)';
    ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, wCss, hCss);
    if (!p.transparent) {
        ctx.fillStyle = bg;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(0, 0, wCss, hCss, 4); else ctx.rect(0, 0, wCss, hCss);
        ctx.fill();
    }
    ctx.font = fontPx + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';

    function label(t, x, y) {
        if (p.transparent) {
            ctx.save();
            ctx.lineWidth = 3;
            ctx.strokeStyle = halo;
            ctx.strokeText(t, x, y);
            ctx.restore();
        }
        ctx.fillText(t, x, y);
    }

    function oneBar(b, barY, up) {
        var segW = b.px / b.segments;
        if (p.transparent) {
            ctx.fillStyle = halo;
            ctx.fillRect(x0 - 1, up ? barY - 1 : barY, b.px + 2, barH + 1);
        }
        for (var s = 0; s < b.segments; s++) {
            ctx.fillStyle = (s % 2 === 0) ? fg : fill2;
            ctx.fillRect(x0 + s * segW, barY, segW, barH);
        }
        var hw = 0.5 / dpr;
        ctx.lineWidth = 1 / dpr;
        ctx.strokeStyle = fg;
        ctx.strokeRect(x0 + hw, barY + hw, b.px - 2 * hw, barH - 2 * hw);
        ctx.lineWidth = 1;
        ctx.fillStyle = fg;
        ctx.textBaseline = up ? 'bottom' : 'top';
        var xs = [0, 0.5, 1].map(function (f) {
            return Math.round(x0 + f * b.px) + (f === 1 ? -0.5 : 0.5);
        });
        var wMid = ctx.measureText(b.labels[1]).width / 2;
        var showMid = (xs[1] - wMid > xs[0] + ctx.measureText('0').width / 2 + 3) &&
            (xs[1] + wMid < xs[2] - ctx.measureText(b.labels[2]).width / 2 - 3);
        xs.forEach(function (x, i) {
            ctx.beginPath();
            if (up) { ctx.moveTo(x, barY); ctx.lineTo(x, barY - tick); }
            else { ctx.moveTo(x, barY + barH); ctx.lineTo(x, barY + barH + tick); }
            if (p.transparent) {
                ctx.save();
                ctx.lineWidth = 3;
                ctx.strokeStyle = halo;
                ctx.stroke();
                ctx.restore();
            }
            ctx.stroke();
            if (i === 1 && !showMid) return;
            var ty = up ? barY - tick - gap : barY + barH + tick + gap;
            label(b.labels[i], x, ty);
        });
    }
    var y = pad + (top ? labelH + tick : 0);
    if (top) { oneBar(top, y, true); y += barH; }
    if (bottom) { oneBar(bottom, y, false); }
}

function userLayerVisible() {
    try {
        if (API && typeof API.getStoreData === 'function') {
            return API.getStoreData('properties.layers.user', true) !== false;
        }
    } catch (e) { /* ignore */ }
    return true;
}

var scaleBarWidget = {
    name: 'ScaleBar_km_m_nm_yd',
    type: 'map',
    storeKeys: {
        night: 'properties.nightMode'
    },
    initFunction: function () {
        var self = this;
        var el = document.createElement('div');
        el.className = 'avnavScaleBar';
        el.style.position = 'absolute';
        el.style.pointerEvents = 'none';
        el.style.zIndex = '20';
        el.style.display = 'none';
        var cv = document.createElement('canvas');
        cv.style.display = 'block';
        el.appendChild(cv);
        this.sbElement = el;
        this.sbCanvas = cv;
        // AvNav does not call renderCanvas while "Show User/Plugin objects" is off,
        // so we watch that setting ourselves
        this.sbLayerOn = userLayerVisible();
        this.sbTimer = window.setInterval(function () {
            var on = userLayerVisible();
            if (!on) el.style.display = 'none';
            if (on && !self.sbLayerOn && self.triggerRender) self.triggerRender();
            self.sbLayerOn = on;
        }, 1000);
    },
    finalizeFunction: function () {
        if (this.sbTimer) window.clearInterval(this.sbTimer);
        this.sbTimer = undefined;
        if (this.sbElement && this.sbElement.parentNode) {
            this.sbElement.parentNode.removeChild(this.sbElement);
        }
        this.sbElement = undefined;
    },
    renderCanvas: function (canvas, props) {
        var el = this.sbElement;
        if (!el) return;
        if (!userLayerVisible()) { el.style.display = 'none'; return; }
        var vp = findViewport();
        if (!vp) { el.style.display = 'none'; return; }
        if (el.parentNode !== vp) vp.appendChild(el);

        var dpr = window.devicePixelRatio || 1;
        var dim = this.getDimensions ? this.getDimensions() : [canvas.width, canvas.height];
        var cw = dim[0], ch = dim[1];
        var pos = normPosition(props.position);
        var offX = num(props.offsetX, 10);
        var offY = num(props.offsetY, 10);
        // max length: in px (default, as before) or as a percentage of the map width
        var maxPx = maxBarPx(props, vp.clientWidth || cw / dpr);

        // where the bar sits, in CSS px from the viewport edges
        var left, right, top, bottom;
        if (pos === 'auto') {
            var c = autoCorner(vp);
            left = c.left + offX;
            bottom = c.bottom + offY;
        } else {
            if (pos.indexOf('left') >= 0) left = offX; else right = offX;
            if (pos.indexOf('bottom') >= 0) bottom = offY; else top = offY;
        }

        // measuring point: height of the bar if the map is not rotated, else map center
        var mx = cw / 2, my = ch / 2;
        var rot = this.getRotation ? this.getRotation() : 0;
        var aligned = Math.abs(rot) < 1e-6 && Math.abs(cw - vp.clientWidth * dpr) < 3;
        if (aligned) {
            var yCss = (bottom !== undefined) ? vp.clientHeight - bottom - 15 : top + 15;
            my = Math.min(ch - 1, Math.max(0, yCss * dpr));
        }
        var half = 50 * dpr; // 100 CSS px measuring line
        var a = this.pixelToLonLat(mx - half, my);
        var b = this.pixelToLonLat(mx + half, my);
        if (!a || !b || isNaN(a[0]) || isNaN(b[0])) { el.style.display = 'none'; return; }
        var mPerPx = haversine(a[0], a[1], b[0], b[1]) / 100;
        if (!(mPerPx > 0) || !isFinite(mPerPx)) { el.style.display = 'none'; return; }

        var units = props.units || 'km+nm';
        var opt = {
            small: props.smallUnit || 'yd',
            metricSwitch: props.metricSwitch,
            nauticalSwitch: props.nauticalSwitch
        };
        var topBar = (units !== 'nm') ? chooseBar(mPerPx, maxPx, 'km', opt) : undefined;
        var bottomBar = (units !== 'km') ? chooseBar(mPerPx, maxPx, 'nm', opt) : undefined;

        drawBar(this.sbCanvas, topBar, bottomBar, {
            fontSize: Math.max(6, num(props.fontSize, 13)),
            barHeight: Math.max(1, Math.min(20, num(props.barHeight, 3))),
            color: props.color || '#000000',
            night: props.night,
            transparent: isTransparent(props.background)
        }, dpr);

        el.style.left = el.style.right = el.style.top = el.style.bottom = '';
        if (left !== undefined) el.style.left = left + 'px'; else el.style.right = right + 'px';
        if (bottom !== undefined) el.style.bottom = bottom + 'px'; else el.style.top = top + 'px';
        el.style.display = '';
    }
};

var scaleBarParameters = {
    units: {
        type: 'SELECT', displayName: 'Bars', default: 'km+nm',
        list: [
            {name: 'km/m (top) + nm/yd (bottom)', value: 'km+nm'},
            {name: 'km/m only', value: 'km'},
            {name: 'nm/yd only', value: 'nm'}
        ],
        description: 'Which bars to show. With both, metric is on top and nautical below.'
    },
    position: {
        type: 'SELECT', displayName: 'Position', default: 'auto',
        list: [
            {name: 'auto (bottom left, next to widgets)', value: 'auto'},
            {name: 'bottom left', value: 'bottomleft'},
            {name: 'bottom right', value: 'bottomright'},
            {name: 'top left', value: 'topleft'},
            {name: 'top right', value: 'topright'}
        ],
        description: 'Corner of the map. "auto" places the bar in the bottom left corner, right of the left widget panel and above the bottom widgets.'
    },
    offsetX: {
        type: 'NUMBER', displayName: 'Side distance (px)', default: 10,
        description: 'Distance to the left or right edge. With "auto": extra distance to the left widget panel.'
    },
    offsetY: {
        type: 'NUMBER', displayName: 'Top/bottom distance (px)', default: 10,
        description: 'Distance to the top or bottom edge. With "auto": extra distance above the bottom widgets.'
    },
    maxWidthUnit: {
        type: 'SELECT', displayName: 'Max bar length in', default: 'px',
        list: [{name: 'pixels (px)', value: 'px'}, {name: 'percent of map width (%)', value: '%'}],
        description: 'Unit of "Max bar length". With % the bar adapts to the screen, e.g. 40 fits on a phone and on a laptop.'
    },
    maxWidth: {
        type: 'NUMBER', displayName: 'Max bar length', default: 180,
        description: 'Maximum length of the longest bar on screen, in the unit chosen above (px: default 180; %: 5 to 100). The bar always shows a round distance, so its real length is between about 40% and 100% of this value. Never less than 60 px.'
    },
    metricSwitch: {
        type: 'NUMBER', displayName: 'Switch km to m at (m)', default: 999,
        description: 'The top bar shows meters while its length is at most this many meters. Default 999: from 1 km on it shows km.'
    },
    nauticalSwitch: {
        type: 'FLOAT', displayName: 'Switch nm to yd/ft below (nm)', default: 0.1,
        description: 'The bottom bar shows yards (or feet) when its length is less than this many nautical miles. Default 0.1 nm (about 200 yd).'
    },
    smallUnit: {
        type: 'SELECT', displayName: 'Small nautical unit', default: 'yd',
        list: [{name: 'yards (yd)', value: 'yd'}, {name: 'feet (ft)', value: 'ft'}],
        description: 'Unit of the bottom bar below the switch value.'
    },
    color: {
        type: 'COLOR', displayName: 'Color', default: '#000000',
        description: 'Color of bars and text by day. In night mode AvNav red is used.'
    },
    barHeight: {
        type: 'NUMBER', displayName: 'Bar thickness (px)', default: 3,
        description: 'Thickness of each bar (1 to 20).'
    },
    fontSize: {
        type: 'NUMBER', displayName: 'Font size (px)', default: 13,
        description: 'Size of the distance labels.'
    },
    background: {
        type: 'SELECT', displayName: 'Background', default: 'transparent',
        list: [
            {name: 'transparent (light halo)', value: 'transparent'},
            {name: 'box', value: 'box'}
        ],
        description: 'Transparent: no background, text and bars get a thin light halo. Box: light, semi transparent background.'
    }
};

function registerScaleBar(api) {
    API = api;
    api.registerWidget(scaleBarWidget, scaleBarParameters);
    if (api.log) api.log('scalebar: widget ScaleBar_km_m_nm_yd registered');
}

export default async (api) => {
    registerScaleBar(api);
};
