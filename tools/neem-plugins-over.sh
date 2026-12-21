#!/bin/sh
# Neemt de drie plugins ongewijzigd over in site/plugin/, met alleen de vervangingen die hun eigen build.sh ook doet
# (__VERSION__, __WIDGET_NAME__) en twee voor de demo:
#  - rws-laag: geen standaard-loketadres (de demo geeft de map loket/ naast de pagina mee);
#  - rwsdata.mjs: geen verwijzing naar de privérepo.
# Gebruik: tools/neem-plugins-over.sh <avnav-rws-data> <avnav-scalebar-double-uom-full-zoom> <avnav-autohide-nav-widget-panels>
# De drie checkouts staan op de versie die je wilt (rws-laag: VERSION in plugin/; scalebar en autohide: hun tag).
set -eu
RWS=$1; SB=$2; AH=$3
UIT=$(cd "$(dirname "$0")/.." && pwd)/site/plugin
V=$(cat "$RWS/plugin/VERSION")
SBV=$(git -C "$SB" describe --tags --exact-match)
AHV=$(git -C "$AH" describe --tags --exact-match | sed 's/^v//')
rm -rf "$UIT"; mkdir -p "$UIT/rws-laag" "$UIT/scalebar" "$UIT/autohide"
for f in plugin.mjs rwsdata.mjs plugin.css; do sed "s/__VERSION__/$V/g" "$RWS/plugin/$f" > "$UIT/rws-laag/$f"; done
sed -i "s|^    loket: 'https://[^']*',|    loket: '',|" "$UIT/rws-laag/plugin.mjs"
grep -q "^    loket: ''," "$UIT/rws-laag/plugin.mjs"
sed -i 's|^ \* Formaat: zie rwsdata/pakket.py in https://github.com/teesix/avnav-rws-data$| * Formaat: zie rwsdata/pakket.py (niet openbaar)|' "$UIT/rws-laag/rwsdata.mjs"
! grep -q 'avnav-rws-data' "$UIT/rws-laag/rwsdata.mjs" "$UIT/rws-laag/plugin.mjs"
# in de demo staan alle varianten al klaar: de zin over verwerken op de server klopt daar niet (Leno, 21-12)
sed -i 's| A new choice is made on the server first (a few minutes)</span>|</span>|' "$UIT/rws-laag/plugin.mjs"
! grep -q 'A new choice is made on the server' "$UIT/rws-laag/plugin.mjs"
cp "$RWS/LICENSE" "$UIT/rws-laag/LICENSE"
{ sed "s/__WIDGET_NAME__/ScaleBar_km_m_nm_yd/g" "$SB/src/scalebar-core.js"; printf '\nexport default async (api) => {\n    registerScaleBar(api);\n};\n'; } > "$UIT/scalebar/plugin.mjs"
cp "$SB/LICENSE" "$UIT/scalebar/LICENSE"
for f in plugin.mjs plugin.css icon.svg; do sed "s/__VERSION__/$AHV/g" "$AH/src/$f" > "$UIT/autohide/$f"; done
cp "$AH/LICENSE" "$UIT/autohide/LICENSE"
printf 'rws-laag %s (avnav-rws-data %s)\nscalebar %s (%s)\nautohide %s (%s)\n' \
  "$V" "$(git -C "$RWS" rev-parse --short HEAD)" "$SBV" "$(git -C "$SB" rev-parse --short HEAD)" "$AHV" "$(git -C "$AH" rev-parse --short HEAD)" > "$UIT/VERSIES.txt"
cat "$UIT/VERSIES.txt"
