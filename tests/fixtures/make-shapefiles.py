# Writes tests/fixtures/network-shp.zip with pyshp (an independent writer): pip install pyshp
import io, zipfile, shapefile, os
UTM = 'PROJCS["WGS_1984_UTM_Zone_37N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["Central_Meridian",39.0],UNIT["Meter",1.0]]'
out = {}
def layer(name, typ, fields, rows, prj=UTM, cpg='UTF-8'):
    s, x, d = io.BytesIO(), io.BytesIO(), io.BytesIO(); w = shapefile.Writer(shp=s, shx=x, dbf=d, shapeType=typ, encoding='utf-8')
    for f in fields: w.field(*f)
    for g, r in rows:
        if typ in (shapefile.POINT,): w.point(*g)
        elif typ == shapefile.POINTZ: w.pointz(*g)
        elif typ == shapefile.POLYLINEZ: w.linez([g])
        else: w.line([g])
        w.record(*r)
    w.close(); out[name + '.shp'], out[name + '.dbf'], out[name + '.prj'], out[name + '.cpg'] = s.getvalue(), d.getvalue(), prj.encode(), cpg.encode()
X, Y = 500000.0, 2400000.0
# a main of three lines, the second drawn past the tee of a branch, a valve point and an air valve point on it
layer('water_mains', shapefile.POLYLINE, [('PIPE_ID', 'C', 20), ('DIAM_MM', 'N', 8, 0), ('MATERIAL', 'C', 20), ('LEN_M', 'N', 12, 2), ('ZONE', 'C', 8)], [
    ([[X, Y], [X + 400, Y]], ('M-1', 400, 'Ductile Iron', 400, 'A')), ([[X + 400, Y], [X + 900, Y], [X + 900, Y + 300]], ('M-2', 400, 'DI', 812, 'A')), ([[X + 900, Y + 300], [X + 1500, Y + 300]], ('M-3', 300, 'HDPE', 600, 'أ')),
    ([[X + 600, Y + 0.2], [X + 600, Y - 250]], ('B-1', 150, 'uPVC', 250, 'B'))])
layer('junctions', shapefile.POINT, [('NODE_ID', 'C', 20), ('ELEV', 'N', 10, 2)], [([X + 400, Y], ('J-1', 21.5)), ([X + 900, Y + 300], ('J-2', 30.25)), ([X + 600, Y - 250], ('J-3', 18))])
layer('reservoirs', shapefile.POINT, [('NODE_ID', 'C', 20), ('ELEV', 'N', 10, 2), ('WATER_LEV', 'N', 10, 2)], [([X, Y], ('R-1', 60, 64)), ([X + 1500, Y + 300], ('R-2', 40, 43))])
layer('air_valves', shapefile.POINT, [('NODE_ID', 'C', 20), ('ELEV', 'N', 10, 2)], [([X + 900, Y + 0.1], ('AV-1', 33))])
layer('valves', shapefile.POINT, [('NODE_ID', 'C', 20), ('ELEV', 'N', 10, 2)], [([X + 1200, Y + 300], ('V-1', 31))])
with zipfile.ZipFile(os.path.join(os.path.dirname(__file__), 'network-shp.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    for k, v in out.items(): z.writestr('gis/' + k, v)
# the first main again in degrees and with heights, without a coordinate system file
out.clear(); layer('line_z', shapefile.POLYLINEZ, [('NAME', 'C', 10), ('DIAMETER', 'N', 8, 2)], [([[39.0, 21.7, 12], [39.004, 21.7, 18], [39.008, 21.7, 9]], ('L1', 12))])
with zipfile.ZipFile(os.path.join(os.path.dirname(__file__), 'line-z-shp.zip'), 'w', zipfile.ZIP_STORED) as z:
    for k, v in out.items():
        if not k.endswith('.prj'): z.writestr(k, v)
