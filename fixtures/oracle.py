# Oracle: entity counts per type in model space, via ezdxf. Prints JSON.
import ezdxf, json, sys, collections
out = {}
for f in sys.argv[1:]:
    d = ezdxf.readfile(f); out[f.split("/")[-1]] = dict(collections.Counter(e.dxftype() for e in d.modelspace()))
print(json.dumps(out))
