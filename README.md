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

## Cleaned copy (free)

After a file is checked, the page can write a cleaned ASCII DXF (R12) copy (`repair.js`): per layer and colour, it flattens to Z = 0, expands blocks, removes exact and fully overlapping duplicate straight lines, joins line ends within a gap tolerance where exactly two ends meet, and closes such loops. Objects on hidden or frozen layers are left out; text, hatches, splines, images and 3D objects are listed instead of copied; stretched arcs/circles, tilted objects and true colours are reported and left unchanged. The original units are shown because R12 has no unit field. Results are compared with the originals using ezdxf in `test_repair.mjs` (`PY=<python with ezdxf> node test_repair.mjs`).

## Limits
This is a limited DXF diagnostic, not a complete CAD geometry parser. It checks selected model-space entity records and does not expand block references or reconstruct all curved and 3D geometry. Duplicate-line checks cover supported straight LINE entities; gap and short-segment checks cover supported polyline geometry. Other overlapping paths, disconnected shapes and import problems may not be detected.

Coordinate bounds may differ from the actual drawing size, particularly for curves, block references and unsupported geometry.

- Read-only. The file is processed in your browser, is not uploaded and is not changed.
- ASCII DXF only; binary DXF and DWG are detected and reported, not analyzed.
- It reports common causes; it does not guarantee that a file will cut correctly. Always preview in your laser software.
- Not affiliated with LightBurn Software or Autodesk.

## Many files at once

This free pre-check works on one file at a time. For a folder of drawings, see the [batch-cleaning workflow guide](https://bsw1223good.github.io/dxf-precheck/batch-clean-dxf-files.html).

[DXF Batch Clean](https://bswizzle0.gumroad.com/l/zjoudr?utm_source=github&utm_medium=readme&utm_campaign=dxf_precheck) is a separate paid offline utility by the same author that processes multiple DXF files and returns cleaned drawings with a consolidated CSV report. No subscription or file uploads are required.

The pre-check itself remains free and open source.

## Development
`node test.mjs` — tests use DXF files built with [ezdxf](https://github.com/mozman/ezdxf) (`fixtures/gen.py`).
Optional usage statistics are off unless the visitor allows them (see the page footer).

MIT License.
