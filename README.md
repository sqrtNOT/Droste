# Droste Studio

A browser painting tool for the Droste effect: a picture that contains itself, forever. Paint on any layer, or straight through all of them, and zoom in or out without end.

![One spiral brush stroke running through every layer of a twisted picture](docs/editor.jpg)

No build step and no runtime dependencies: WebGL 2, Canvas and plain ES modules.

## Run it

```bash
npm start
```

Then open http://localhost:5173. `npm test` runs the engine tests (Node 20 or newer).

## What it does

- **Endless zoom in both directions.** Scroll, drag the depth ruler, or press Play.
- **Paint** with eight brushes (round, soft, ink, pencil, bristle, marker, spray, leaves), pen pressure, smoothing and full control of the tip. Erase, clone, smudge, fill and pick colours.
- **Sheets.** Stack them with opacity, blend modes and masks. The nested copy is one of the sheets, so anything above it sits in front of the picture inside the picture.
- **Work across layers.** A stroke can stay on the layer where it began, follow whichever layer is under the brush, or treat everything as one big picture. Strokes toward the centre shrink with the layers they cross.
- **Select and transform.** Lasso, box, ellipse and colour wand, then move, scale, turn or flip.
- **Frame tool.** Drag the nested copy to move it, a corner to resize it, a side to stretch it, or the knob to turn it.
- **Escher twist.** Circling the centre carries you one or more layers in, as in Escher's *Print Gallery*.
- **Keep your work.** The last picture is restored when you come back. Export a PNG, a seamless video loop, or a project file.

| A stretched copy, edge to edge | The same picture, twisted |
| --- | --- |
| ![Coloured blocks repeating into a corner, each copy wider than it is tall](docs/stretched.jpg) | ![The same blocks bent into a spiral](docs/twist.jpg) |

## How it works

**Nesting.** The copy is placed by `T(z) = f + Az`, where `A` shrinks, stretches and turns. It has one fixed point `c`, which is where every zoom ends up. A scene point `z` has coordinates `c + A^-k (z - c)` on layer `k`.

**Zooming a stretched copy.** If the copy is wider or taller than the picture, an even zoom can never line the two up. The view follows the continuous powers of `A` instead: `A = ±exp(L)`, and `t` layers deeper is `exp(tL)`. The picture stretches on the way and arrives with the edges of the copy exactly where the edges of the picture were. After each layer the view is folded back into one period, so coordinates stay near 1. A test travels 3,500 layers in and back to check it.

**Drawing.** No layer is drawn as geometry. Each pixel finds the deepest layer it could belong to, then walks outward by multiplying by `A`, compositing back sheets, copy and front sheets as it goes. To find that layer when `A` is not a plain scaling, `flow.js` solves for an ellipse that shrinks steadily under the flow (a Lyapunov equation), and the depth of a point is how long the flow takes to carry it in from there.

**Twist.** The scene becomes a complex plane, and the picture is reached through its logarithm, where one layer is a shift by `a`. Multiplying by `1 + m a / 2πi` turns one full circle into one full circle plus `m` layers. Both are symmetries of the picture, so the spiral closes without a seam.

**Painting.** Every layer shows the same sheets, so a mark on screen has one address per layer. An across stroke is drawn at each address and clipped to the part of the picture that the copy leaves uncovered. The local derivative of the mapping gives each dab its shape, so a brush that is round on screen lands as the right ellipse on a stretched layer.

One consequence is that painting on one layer changes all of them.

## Layout

| File | Role |
| --- | --- |
| `src/flow.js` | Continuous powers of a matrix, and depth along them |
| `src/recursion.js` | Nesting transform, view, layer addressing |
| `src/reach.js` | Which layers a mark lands on |
| `src/stroke.js` | Pointer samples to evenly spaced dabs |
| `src/pixels.js` | Flood fill and bounds |
| `src/history.js` | Undo and redo |
| `src/document.js` | Sheets, masks, selection, compositing |
| `src/brushes.js`, `src/painter.js` | Brush tips and strokes |
| `src/transform.js` | Moving and scaling a sheet or selection |
| `src/renderer.js` | WebGL 2 shader and textures |
| `src/tools.js` | Pointer gestures and on-canvas guides |
| `src/sheets-panel.js`, `src/color.js`, `src/ruler.js` | Panel parts |
| `src/files.js` | Pictures, projects, autosave, export |
| `src/demo.js` | The example picture, painted in code |
| `src/app.js` | State, controls and wiring |

The first six have no DOM dependency and are what the tests cover.

## Shortcuts

| Key | Action |
| --- | --- |
| B E S R G I | Brush, Eraser, Clone, Smudge, Fill, Pick |
| L M O W | Lasso, Box, Ellipse, Wand |
| V K F H | Transform, Slice, Frame, Move |
| [ and ] | Brush size |
| Alt + click | Pick a colour, or set the clone source |
| Shift + click | Straight line from the last stroke |
| X | Swap colours |
| Ctrl+A, Ctrl+D, Ctrl+Shift+I | Select all, none, inverse |
| Ctrl+J, Ctrl+E | Selection to a new sheet, merge down |
| Space, right or middle drag | Move the view |
| Ctrl + scroll, or pinch | Zoom toward the pointer |
| P, C, 0 | Play, centre, fit |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
| Ctrl+S | Save the project |

## Limits

- The copy can be stretched and turned, but not slanted, mirrored or put in perspective.
- It can span at most 97% of the picture either way; at 100% there would be nothing to zoom into in that direction.
- Blend modes on sheets in front of the nested copy act among those sheets, not on the copy.
- Pictures are stored at up to 3072 pixels on the long side.
- Loops record in real time, so timing depends on the machine keeping up.
