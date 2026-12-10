import ezdxf, os
here = os.path.dirname(os.path.abspath(__file__))
# R3-01: layer table "Hidden" is off; entity refers to "HIDDEN" (different case)
d = ezdxf.new("R2010"); d.layers.add("Hidden"); d.layers.get("Hidden").off(); m = d.modelspace()
m.add_line((0,0),(5,0),dxfattribs={"layer":"HIDDEN"}); m.add_line((0,2),(5,2),dxfattribs={"layer":"Visible"})
d.header["$INSUNITS"] = 13
d.saveas(os.path.join(here, "r4_case.dxf"))
# R3-05: identical lines with different object colours stay separate; colours kept
d = ezdxf.new("R2010"); m = d.modelspace()
m.add_line((0,0),(10,0),dxfattribs={"color":1}); m.add_line((0,0),(10,0),dxfattribs={"color":5})
m.add_line((10,0),(10,5),dxfattribs={"color":1})
d.saveas(os.path.join(here, "r4_colors.dxf"))
d = ezdxf.new("R2010"); d.modelspace().add_line((0,0),(1,0),dxfattribs={"true_color":0x00FF8000}); d.saveas(os.path.join(here, "r4_truecolor.dxf"))
