# geometry equivalence oracle: max distance between point samples of two DXFs (model space, blocks expanded)
import sys, math, ezdxf
from ezdxf import path as P
def pts(fn):
    d = ezdxf.readfile(fn); out = []
    def walk(ents):
        for e in ents:
            t = e.dxftype()
            if t == "INSERT": walk(e.virtual_entities()); continue
            if t in ("LINE","ARC","CIRCLE","LWPOLYLINE","POLYLINE"):
                p = P.make_path(e)
                vs = [(v.x, v.y) for v in p.flattening(0.001, segments=8)]
                for (x0, y0), (x1, y1) in zip(vs, vs[1:]):
                    n = max(1, int(math.hypot(x1-x0, y1-y0) / 0.005))
                    out.extend((x0 + (x1-x0)*k/n, y0 + (y1-y0)*k/n) for k in range(n))
                if vs: out.append(vs[-1])
                if t == "LINE": pass
    walk(d.modelspace())
    closed = sum(1 for e in d.modelspace() if (e.dxftype() in ("LWPOLYLINE","POLYLINE") and e.is_closed) or e.dxftype()=="CIRCLE")
    return out, closed
def dense(ps, step):
    return ps
def hd(a, b, q):
    grid = {}
    for x, y in b: grid.setdefault((int(x//q), int(y//q)), []).append((x, y))
    worst = 0
    for x, y in a:
        cx, cy = int(x//q), int(y//q); best = math.inf
        for i in (-1,0,1):
            for j in (-1,0,1):
                for u, v in grid.get((cx+i, cy+j), []):
                    best = min(best, math.hypot(x-u, y-v))
        worst = max(worst, best)
    return worst
a, ca = pts(sys.argv[1]); b, cb = pts(sys.argv[2]); q = float(sys.argv[3])
print(f"{hd(a,b,q*4):.6f} {hd(b,a,q*4):.6f} closed_in={ca} closed_out={cb} n={len(a)},{len(b)}")
