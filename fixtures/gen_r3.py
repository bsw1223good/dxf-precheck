import ezdxf, os
here = os.path.dirname(os.path.abspath(__file__))
# R2-01: hidden (off) and frozen layers must not become cut paths
d = ezdxf.new("R2010"); m = d.modelspace()
d.layers.add("OFF"); d.layers.get("OFF").off(); d.layers.add("FROZEN"); d.layers.get("FROZEN").freeze(); d.layers.add("CUT")
m.add_line((0,0),(5,0),dxfattribs={"layer":"OFF"}); m.add_circle((0,0),1,dxfattribs={"layer":"FROZEN"}); m.add_line((0,5),(5,5),dxfattribs={"layer":"CUT"})
d.header["$INSUNITS"] = 4
d.saveas(os.path.join(here, "r3_hidden.dxf"))
# R2-02: two parallel lines 0.005 apart (default gap tolerance 0.01) both stay
# R2-03: one-sided match: end A has only B nearby, but B also has C nearby -> no join
# R2-04: arc end 0.005 from a line end -> not bridged (arcs are never bent)
d = ezdxf.new("R2010"); m = d.modelspace()
m.add_line((0,0),(10,0)); m.add_line((0,0.005),(10,0.005))
m.add_line((20,0),(25,0)); m.add_line((25.006,0),(30,0)); m.add_line((25.003,0.008),(25.003,5))
m.add_arc((40,0),5,0,90); m.add_line((45.005,0),(50,0))
d.saveas(os.path.join(here, "r3_precision.dxf"))
