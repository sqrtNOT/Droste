# Droste Studio

A browser editor and viewer for the Droste effect: a picture that contains itself, forever. Zoom in or out without end, choose where the copy sits, and cut the picture apart with tools that understand its layers.

![The editor showing a painting of a field that contains the same painting](docs/editor.jpg)

No build step and no runtime dependencies: WebGL 2, Canvas and plain ES modules.

## Run it

```bash
npm start
```

Then open http://localhost:5173. `npm test` runs the engine tests (Node 20 or newer).

## What it does

- **Endless zoom in both directions.** Scroll, drag the depth ruler, or press Play.
- **Frame tool.** Drag the nested copy to move it, or a corner to resize and turn it.
- **Cut and restore** with brush, slice, lasso, box, ellipse and colour wand.
- **Work across layers.** A stroke can act on whichever layer is visible under each part of it, stay on the layer where it began, or go several layers deep.
- **Escher twist.** Circling the centre carries you one or more layers in, as in Escher's *Print Gallery*.
- **Export** a PNG, a seamless video loop, or a project file you can reopen.

| Cut across layers | Escher twist |
| --- | --- |
| ![One brush stroke uncovering the canvas beneath several layers](docs/cuts.jpg) | ![The same picture twisted into a spiral](docs/twist.jpg) |

## How it works

**Nesting.** The copy is placed by a similarity `T(z) = f + az` on the complex plane. It has one fixed point, `c = f / (1 - a)`, which is where every zoom ends up. A scene point `z` has coordinates `c + (z - c) a^-k` on layer `k`.

**Drawing.** No layer is drawn as geometry. The fragment shader takes the logarithm of each pixel's position relative to `c`. In that space, going one layer deeper is a shift by `log a`, so the shader can jump straight to the layers that contain the pixel and composite them front to back. The mapping is conformal, so the right mip level is known exactly and the picture stays clean at any depth.

**Endless zoom.** The scene looks the same after scaling by `a`, so the view is folded back into one period as it moves. Coordinates stay near 1, and a test travels 3,500 layers in and back to check it.

**Twist.** Multiplying the logarithm by `1 + m log(a) / 2πi` turns one full circle into one full circle plus `m` layers. Both are symmetries of the picture, so the spiral closes without a seam.

**Cutting.** Every layer is the same picture, so there is a single mask. A brush dab is projected onto each layer it touches, and each mask pixel asks whether its layer is the visible one there, by stepping through `T` to its neighbours. Visibility is read from a snapshot taken when the stroke began, so overlapping dabs do not drill through to deeper layers.

One consequence of a shared mask is that a cut on one layer appears on all of them.

## Layout

| File | Role |
| --- | --- |
| `src/recursion.js` | Nesting transform, view, layer addressing |
| `src/mask.js` | Mask, cutting tools, undo |
| `src/renderer.js` | WebGL 2 shader and textures |
| `src/tools.js` | Pointer gestures and on-canvas guides |
| `src/files.js` | Pictures, projects, export |
| `src/demo.js` | The example picture, painted in code |
| `src/app.js` | State, controls and wiring |

The first two have no DOM dependency and are what the tests cover.

## Shortcuts

| Key | Action |
| --- | --- |
| H F B K L M O W | Move, Frame, Brush, Slice, Lasso, Box, Ellipse, Wand |
| X, or hold Alt | Swap cut and restore |
| [ and ] | Brush width |
| Space, right or middle drag | Move the view |
| Ctrl + scroll, or pinch | Zoom toward the pointer |
| P, C, 0 | Play, centre, fit |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |

## Limits

- The copy keeps the picture's proportions; perspective placement is not supported.
- Masks are stored at up to 2048 pixels on the long side, and pictures at up to 4096.
- Loops record in real time, so timing depends on the machine keeping up.
