# Layout view (StykNowdz)

Layout view shows the scene in 3D: the camera, each layer as a card at its Distance from camera, and each 3D figure standing on its layer. It is step 3 of StykNowdz's 2D + 3D roadmap. The stage stays the camera's view; Layout view is where you look around the scene and arrange it in depth.

## Hidden for now

Layout view is hidden until it's ready: `LAYOUT_VIEW_READY` in `src/layout/layout-view.mjs` is `false`, so the Layout button leaves the stage header when the app starts and the view never opens (`hiddenLayoutView`, tested in `tests/layout-view.test.mjs`). Everything below still holds, and its tests still run. To bring it back, set the switch to `true`, update that test, and move its CHANGELOG note (kept in Unreleased) into the release that ships it.

The **Layout** toggle in the stage header (Animate) switches the stage to Layout view; **Back to stage**, the toggle again, or Escape switch back. Leaving the Animate workspace (Draw, Rig, Home) closes it.

## Switching never touches your work

Layout view lies over the stage at its place and size. The stage underneath is not hidden, resized or refitted, so when you come back its zoom, pan, selection, tool and onion skins are as you left them. Switching never edits the document, its history (undo and redo), the selection, the playhead or the active layer.

Layout view takes the pointer and the keys over it. The stage's own keys (tools, Delete, nudges) do not reach the stage from Layout view, because they would act on what you cannot see. Ctrl/Cmd shortcuts (undo, redo, save), Space (play) and the function keys still work.

`tests/layout-view.test.mjs` switches back and forth on a real editor and checks that the document, its history, the selection, the playhead and the active layer are exactly as they were.

## What you can do

| Action | How | What it changes |
| --- | --- | --- |
| Orbit | Drag empty space (or a 3D figure) | Layout view's own camera only |
| Pan | Shift-drag, or drag with the right button | Layout view's own camera only |
| Zoom | Scroll | Layout view's own camera only |
| Views | Angled (5), Camera angle (1), Side (3), Top (7) | Layout view's own camera only |
| Move a layer nearer or farther | Drag its card | The layer's Distance from camera |
| Swing and tilt the camera | Drag the camera | The camera's Swing and Tilt |
| Dolly the camera | Shift-drag the camera | The camera's Dolly |
| Make a layer active | Click its card or a 3D figure on it | The active layer, as the Layers panel does |
| Select a 3D joint | Click its dot on a 3D figure | The selection, as a click on the stage makes it |
| Pose a 3D joint | Drag its rotation rings (Shift: finer) | The figure's pose, the whole figure's in the Figure mode of the 3D rig panel |

An edit happens once, when the drag ends, with the same command the Distance panel or the camera panel uses (`setLayerParallax`, `setCameraValues`): one undo step. A pose is turned as the stage's rings turn it (`spatial-gizmo.mjs`, `setSpatialPose`), live inside the editor's drag (`beginDrag`), and becomes one undo step when you let go (`commitDrag`); Escape, leaving Layout view or a lost pointer put it back as it was (`cancelDrag`), and a press without a move edits nothing. While the drag goes on, only Layout view shows the new value. Escape, leaving Layout view or a lost pointer in the middle of a drag drops it. A locked layer, or the locked Camera layer, is not moved; Layout view says so. A drag stops playback first, so it edits the frame on show; a camera with keys is set at the playhead, as the camera panel sets it.

## How the scene is placed

`src/layout/layout-scene.mjs` (pure functions, `tests/layout-view.test.mjs`):

- Space is x right and y up, z toward the camera, in units of the camera's distance from the stage at rest (the stage's distance for its lens, `stageDistance`, in its Zoom). The stage is the plane z = 0; the camera at rest stands 1 in front of it.
- A layer at Distance `d` (its parallax response `1 / d`, `src/layer-distance.mjs`) is the plane z = 1 − d. Its card is its artwork scaled by `d` about the point that keeps it where the camera sees it, so the camera at rest sees every card exactly where the stage draws that layer, parallax included (`styk_eval::parallax::resolve`). A layer without Distance is on the stage. The sky (response 0) is infinitely far: its card stands at Distance 20, centred on the camera.
- A card shows 1.5 times what the camera sees of its layer at rest, so you see what lies just outside the shot.
- The camera circles the centre of its view on the stage by its Swing and Tilt, as the 3D Nowdz viewport's camera circles its target by yaw and pitch (`cameraFrame` in `src/modeler/viewport.mjs`), and stands `1 / push` from it (Dolly). Its pyramid ends on what it sees on the stage.
- A 3D figure stands at its root on its layer's card, as big as the card scales it. It faces the way the camera at rest looks: a Swing moves the camera, not the figure.
- A 3D figure's joints are its bones' origins (the stage's geometry, `spatialFrame.origin`) shown as the stage shows the figure (`figureScreen`), turned as its picture is (`turnVector`, the engine's `Swing::turn` with no camera rotation, in the pictures' 5° steps) and laid on the picture (`jointPlaces`). The selected joint's rings are the stage's, turned the same way (`createSpatialGizmo` with a `view`).

Cards are flat planes that face the camera at rest. The stage draws a swung camera's layers as cards that keep facing it (docs/camera-motion.md, Swing and Tilt), so a swung camera's view in Layout view differs slightly from the stage's at the card edges.

## Pictures

Each card and each figure is a picture the engine draws on its preview worker with the CPU rasterizer (`src/layout/layout-pictures.mjs`, operation `layout-picture`), the way the fill's composite is drawn, so Layout view works on every graphics setup:

- A layer's card is `ExportFrames::layout_composite` with the layer: the layer's artwork as the composite draws it (no background, effects or camera), without 3D figures. Hidden layers are left out.
- A 3D figure is drawn alone, turned to Layout view's angle (`styk_eval::layout::turn`, the same turn as a camera Swing, `Swing::turn`, through `styk_eval::geometry::build_turned`), and shown as a billboard facing Layout view's camera. It turns in 5° steps, so orbiting asks for a picture every 5°, not every pixel.

Pictures are at most 1,024 pixels on their longer side. One is drawn at a time, newest wish first; until a slot's picture for the frame on show comes, its last one stands in. Pictures are kept only for what is on show and all go when Layout view closes. Drawing them reads the document and changes nothing (`engine/crates/styk-engine/tests/layout.rs`).

## Not yet

- Joints and rings ignore a 3D figure's own perspective (the 3D rig panel's Perspective): with a strong one, they sit slightly off the picture.
- Posing by dragging a joint (IK) is the stage's; Layout view turns joints with their rings.
- A 3D figure turns about its root, and parts joined to it are drawn on its layer's card.
- Effects are not drawn in Layout view.
