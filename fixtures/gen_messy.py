import ezdxf, sys
d = ezdxf.new("R2010"); d.header["$INSUNITS"] = 4; m = d.modelspace()
# square with 0.005 gaps drawn as 4 separate lines + duplicate + overlapping partial line
m.add_line((0,0),(10,0)); m.add_line((10.005,0),(10,10)); m.add_line((10,10.004),(0,10)); m.add_line((0,10),(0,0.003))
m.add_line((10,0),(0,0)); m.add_line((2,0),(5,0))
# polyline with negative bulge, open with 0.006 gap
m.add_lwpolyline([(20,0,0),(30,0,-0.5),(30,10,0),(20,10,0),(20,0.006,0)], format="xyb")
# block with rotation, scale, mirror
b = d.blocks.new("TAB"); b.add_lwpolyline([(0,0),(4,0),(4,2),(0,2)], close=True); b.add_arc((2,1),1,0,180)
m.add_blockref("TAB",(40,0),dxfattribs={"rotation":30,"xscale":2,"yscale":2})
m.add_blockref("TAB",(60,0),dxfattribs={"xscale":-1})
m.add_text("hello", dxfattribs={"insert":(0,20)})
d.saveas(sys.argv[1])
