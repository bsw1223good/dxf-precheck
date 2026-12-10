import ezdxf, os
here = os.path.dirname(os.path.abspath(__file__))
d = ezdxf.new("R2010"); d.layers.add("PARENT", color=1); d.layers.add("CHILD", color=5)
b = d.blocks.new("B"); b.add_line((0,0),(1,0),dxfattribs={"layer":"CHILD","color":0})  # BYBLOCK child on another layer
d.modelspace().add_blockref("B",(0,0),dxfattribs={"layer":"PARENT"})  # INSERT is BYLAYER (red)
d.saveas(os.path.join(here, "r5_byblock.dxf"))
d = ezdxf.new("R2010"); d.layers.add("RGB"); d.layers.get("RGB").rgb = (255,128,0); d.modelspace().add_line((0,0),(1,0),dxfattribs={"layer":"RGB"}); d.saveas(os.path.join(here, "r5_layer_rgb.dxf"))
