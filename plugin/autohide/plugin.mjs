/*
 * autohide-nav-widget-panels 1.1.0
 * AvNav plugin: hides the widget panels on the NavPage (left panel and bottom bar)
 * after a configurable time without touching the screen.
 * A long press where the panels were shows them again; a short tap goes to the map as usual.
 *
 * MIT License - see LICENSE
 */

const NAVPAGE_ID = 'navpage';
const NAVTOOLS_TITLE = 'Navigation tools';
const CLS = 'ahnwp';
const FADE_MS = 300;
const GHOST_CLICK_MS = 500;
const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE = 10;

const DEFAULTS = {
    enabled: true,
    hideAfter: '00:30',
    hideLeft: true,
    hideBottom: true,
    showOn: 'edge',
    mapButton: false,
    fade: true
};

/** "mm:ss" -> seconds, undefined if invalid */
function parseTime(v) {
    if (typeof v === 'number') return v >= 0 ? v : undefined;
    const m = String(v === undefined ? '' : v).trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return undefined;
    const s = parseInt(m[2], 10);
    if (s > 59) return undefined;
    return parseInt(m[1], 10) * 60 + s;
}

function visibleRect(el) {
    if (!el || el.getClientRects().length < 1) return undefined;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return undefined;
    return r;
}

export default async (api) => {
    const body = document.body;
    const storeKey = api.getStoreBaseKey() + '.mapButton';

    let settings = Object.assign({}, DEFAULTS);
    try {
        const saved = api.getLocalStorage('settings', {});
        if (saved && typeof saved === 'object') Object.assign(settings, saved);
    } catch (e) { /* keep defaults */ }

    // state
    let hidden = false;          // panels hidden (or fading out)
    let lastActivity = Date.now();
    let fadeTimer;
    let zones = [];              // screen areas where the hidden panels were

    const timeoutSec = () => {
        const t = parseTime(settings.hideAfter);
        return t === undefined ? parseTime(DEFAULTS.hideAfter) : t;
    };
    const active = () => settings.enabled && timeoutSec() > 0 && (settings.hideLeft || settings.hideBottom);

    const navPage = () => {
        const p = document.getElementById(NAVPAGE_ID);
        return (p && p.getClientRects().length > 0) ? p : undefined;
    };
    const dialogOpen = () => !!document.querySelector('.overlay_cover_active');

    function notifyResize() {
        // lets AvNav recompute the map size; the map redraws (and the scale bar moves along)
        try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
    }

    function applyPanelClasses() {
        body.classList.toggle(CLS + '-left', !!settings.hideLeft);
        body.classList.toggle(CLS + '-bottom', !!settings.hideBottom);
        body.classList.toggle(CLS + '-nofade', !settings.fade);
    }

    /** remember where the panels are, so a long press there brings them back */
    function rememberZones() {
        zones = [];
        const page = navPage();
        if (!page) return;
        if (settings.hideLeft) {
            const r = visibleRect(page.querySelector('.widgetContainer.left'));
            if (r) zones.push(r);
        }
        if (settings.hideBottom) {
            const r = visibleRect(page.querySelector('.bottomSection'));
            if (r) zones.push(r);
        }
    }

    function hide() {
        if (hidden) return;
        applyPanelClasses();
        rememberZones();
        hidden = true;
        body.classList.add(CLS + '-fading');
        window.clearTimeout(fadeTimer);
        const finish = () => {
            if (!hidden) return;
            body.classList.add(CLS + '-hidden');
            notifyResize();
        };
        if (settings.fade) fadeTimer = window.setTimeout(finish, FADE_MS);
        else finish();
    }

    function show() {
        lastActivity = Date.now();
        if (!hidden) return;
        hidden = false;
        window.clearTimeout(fadeTimer);
        const wasHidden = body.classList.contains(CLS + '-hidden');
        body.classList.remove(CLS + '-hidden');
        if (wasHidden) notifyResize();
        if (settings.fade && wasHidden) {
            // let the panels take their place at opacity 0, then fade in
            void body.offsetHeight;
            window.requestAnimationFrame(() => {
                if (!hidden) body.classList.remove(CLS + '-fading');
            });
        } else {
            body.classList.remove(CLS + '-fading');
        }
    }

    // ---------- long press ----------
    // A short tap always goes to the map as usual (e.g. object info).
    // A long press where the hidden panels were brings them back.
    // When the long press time is reached the map gets a pointercancel, so
    // OpenLayers ends the touch without a click (no object info). The pointerup
    // itself is let through; only the click and context menu after it are swallowed.
    const inRect = (r, x, y) => r && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    let press = null;            // running long press
    let swallowUntil = 0;        // swallow click/contextmenu after a long press

    function pressAction(ev, page) {
        const x = ev.clientX, y = ev.clientY;
        if (hidden) {
            if (settings.showOn === 'any') {
                return inRect(visibleRect(page.querySelector('.map')), x, y) ? 'show' : undefined;
            }
            return zones.some((r) => inRect(r, x, y)) ? 'show' : undefined;
        }
        return undefined;
    }

    function cancelPress() {
        if (press) window.clearTimeout(press.timer);
        press = null;
    }

    window.addEventListener('pointerdown', (ev) => {
        if (press) { cancelPress(); return; } // second finger: pinch, not a long press
        if (!ev.isPrimary || ev.button !== 0) return;
        const page = navPage();
        if (!page || page.classList.contains('editing') || dialogOpen()) return;
        const action = pressAction(ev, page);
        if (!action) return;
        press = {id: ev.pointerId, x: ev.clientX, y: ev.clientY, action: action, fired: false,
            target: ev.target, pointerType: ev.pointerType};
        press.timer = window.setTimeout(() => {
            if (!press) return;
            press.fired = true;
            try {
                press.target.dispatchEvent(new PointerEvent('pointercancel', {
                    bubbles: true, pointerId: press.id, pointerType: press.pointerType,
                    isPrimary: true, clientX: press.x, clientY: press.y, button: -1
                }));
            } catch (e) { /* ignore */ }
            if (press.action === 'show') show();
        }, LONG_PRESS_MS);
    }, true);

    window.addEventListener('pointermove', (ev) => {
        if (!press || press.fired || ev.pointerId !== press.id) return;
        if (Math.abs(ev.clientX - press.x) > MOVE_TOLERANCE || Math.abs(ev.clientY - press.y) > MOVE_TOLERANCE) cancelPress();
    }, true);

    window.addEventListener('pointerup', (ev) => {
        if (!press || ev.pointerId !== press.id) return;
        if (press.fired) swallowUntil = Date.now() + GHOST_CLICK_MS;
        cancelPress();
    }, true);

    window.addEventListener('pointercancel', (ev) => {
        if (press && ev.pointerId === press.id && ev.isTrusted) cancelPress();
    }, true);

    const swallowAfterPress = (ev) => {
        if ((press && press.fired) || Date.now() < swallowUntil) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
        }
    };
    ['click', 'contextmenu', 'dblclick'].forEach((t) => window.addEventListener(t, swallowAfterPress, true));

    // ---------- activity ----------
    const activity = () => {
        if (!hidden) lastActivity = Date.now();
    };
    ['pointerdown', 'pointermove', 'touchstart', 'touchmove', 'wheel', 'keydown'].forEach((t) => {
        document.addEventListener(t, activity, {capture: true, passive: true});
    });

    // ---------- main loop ----------
    window.setInterval(() => {
        const page = navPage();
        if (!active() || !page || page.classList.contains('editing')) {
            show();
            return;
        }
        if (dialogOpen()) {
            if (!hidden) lastActivity = Date.now();
            return;
        }
        if (!hidden && Date.now() - lastActivity >= timeoutSec() * 1000) hide();
    }, 500);
    // screen rotated or window resized while hidden: the remembered areas no longer fit, show the panels
    let winSize = window.innerWidth + 'x' + window.innerHeight;
    window.addEventListener('resize', () => {
        const ns = window.innerWidth + 'x' + window.innerHeight;
        if (ns === winSize) return;
        winSize = ns;
        if (hidden) show();
    });

    // ---------- settings ----------
    function saveSettings(nv) {
        settings = Object.assign({}, settings, nv);
        api.setLocalStorage('settings', settings);
        api.setStoreData(storeKey, !!settings.mapButton);
        applyPanelClasses();
        show();
    }

    const parameters = [
        {name: 'enabled', type: 'BOOLEAN', displayName: 'Auto hide navigation panels', default: DEFAULTS.enabled,
            description: 'Switch auto hiding on or off. Also available under Tools (Navigation tools) on the map page.'},
        {name: 'hideAfter', type: 'STRING', displayName: 'Hide after (mm:ss)', default: DEFAULTS.hideAfter,
            description: 'Time without touching the screen before the panels disappear, e.g. 00:30 or 02:00. 00:00 switches auto hiding off.',
            checker: (v) => parseTime(v) !== undefined},
        {name: 'hideLeft', type: 'BOOLEAN', displayName: 'Hide left panel', default: DEFAULTS.hideLeft,
            description: 'Hide the widget panel on the left side of the map.'},
        {name: 'hideBottom', type: 'BOOLEAN', displayName: 'Hide bottom panel', default: DEFAULTS.hideBottom,
            description: 'Hide the widget bar below the map.'},
        {name: 'showOn', type: 'SELECT', displayName: 'Show again on', default: DEFAULTS.showOn,
            list: [{label: 'long press where the panels were', value: 'edge'}, {label: 'long press anywhere on the map', value: 'any'}],
            description: 'Hold your finger still for half a second where the panels were (or anywhere on the map) to bring them back. A short tap always works on the map as usual, e.g. for object info.'},
        {name: 'mapButton', type: 'BOOLEAN', displayName: 'Button on map page', default: DEFAULTS.mapButton,
            description: 'Show an extra button in the button bar of the map page to hide or show the panels right away.'},
        {name: 'fade', type: 'BOOLEAN', displayName: 'Fade', default: DEFAULTS.fade,
            description: 'Fade the panels out and in (about 0.3 s) instead of switching at once.'}
    ];

    function openSettings(ev) {
        const values = {};
        parameters.forEach((p) => { values[p.name] = settings[p.name]; });
        api.showDialog({
            title: 'Autohide nav widget panels',
            text: 'Hides the widget panels on the map page after a while without touching the screen. Long press where they were to show them again. Settings are stored on this device.',
            parameters: parameters,
            values: values,
            buttons: [
                {name: 'DBCancel', close: true},
                {name: 'DBOk', close: true, onClick: (e, current) => {
                    const nv = Object.assign({}, current);
                    if (parseTime(nv.hideAfter) === undefined) nv.hideAfter = settings.hideAfter;
                    saveSettings(nv);
                }}
            ]
        }, ev);
    }

    api.registerUserButton({
        name: 'settings',
        icon: 'icon.svg',
        shortText: 'Panels',
        longText: 'Autohide nav widget panels',
        onClick: openSettings
    });

    // optional button in the button bar of the map page
    api.setStoreData(storeKey, !!settings.mapButton);
    api.registerUserButton({
        name: 'toggle',
        icon: 'icon.svg',
        shortText: 'Widgets',
        longText: 'Hide or show widget panels',
        storeKeys: {visible: storeKey},
        updateFunction: (v) => ({visible: !!v.visible}),
        onClick: () => {
            if (hidden) show();
            else if (navPage()) hide();
        }
    }, 'navpage');

    // ---------- entry in Tools -> Navigation tools ----------
    // AvNav has no API for this menu: add a row when the dialog appears.
    function setToggleState(row) {
        row.classList.toggle('active', !!settings.enabled);
        row.classList.toggle('inactive', !settings.enabled);
    }
    function injectNavTools() {
        const dialogs = document.querySelectorAll('.dialog.MainActionDialog');
        dialogs.forEach((d) => {
            const title = d.querySelector('.dialogTitle');
            if (!title || title.textContent.trim() !== NAVTOOLS_TITLE) return;
            if (d.querySelector('.' + CLS + 'Toggle')) return;
            const list = d.querySelector('.ButtonList') || d.querySelector('.listEntry')?.parentElement;
            if (!list) return;
            const row = document.createElement('div');
            row.className = 'buttonRow listEntry longText button ' + CLS + 'Toggle';
            row.innerHTML = '<div class="iconFrame"><span class="icon ' + CLS + 'Icon"></span></div>';
            setToggleState(row);
            row.addEventListener('click', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                saveSettings({enabled: !settings.enabled});
                setToggleState(row);
                api.showToast('Auto hide navigation panels: ' + (settings.enabled ? 'on' : 'off'), 2000);
            });
            list.appendChild(row);
        });
    }
    try {
        new MutationObserver(() => {
            if (document.querySelector('.dialog.MainActionDialog')) injectNavTools();
        }).observe(body, {childList: true, subtree: true});
    } catch (e) {
        if (api.log) api.log('autohide-nav-widget-panels: no Navigation tools entry: ' + e);
    }

    applyPanelClasses();
    if (api.log) api.log('autohide-nav-widget-panels 1.1.0 loaded');
};
