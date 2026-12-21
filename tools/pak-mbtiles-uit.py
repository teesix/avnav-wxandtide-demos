# Pakt de tegels uit een mbtiles-bestand uit naar <uitmap>/{z}/{x}/{y}.png (of .jpg, volgens 'format'), met y omgedraaid (mbtiles telt TMS, van onder;
# OpenLayers XYZ telt van boven). Gebruik: python3 tools/pak-mbtiles-uit.py <bestand.mbtiles> <uitmap>
import os, sqlite3, sys
bron, uit = sys.argv[1], sys.argv[2]
c = sqlite3.connect(f'file:{bron}?mode=ro', uri=True)
fmt = dict(c.execute('select name, value from metadata').fetchall()).get('format', 'png')
ext, kop = {'png': ('png', b'\x89PNG'), 'jpg': ('jpg', b'\xff\xd8\xff'), 'jpeg': ('jpg', b'\xff\xd8\xff')}[fmt]
n = 0
for z, x, y, data in c.execute('select zoom_level, tile_column, tile_row, tile_data from tiles'):
    assert data[:len(kop)] == kop, (z, x, y)
    d = os.path.join(uit, str(z), str(x)); os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f'{(1 << z) - 1 - y}.{ext}'), 'wb') as f: f.write(data)
    n += 1
print(n, 'tegels in', uit)
