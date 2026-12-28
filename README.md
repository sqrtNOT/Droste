# Droste Studio

A browser painting tool for the Droste effect: a picture that contains itself, forever. Paint on any layer, or straight through all of them, and zoom in or out without end.

![One spiral brush stroke running through every layer of the picture](docs/editor.jpg)

**[Try it in your browser](https://sqrtnot.github.io/Droste/)**, or read [the write-up](https://sqrtnot.github.io/droste-studio.html).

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
- **Any four-cornered frame.** Drag the nested copy to move it, a corner to resize it, a side to stretch it, or the knob to turn it. Pull corners one at a time to slant it or fit it to a wall, a screen or a page seen at an angle.
- **A copy of any shape.** Round for a lens, a mirror or a plate; a polygon with 3 to 24 sides; a star; or any outline at all, by dragging its corners. Spirals work with every one.
- **Fit to a selection.** Lasso a window, a screen or anything else in the picture, and the copy lands exactly there, cut to that shape.
- **Spiral.** Circling the centre carries you one or more layers in, as in Escher's *Print Gallery*.
- **Always a Droste picture.** Whatever the frame and wherever you go, some layer covers every pixel. Paint in front of the centre thins out as you pass through it, so the larger pictures never bury the smaller ones.
- **Keyboard shortcuts for everything.** Press `?` to see them.
- **Export an endless zoom** as a video, GIF or animated WebP. Pick a shape and a size, watch the preview, press Export. The last frame leads straight back to the first.
- **Keep your work.** The last picture is restored when you come back. Export a large PNG or a project file.

| A frame pulled into perspective | The same picture as a spiral |
| --- | --- |
| ![The nested copy placed in perspective, with a handle on each corner](docs/perspective.jpg) | ![The same picture winding into itself](docs/spiral.jpg) |

A hexagon wound into a spiral, a star, and a heart drawn by hand:

![Three pictures that contain themselves: a hexagonal frame winding inward, stars turning inside stars, and hearts inside hearts](docs/shapes.webp)

An endless zoom exported from the app:

![A woman with a copper bob looks through a large magnifying glass, and in the round lens is the same picture of her, for ever](docs/endless.avif)

`examples/` has the project behind it, `greenhouse-lens.json`: an original character made with a local image model, with a round copy fitted to her lens. Beside it are three old pictures that contain themselves, redrawn in code (`scenes.js`) and nested with the app: the 1904 Droste cocoa tin that gave the effect its name, a Royal Baking Powder tin and the Stefaneschi triptych. Open any of the `.json` files in the app to take them apart.

## How it works

**Nesting.** The copy is placed by a map `H` that takes the picture's rectangle to any four corners. `H` has one fixed point `c` in the picture, which is where every zoom ends up. If the frame is a parallelogram, `H` is linear around `c`. If it is in perspective, there is still a change of coordinates, `w = (u - c) / (1 + l·(u - c))`, in which `H` is exactly `w → Aw`. Everything below happens in `w`, so layer `k` of a point is `A^-k w`, and perspective only comes back at the last step.

**Zooming.** Unless the copy has the picture's own shape, an even zoom can never line the two up. The view follows the continuous powers of `A` instead: `A = ±exp(L)`, and `t` layers deeper is `exp(tL)`. The picture deforms on the way and arrives with the edges of the copy exactly where the edges of the picture were. After each layer the view is folded back into one period, so coordinates stay near 1. A test travels 3,500 layers in and back to check it.

**No background.** Larger and larger copies cover the whole plane only if `c` lies inside the picture, so a frame dragged too far out is eased back until it does. An upright copy may share an edge with the picture, which puts `c` on that edge; the picture is then mirrored there and carries on.

**Drawing.** No layer is drawn as geometry. Each pixel finds the deepest layer it could belong to, then walks outward by multiplying by `A`, compositing back sheets, copy and front sheets as it goes. To find that layer when `A` is not a plain scaling, `flow.js` solves for an ellipse that shrinks steadily under the flow (a Lyapunov equation), and the depth of a point is how long the flow takes to carry it in from there.

**Spiral.** The scene becomes a complex plane, and the picture is reached through its logarithm, where one layer is a shift by `a`. Multiplying by `1 + m a / 2πi` turns one full circle into one full circle plus `m` layers. Both are symmetries of the picture, so the spiral closes without a seam.

**Shapes.** A shape only decides where the picture is cut, so everything above holds for all of them. The shader measures each pixel's distance to the polygon in screen pixels, which keeps edges smooth at any size, and skips that for pixels plainly inside or outside. A shape with bays can contain a point on one layer, lose it on the next and have it back on the one after, so a layer only shows where all the larger ones contain the point too. If the limit point falls outside the shape, the copy is eased toward the spot with the most room.

**Painting.** Every layer shows the same sheets, so a mark on screen has one address per layer. An across stroke is drawn at each address and clipped to the part of the picture that the copy leaves uncovered. The local derivative of the mapping gives each dab its shape, so a brush that is round on screen lands as the right ellipse on a stretched layer. One consequence is that painting on one layer changes all of them.

**Paint in front.** The sheets above the copy are in front of it on every layer, including the endless larger ones, so paint over the centre would hide everything. The app adds up how much of the picture the larger ones hide. If it is a lot, their front paint fades with depth, by an amount that depends only on how large the layer looks, so nothing jumps when the view folds.

**Exporting.** One layer of travel ends on the picture it began with, so any whole layer is a perfect loop. Frames are drawn to order, not recorded as they play, so none are dropped. WebCodecs compresses the video; the files themselves are written here: MP4, WebM, GIF (palette, dither and LZW) and animated WebP. In an MP4, playing the loop again takes almost no space, because its index points at the same frames twice.

## Layout

| File | Role |
| --- | --- |
| `src/flow.js` | Continuous powers of a matrix, and depth along them |
| `src/recursion.js` | Nesting transform, view, layer addressing |
| `src/outline.js` | Polygons, stars, tracing a selection and fitting the copy to it |
| `src/reach.js` | Which layers a mark lands on |
| `src/stroke.js` | Pointer samples to evenly spaced dabs |
| `src/pixels.js` | Flood fill and bounds |
| `src/history.js` | Undo and redo |
| `src/exporter.js` | The export window, and drawing the loop frame by frame |
| `src/video.js`, `src/gif.js`, `src/webp.js` | Writers for each kind of file, on top of `src/bytes.js` |
| `src/shortcuts.js` | The shortcut table behind the keys, the tooltips and the help sheet |
| `src/document.js` | Sheets, masks, selection, compositing |
| `src/brushes.js`, `src/painter.js` | Brush tips and strokes |
| `src/transform.js` | Moving and scaling a sheet or selection |
| `src/renderer.js` | WebGL 2 shader and textures |
| `src/tools.js` | Pointer gestures and on-canvas guides |
| `src/sheets-panel.js`, `src/color.js`, `src/ruler.js` | Panel parts |
| `src/files.js` | Pictures, projects, autosave, saving |
| `src/demo.js` | The example picture, painted in code |
| `src/app.js` | State, controls and wiring |

The first eight have no DOM dependency and are what the tests cover.

## Shortcuts

On a Mac, Ctrl is Command.

| Action | Keys |
| --- | --- |
| **Tools** | |
| Move | `H` |
| Frame | `F` |
| Brush | `B` |
| Eraser | `E` |
| Clone | `S` |
| Smudge | `R` |
| Fill | `G` |
| Pick a colour | `I` |
| Lasso | `L` |
| Box | `M` |
| Ellipse | `O` |
| Wand | `W` |
| Transform | `V` |
| Slice | `K` |
| **Edit** | |
| Undo | `Ctrl+Z` |
| Redo | `Ctrl+Shift+Z` or `Ctrl+Y` |
| Cut | `Ctrl+X` |
| Copy | `Ctrl+C` |
| Paste as a new sheet | `Ctrl+V` |
| Select all | `Ctrl+A` |
| Select nothing | `Ctrl+D` |
| Invert the selection | `Shift+I` or `Ctrl+Shift+I` |
| Fill with the colour | `Shift+G` or `Alt+Backspace` |
| Erase the selection | `Delete` or `Backspace` |
| Selection to a new sheet | `Ctrl+J` |
| Crop to the selection | `Shift+T` |
| **Brush** | |
| Brushes 1 to 8 | `1 … 8` |
| Smaller | `[` |
| Larger | `]` |
| Softer | `Shift+[` |
| Harder | `Shift+]` |
| Opacity, 10% to 100% | `Shift+1 … Shift+0` |
| Swap colours | `X` |
| One layer, across, big picture | `Q` |
| Layers deep | `Shift+Q` |
| **Sheets** | |
| Add | `Shift+N` |
| Merge down | `Ctrl+E` |
| Delete | `Shift+Delete` or `Shift+Backspace` |
| Raise | `Ctrl+]` |
| Lower | `Ctrl+[` |
| Choose the one above | `Alt+]` |
| Choose the one below | `Alt+[` |
| Rename | `F2` |
| Show or hide | `Shift+V` |
| Add or remove a mask | `Shift+M` |
| Paint on the picture or mask | `Shift+K` |
| Paint only on what is there | `Shift+L` |
| Less opaque | `;` |
| More opaque | `'` |
| Next blend mode | `Shift+B` |
| **View** | |
| Zoom in | `+` |
| Zoom out | `-` |
| One layer in | `Page Up` |
| One layer out | `Page Down` |
| Fit the picture | `0` |
| Centre on the limit point | `C` |
| Play or pause | `P` |
| Slower, or backward | `Shift+,` |
| Faster | `Shift+.` |
| Colour each layer | `Shift+C` |
| Outline the copy | `Shift+O` |
| Show the limit point | `Shift+P` |
| Scroll toward the pointer | `Shift+Z` |
| Paint or Nesting settings | `N` |
| Show or hide the panel | `\` |
| These shortcuts | `?` |
| **Nesting** | |
| Spiral on or off | `T` |
| Unwind the spiral a turn | `,` |
| Wind the spiral a turn | `.` |
| Next shape for the copy | `D` |
| Fit the copy to the selection | `Shift+D` |
| What corners do | `U` |
| Straighten the frame | `Shift+U` |
| **Move and transform** | |
| Move the view, copy or sheet | `← ↑ ↓ →` |
| The same, ten times as far | `Shift+← ↑ ↓ →` |
| Apply a transform | `Enter` |
| Cancel, or select nothing | `Esc` |
| Flip across | `Shift+X` |
| Flip down | `Shift+Y` |
| Undo the move | `Shift+R` |
| **File** | |
| New | `Alt+N` |
| Open | `Ctrl+O` |
| Add a picture | `Ctrl+Shift+O` |
| Save the project | `Ctrl+S` |
| Save a PNG | `Ctrl+Shift+S` |
| Export an endless zoom | `Ctrl+Shift+E` |
| **With the pointer** | |
| Zoom | `Scroll` |
| Move the view | `Space + drag` |
| Pick a colour while painting | `Alt + click` |
| Straight line from the last stroke | `Shift + click` |
| Set what Clone copies | `Alt + click` |
| Add to the selection | `Shift + drag` |
| Take from the selection | `Alt + drag` |
| Move one frame corner on its own | `Ctrl + drag` |
| Resize around the middle | `Alt + drag` |

## Limits

- The copy cannot be mirrored or folded over itself.
- A frame in extreme perspective is refused where the picture would run into its own horizon.
- The copy can span at most 97% of the picture either way; at 100% there would be nothing to zoom into in that direction.
- Blend modes on sheets in front of the nested copy act among those sheets, not on the copy.
- Pictures are stored at up to 3072 pixels on the long side.
