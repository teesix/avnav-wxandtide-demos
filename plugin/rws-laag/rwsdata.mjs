/*
 * rws-laag 0.3.20 - gegevenslaag (zonder AvNav, ook in Node te testen)
 * Leest de pakketten van het loket: index, stroming/waterstand en bodem.
 * Formaat: zie rwsdata/pakket.py (niet openbaar)
 * GPL-3.0-or-later
 */

export const ONTBREEKT = -32768;
export const KN_PER_MS = 1.943844;

// ---------- SHA-256 (werkt ook zonder https, waar crypto.subtle ontbreekt) ----------
const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

function sha256js(bytes) {
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const n = bytes.length, nblok = Math.ceil((n + 9) / 64);
    const w = new Uint32Array(64);
    const staart = new Uint8Array(128);
    const volle = Math.floor(n / 64);
    staart.set(bytes.subarray(volle * 64));
    staart[n - volle * 64] = 0x80;
    const bits = n * 8, eind = (nblok - volle) * 64;
    const dv = new DataView(staart.buffer);
    dv.setUint32(eind - 8, Math.floor(bits / 0x100000000));
    dv.setUint32(eind - 4, bits >>> 0);
    const bron = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let b = 0; b < nblok; b++) {
        for (let i = 0; i < 16; i++) {
            w[i] = b < volle ? bron.getUint32(b * 64 + i * 4) : dv.getUint32((b - volle) * 64 + i * 4);
        }
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15], c = w[i - 2];
            const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
            const s1 = ((c >>> 17) | (c << 15)) ^ ((c >>> 19) | (c << 13)) ^ (c >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
        }
        let [a, bb, c, d, e, f, g, hh] = h;
        for (let i = 0; i < 64; i++) {
            const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
            const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
            hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
        }
        h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    return Array.from(h, x => x.toString(16).padStart(8, '0')).join('');
}

export async function sha256(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (subtle) {
        try {
            const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
            return Array.from(d, x => x.toString(16).padStart(2, '0')).join('');
        } catch (e) { /* geen secure context: hieronder */ }
    }
    return sha256js(bytes);
}

export async function gunzip(buffer) {
    const stroom = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stroom).arrayBuffer();
}

// ---------- rooster ----------
export class Rooster {
    constructor(r) {
        Object.assign(this, r); // lat0, lon0, dlat, dlon, nlat, nlon
    }
    // fractionele index (rij, kolom) van een positie
    index(lat, lon) {
        return [(lat - this.lat0) / this.dlat, (lon - this.lon0) / this.dlon];
    }
    lat(i) { return this.lat0 + i * this.dlat; }
    lon(j) { return this.lon0 + j * this.dlon; }
}

// ---------- stroming en waterstand van één run ----------
export class Run {
    /**
     * @param index de index van het loket (wadden.json)
     * @param variant een element van index.varianten
     * @param data uitgepakte bytes: int16 [veld u,v,wl][stap][rij][kolom]
     */
    constructor(index, variant, data) {
        this.index = index;
        this.variant = variant;
        this.rooster = new Rooster(variant.raster);
        this.minuten = variant.minuten;
        this.runTijd = Date.parse(index.run);
        this.data = new Int16Array(data);
        const {nlat, nlon} = this.rooster;
        this.cellen = nlat * nlon;
        this.stappen = this.minuten.length;
        const verwacht = 3 * this.stappen * this.cellen;
        if (this.data.length !== verwacht) {
            throw new Error(`pakket heeft ${this.data.length} waarden, verwacht ${verwacht}`);
        }
        this.schaal = {};
        for (const v of index.velden || []) this.schaal[v.id] = v.schaal;
        this.schaal.u = this.schaal.u || 0.01;
        this.schaal.v = this.schaal.v || 0.01;
        this.schaal.wl = this.schaal.wl || 0.001;
        this._wlGevuld = new Map();
    }
    get begin() { return this.runTijd + this.minuten[0] * 6e4; }
    get eind() { return this.runTijd + this.minuten[this.stappen - 1] * 6e4; }

    // stap-index en fractie voor een tijdstip (ms); buiten bereik geklemd
    stap(t) {
        const m = (t - this.runTijd) / 6e4;
        const mi = this.minuten;
        if (m <= mi[0]) return [0, 0];
        if (m >= mi[mi.length - 1]) return [mi.length - 1, 0];
        let lo = 0, hi = mi.length - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (mi[mid] <= m) lo = mid; else hi = mid;
        }
        return [lo, (m - mi[lo]) / (mi[hi] - mi[lo])];
    }
    _veld(v) { return v === 'u' ? 0 : v === 'v' ? 1 : 2; }
    ruw(veld, s, i, j) {
        return this.data[(this._veld(veld) * this.stappen + s) * this.cellen + i * this.rooster.nlon + j];
    }
    // stroming (m/s) in een roostercel op tijd t; undefined op land
    stroming(i, j, t) {
        const [s, f] = this.stap(t);
        const s2 = Math.min(s + 1, this.stappen - 1);
        const u1 = this.ruw('u', s, i, j), v1 = this.ruw('v', s, i, j);
        const u2 = this.ruw('u', s2, i, j), v2 = this.ruw('v', s2, i, j);
        if (u1 === ONTBREEKT || v1 === ONTBREEKT) return undefined;
        if (u2 === ONTBREEKT || v2 === ONTBREEKT || f === 0) {
            return [u1 * this.schaal.u, v1 * this.schaal.v];
        }
        return [(u1 + (u2 - u1) * f) * this.schaal.u, (v1 + (v2 - v1) * f) * this.schaal.v];
    }
    // waterstand per stap, met droge cellen gevuld vanuit natte buren (water loopt vlak door)
    wlGevuld(s) {
        let veld = this._wlGevuld.get(s);
        if (veld) return veld;
        const {nlat, nlon} = this.rooster;
        veld = new Float32Array(this.cellen);
        let open = 0;
        for (let k = 0; k < this.cellen; k++) {
            const w = this.data[(2 * this.stappen + s) * this.cellen + k];
            if (w === ONTBREEKT) { veld[k] = NaN; open++; } else veld[k] = w * this.schaal.wl;
        }
        for (let ronde = 0; ronde < 60 && open > 0; ronde++) {
            const vorig = veld.slice();
            open = 0;
            for (let i = 0; i < nlat; i++) {
                for (let j = 0; j < nlon; j++) {
                    const k = i * nlon + j;
                    if (!isNaN(vorig[k])) continue;
                    let som = 0, n = 0;
                    if (i > 0 && !isNaN(vorig[k - nlon])) { som += vorig[k - nlon]; n++; }
                    if (i < nlat - 1 && !isNaN(vorig[k + nlon])) { som += vorig[k + nlon]; n++; }
                    if (j > 0 && !isNaN(vorig[k - 1])) { som += vorig[k - 1]; n++; }
                    if (j < nlon - 1 && !isNaN(vorig[k + 1])) { som += vorig[k + 1]; n++; }
                    if (n) veld[k] = som / n; else open++;
                }
            }
        }
        if (this._wlGevuld.size > 6) this._wlGevuld.delete(this._wlGevuld.keys().next().value);
        this._wlGevuld.set(s, veld);
        return veld;
    }
    // waterstand (m) op een positie en tijd, bilineair in de ruimte, lineair in de tijd
    waterstand(lat, lon, t) {
        const [s, f] = this.stap(t);
        const a = this._bilineair(this.wlGevuld(s), lat, lon);
        if (f === 0 || s + 1 >= this.stappen) return a;
        const b = this._bilineair(this.wlGevuld(s + 1), lat, lon);
        return a + (b - a) * f;
    }
    _bilineair(veld, lat, lon) {
        const {nlat, nlon} = this.rooster;
        let [y, x] = this.rooster.index(lat, lon);
        y = Math.min(Math.max(y, 0), nlat - 1.0001);
        x = Math.min(Math.max(x, 0), nlon - 1.0001);
        const i = Math.floor(y), j = Math.floor(x), fy = y - i, fx = x - j;
        const k = i * nlon + j;
        const a = veld[k], b = veld[k + 1], c = veld[k + nlon], d = veld[k + nlon + 1];
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
}

// ---------- bodem ----------
export class Bodem {
    constructor(meta, gemiddeld, ondiepst) {
        this.meta = meta;
        this.versie = meta.bodemversie;
        this.rooster = new Rooster(meta.raster);
        this.schaal = meta.schaal || 0.01;
        this.gemiddeld = new Int16Array(gemiddeld);
        this.ondiepst = ondiepst ? new Int16Array(ondiepst) : this.gemiddeld;
        if (this.gemiddeld.length !== this.rooster.nlat * this.rooster.nlon) {
            throw new Error('bodem heeft een verkeerde grootte');
        }
    }
    // bodem in m NAP (positief = boven NAP), undefined zonder meting
    waarde(i, j, soort = 'gemiddeld') {
        const w = this[soort][i * this.rooster.nlon + j];
        return w === ONTBREEKT ? undefined : w * this.schaal;
    }
}

// ---------- dieptelijnen (marching squares) ----------
/**
 * Geeft lijnstukken [[x1,y1,x2,y2], ...] in roostercoördinaten (kolom, rij) voor één niveau.
 * waarden: Float32Array nrij*nkol, NaN = geen gegeven.
 */
export function contour(waarden, nrij, nkol, niveau) {
    const uit = [];
    const tussen = (a, b) => (niveau - a) / (b - a);
    for (let i = 0; i < nrij - 1; i++) {
        for (let j = 0; j < nkol - 1; j++) {
            const k = i * nkol + j;
            const a = waarden[k], b = waarden[k + 1], c = waarden[k + nkol + 1], d = waarden[k + nkol];
            if (isNaN(a) || isNaN(b) || isNaN(c) || isNaN(d)) continue;
            const code = (a > niveau ? 1 : 0) | (b > niveau ? 2 : 0) | (c > niveau ? 4 : 0) | (d > niveau ? 8 : 0);
            if (code === 0 || code === 15) continue;
            // randpunten: onder (a-b), rechts (b-c), boven (d-c), links (a-d)
            const P = {
                o: () => [j + tussen(a, b), i],
                r: () => [j + 1, i + tussen(b, c)],
                b: () => [j + tussen(d, c), i + 1],
                l: () => [j, i + tussen(a, d)],
            };
            const lijn = (p, q) => { const [x1, y1] = P[p](), [x2, y2] = P[q](); uit.push([x1, y1, x2, y2]); };
            switch (code) {
                case 1: case 14: lijn('l', 'o'); break;
                case 2: case 13: lijn('o', 'r'); break;
                case 3: case 12: lijn('l', 'r'); break;
                case 4: case 11: lijn('r', 'b'); break;
                case 6: case 9: lijn('o', 'b'); break;
                case 7: case 8: lijn('l', 'b'); break;
                case 5: lijn('l', 'o'); lijn('r', 'b'); break;
                case 10: lijn('o', 'r'); lijn('l', 'b'); break;
            }
        }
    }
    return uit;
}

/**
 * Diepteveld (waterstand min bodem) op een deel van het bodemrooster, met een stapgrootte.
 * Geeft {waarden, nrij, nkol, i0, j0, stap}.
 */
export function diepteVeld(run, bodem, t, i0, i1, j0, j1, stap, soort = 'gemiddeld') {
    const r = bodem.rooster;
    i0 = Math.max(0, i0); j0 = Math.max(0, j0);
    i1 = Math.min(r.nlat - 1, i1); j1 = Math.min(r.nlon - 1, j1);
    const nrij = Math.floor((i1 - i0) / stap) + 1, nkol = Math.floor((j1 - j0) / stap) + 1;
    const waarden = new Float32Array(Math.max(0, nrij * nkol)).fill(NaN);
    for (let a = 0; a < nrij; a++) {
        const i = i0 + a * stap, lat = r.lat(i);
        for (let b = 0; b < nkol; b++) {
            const j = j0 + b * stap;
            const z = bodem.waarde(i, j, soort);
            if (z === undefined) continue;
            waarden[a * nkol + b] = run.waterstand(lat, r.lon(j), t) - z;
        }
    }
    return {waarden, nrij, nkol, i0, j0, stap};
}

/**
 * Koppelt losse lijnstukken uit contour() tot lijnen.
 * Geeft [{punten: [[x,y], ...], gesloten: bool}, ...].
 */
export function koppel(stukken) {
    const sleutel = (x, y) => x + ',' + y;
    const bij = new Map();
    const voeg = (k, n) => { const l = bij.get(k); if (l) l.push(n); else bij.set(k, [n]); };
    stukken.forEach(([x1, y1, x2, y2], n) => { voeg(sleutel(x1, y1), n); voeg(sleutel(x2, y2), n); });
    const gebruikt = new Uint8Array(stukken.length);
    const volgende = (k) => (bij.get(k) || []).find(n => !gebruikt[n]);
    const lijnen = [];
    for (let s = 0; s < stukken.length; s++) {
        if (gebruikt[s]) continue;
        gebruikt[s] = 1;
        const [x1, y1, x2, y2] = stukken[s];
        const punten = [[x1, y1], [x2, y2]];
        // verlengen aan de achterkant, daarna aan de voorkant
        for (const kant of [1, 0]) {
            for (;;) {
                const p = kant ? punten[punten.length - 1] : punten[0];
                const n = volgende(sleutel(p[0], p[1]));
                if (n === undefined) break;
                gebruikt[n] = 1;
                const [a1, b1, a2, b2] = stukken[n];
                const q = (a1 === p[0] && b1 === p[1]) ? [a2, b2] : [a1, b1];
                if (kant) punten.push(q); else punten.unshift(q);
            }
        }
        const eerste = punten[0], laatste = punten[punten.length - 1];
        lijnen.push({punten, gesloten: punten.length > 2 && eerste[0] === laatste[0] && eerste[1] === laatste[1]});
    }
    return lijnen;
}

/**
 * Afronden met een instelbare sterkte 0..100: 0 = de ruwe lijn (alle informatie), 100 = drie
 * Chaikin-rondes. De schaal is niet lineair: het zichtbare verschil zit vooral in het begin, dus de
 * sterkte gaat eerst door een macht (50 komt overeen met 20 op de oude, lineaire schaal).
 * Op die interne schaal groeit tot 33 alleen de afsnijding per hoek, daarboven komen er rondes bij.
 */
export const AFRONDEN_MACHT = Math.log(0.2) / Math.log(0.5); // 50 -> 20
export function afronden(punten, gesloten, sterkte) {
    if (!(sterkte > 0)) return punten;
    const intern = 100 * Math.pow(Math.min(100, sterkte) / 100, AFRONDEN_MACHT);
    const q = 0.25 * Math.min(1, intern / 33);
    const rondes = intern <= 33 ? 1 : intern <= 67 ? 2 : 3;
    for (let k = 0; k < rondes; k++) punten = glad(punten, gesloten, q);
    return punten;
}

/** Eén ronde Chaikin-afronding; uiteinden van open lijnen blijven staan. */
export function glad(punten, gesloten, q = 0.25) {
    if (punten.length < 3 || q <= 0) return punten;
    const uit = gesloten ? [] : [punten[0]];
    const n = gesloten ? punten.length - 1 : punten.length - 1;
    for (let k = 0; k < n; k++) {
        const [x1, y1] = punten[k], [x2, y2] = punten[k + 1];
        uit.push([(1 - q) * x1 + q * x2, (1 - q) * y1 + q * y2], [q * x1 + (1 - q) * x2, q * y1 + (1 - q) * y2]);
    }
    if (gesloten) uit.push(uit[0]); else uit.push(punten[punten.length - 1]);
    return uit;
}
