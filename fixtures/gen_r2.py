# fixtures for the GPT R1 regression tests (run with a Python that has ezdxf)
import ezdxf, os
here = os.path.dirname(os.path.abspath(__file__))
def save(d, n): d.saveas(os.path.join(here, n))
# F02: identical rectangles on CUT and ENGRAVE layers must both stay
d = ezdxf.new("R2010"); m = d.modelspace(); d.layers.add("CUT", color=1); d.layers.add("ENGRAVE", color=5)
for lay in ("CUT", "ENGRAVE"): m.add_lwpolyline([(0,0),(10,0),(10,5),(0,5)], close=True, dxfattribs={"layer": lay})
m.add_line((20,0),(30,0), dxfattribs={"layer":"CUT"}); m.add_line((20,0),(30,0), dxfattribs={"layer":"ENGRAVE"})
save(d, "r2_layers.dxf")
# F01: circle in a non-uniformly scaled block -> reject
d = ezdxf.new("R2010"); b = d.blocks.new("C"); b.add_circle((0,0),1); d.modelspace().add_blockref("C",(0,0),dxfattribs={"xscale":2,"yscale":1}); save(d, "r2_nonuniform.dxf")
# F03: arc with extrusion (0,0,-1)
d = ezdxf.new("R2010"); d.modelspace().add_arc((5,2),3,10,120,dxfattribs={"extrusion":(0,0,-1)}); d.modelspace().add_circle((-4,1),1,dxfattribs={"extrusion":(0,0,-1)}); save(d, "r2_ocs.dxf")
# F03: tilted extrusion -> reject
d = ezdxf.new("R2010"); d.modelspace().add_circle((0,0),1,dxfattribs={"extrusion":(0,1,1)}); save(d, "r2_tilted.dxf")
# F05: parallel line 0.02 apart (tolerance 0.01) must stay; F06: three lines meeting at one point must not be chained
d = ezdxf.new("R2010"); m = d.modelspace()
m.add_line((0,0),(10,0)); m.add_line((0,0.02),(10,0.02))
m.add_line((20,0),(25,5)); m.add_line((25,5),(30,0)); m.add_line((25,5),(25,10))
save(d, "r2_near.dxf")
# F07: layer names that collide after ASCII-safe renaming
d = ezdxf.new("R2010"); m = d.modelspace(); d.layers.add("Ébauche"); d.layers.add("_bauche")
m.add_line((0,0),(1,0),dxfattribs={"layer":"Ébauche"}); m.add_line((0,1),(1,1),dxfattribs={"layer":"_bauche"}); d.saveas(os.path.join(here,"r2_names.dxf"), encoding="utf-8")
