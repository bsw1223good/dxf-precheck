# DXF pre-check for laser cutting

Free, read-only check of a DXF file **before** you import it into LightBurn or other laser software.
Open it in the browser: https://bsw1223good.github.io/dxf-precheck/

Typical symptoms it helps explain: the DXF imports but nothing shows up, lines look invisible, parts are missing, shapes are cut twice, fills or offsets do not work.

## What it checks
- Binary DXF and DWG files (many laser programs read only ASCII DXF)
- Empty model space (geometry may be in an unreferenced block or a paper-space layout)
- Risky or unsupported objects: 3D solids, regions, bodies, surfaces, meshes, proxy objects, images, OLE objects, wipeouts, text, block references, hatches, dimensions, splines
- Turned-off and frozen layers that still hold objects
- Gray indexed CAD colors (8, 9, 250–255) that can be hard to see
- Non-zero Z coordinates, missing units, drawings far from the origin, zero size
- Potential duplicate straight lines, open polylines that almost close, very short straight segments (0.01 drawing units)

## Limits
This is a limited DXF diagnostic, not a complete CAD geometry parser. It checks selected model-space entity records and does not expand block references or reconstruct all curved and 3D geometry. Duplicate-line checks cover supported straight LINE entities; gap and short-segment checks cover supported polyline geometry. Other overlapping paths, disconnected shapes and import problems may not be detected.

Coordinate bounds may differ from the actual drawing size, particularly for curves, block references and unsupported geometry.

- Read-only. The file is processed in your browser, is not uploaded and is not changed.
- ASCII DXF only; binary DXF and DWG are detected and reported, not analyzed.
- It reports common causes; it does not guarantee that a file will cut correctly. Always preview in your laser software.
- Not affiliated with LightBurn Software or Autodesk.

## Development
`node test.mjs` — tests use DXF files built with [ezdxf](https://github.com/mozman/ezdxf) (`fixtures/gen.py`).
Optional usage statistics are off unless the visitor allows them (see the page footer).

MIT License.
