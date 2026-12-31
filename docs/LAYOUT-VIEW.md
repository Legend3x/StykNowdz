# Layout view (StykNowdz)

Layout view shows the scene in 3D: the camera, each layer as a card at its Distance from camera, and each 3D figure standing on its layer. It is step 3 of StykNowdz's 2D + 3D roadmap. The stage stays the camera's view; Layout view is where you look around the scene and arrange it in depth.

## Shown or hidden

`LAYOUT_VIEW_READY` in `src/layout/layout-view.mjs` says whether Layout view is offered. It was `false` for 1.7.3 (the Layout button left the stage header and the view never opened, `hiddenLayoutView`); it is `true` from the release after it, the 3D scene roadmap done. To hide it again, set it to `false`, update the test in `tests/layout-view.test.mjs` that states it, and take its CHANGELOG notes out of the release.

The **Layout** toggle in the stage header (Animate) switches the stage to Layout view; **Back to stage**, the toggle again, or Escape switch back. Leaving the Animate workspace (Draw, Rig, Home) closes it.

## Switching never touches your work

Layout view lies over the stage at its place and size. The stage underneath is not hidden, resized or refitted, so when you come back its zoom, pan, selection, tool and onion skins are as you left them. Switching never edits the document, its history (undo and redo), the selection, the playhead or the active layer.

Layout view takes the pointer and the keys over it. The stage's own keys (tools, Delete, nudges) do not reach the stage from Layout view, because they would act on what you cannot see. Ctrl/Cmd shortcuts (undo, redo, save), Space (play) and the function keys still work.

`tests/layout-view.test.mjs` switches back and forth on a real editor and checks that the document, its history, the selection, the playhead and the active layer are exactly as they were.

## What you can do

The mouse works as in 3D Nowdz: the right or middle button, or Alt with the left, moves Layout view's own camera; the left button alone picks and drags what it is over, and does nothing over empty space.

| Action | How | What it changes |
| --- | --- | --- |
| Orbit | Right-drag, middle-drag or Alt-drag | Layout view's own camera (the scene camera too with Lock camera to view) |
| Pan | Shift + right-drag (or middle, or Alt): what is under the pointer stays under it | The same |
| Zoom | Scroll: toward what is under the pointer, or away from it | The same |
| Go to the selected 3D figure | . (or . on the number pad) | Layout view's own camera only |
| Views | Camera (0), Angled (5), Camera angle (1), Side (3), Top (7) | Layout view's own camera only |
| Camera to view | Ctrl+Alt+0, or the toolbar | The camera, keyed at the playhead |
| Lock camera to view | The toolbar | Nothing by itself: moving Layout view's camera then moves the scene camera |
| Move a layer nearer or farther | Drag its card | The layer's Distance from camera |
| Swing and tilt the camera | Drag the camera | The camera's Swing and Tilt, keyed at the playhead |
| Dolly the camera | Shift-drag the camera | The camera's Dolly, keyed at the playhead |
| Slide the camera | Drag the edge of its frame | The camera's position, keyed at the playhead |
| Select the camera | Click it | What G and R act on, until a figure or joint is clicked; the camera shows bolder |
| Move the camera anywhere | G, then the pointer; X, Y or Z keeps to an axis (Y: nearer and farther); click or Enter keys it, right-click or Escape puts it back | Where its view is centred, its Swing, Tilt and Dolly, keyed at the playhead |
| Aim the camera | R, then the pointer (it turns where it stands: across turns it right and left, up and down tilts it); Z keeps to right and left, X to up and down, Y rolls it | The same, and its rotation with Y |
| Draw a path for the camera | **Draw path**, then drag over the scene (from the Side view it can rise and drop) | A Path move from the playhead on, or the way of the one the camera is on there |
| Change the path | Drag a point, or click it and press G; Ctrl+click the line adds a point; Delete removes the clicked point, or the whole path when its line is clicked | The path's points |
| Make a layer active | Click its card or a 3D figure on it | The active layer, as the Layers panel does |
| Select a 3D figure | Click it (it is picked before the cards behind it) | The selection, as a click on the stage makes it; an orange box shows it |
| Move a 3D figure | G, then the pointer; X, Y or Z keeps to an axis (Y: nearer and farther); click or Enter places it, right-click or Escape puts it back | Its place, size and depth from its layer, keyed at the playhead |
| Turn a 3D figure | R, then the pointer round it (about Z, up, unless X or Y is pressed); Ctrl: 5° steps | Its whole-figure turn, keyed at the playhead |
| Size a 3D figure | S, then the pointer away from or toward it (Shift: finer, Ctrl: tenths) | Its size, keyed at the playhead |
| Select a 3D joint | Click its dot on a 3D figure | The selection, as a click on the stage makes it |
| Drag a 3D joint | Drag its dot, or the ring at a bone's free end (a hand, the head); Ctrl stretches the bone; the hips move the whole figure | The pose of the bone it hangs from, or of its limb |
| Turn a 3D joint | Drag its rotation rings (Shift: finer) | The figure's pose, the whole figure's in the Figure mode of the 3D rig panel |

An edit happens once, when the drag ends, with the same command the Distance panel or the camera panel uses (`setLayerParallax`, `setCameraValues`): one undo step. A camera edit keys the playhead (`keyCamera` in `layout-session.mjs`): on a layer timeline without Auto key, the Camera row first gets a key at the playhead holding the camera as it is there (`sheetInsertKey`), in the same step (`movieclipBatch`), so a move at another frame animates the camera instead of changing the key that holds it; with Auto key on, `setCameraValues` keys the playhead by itself. A new key eases as Blender's do (`CAMERA_EASING`, Auto: its auto-clamped Bézier), and so does the span into it when that key held still (Constant, as a new project's camera starts), so the camera glides between its keys; a key already at the playhead keeps its easing. A note says "Camera keyed at frame N". A pose is turned as the stage's rings turn it (`spatial-gizmo.mjs`, `setSpatialPose`), live inside the editor's drag (`beginDrag`), and becomes one undo step when you let go (`commitDrag`); Escape, leaving Layout view or a lost pointer put it back as it was (`cancelDrag`), and a press without a move edits nothing. While the drag goes on, only Layout view shows the new value. Escape, leaving Layout view or a lost pointer in the middle of a drag drops it. A locked layer, or the locked Camera layer, is not moved; Layout view says so. A drag stops playback first, so it edits the frame on show; a camera with keys is set at the playhead, as the camera panel sets it.

## Placing 3D figures

After Blender's transform modes (`transform_mode_translate.cc`, `_rotate.cc`, `_resize.cc` in its source), in `src/layout/layout-transform.mjs` (pure functions) and `layout-session.mjs` (the edit), tested in `tests/layout-view.test.mjs`:

- Click a 3D figure to select it, then press **G** (move), **R** (turn) or **S** (size) with the pointer over the view. Only Layout view shows the change while the pointer moves (`previewPoint`); a click or Enter places it, a right-click, Escape or leaving Layout view puts it back. While it goes on, every other key waits (an undo would pull the frame from under it). Shift goes a tenth as far; Ctrl snaps turns to 5° and sizes to tenths.
- Axes are Blender's: **X** to the right, **Y** away from the camera at rest (nearer and farther), **Z** up. Pressing one keeps the move or turn to it; pressing it again frees it. A free move goes across the view, so from the side it changes depth too. Along an axis, the figure follows the pointer along the axis as it shows on screen; an axis seen end on (Y from the camera's angle) goes along with the pointer going up and back with it going down. A turn follows the pointer round the figure's root bone when its axis points at the eye, and the pointer going across when the axis lies across the view. A size is how far the pointer is from the figure's root, against where it started.
- **Depth.** A figure can stand nearer to or farther from the camera than its layer: its depth (`_stykDepth` on the pose, in Distance, ±16, 0 on its layer). On the stage it then moves with the camera, and grows with a push-in, as a layer at its own Distance would, from its layer's reference (`styk_eval::parallax::resolve`, `deepened`; baked into Pivot exports alike), and a figure joined to it goes with it. Layout view places it as a card at that Distance would be. It tweens between keys as the figure's place does. Moving a figure nearer or farther keeps where it is and how big it is in the scene, as in Blender (`placement`): its root on the stage and its size are worked out again for its new Distance, so seen through the camera it comes nearer and grows.
- **The edit** is one undo step keyed at the playhead on the figure's layer (`keyedEdit`): on a layer timeline without Auto key the layer first gets a key there holding everything as it is (`sheetInsertKey`), then a move or size is `scaleSelection` about its root, `moveSelection` and `setPoseProperty('figure_depth')`, and a turn is `setSpatialPose` of its root 3D bone with `wholeFigure` (as the 3D rig panel's Rotate figure), the pose worked out from two vectors across the axis in the bone's parent's space (`turnedPose`). A layer key's easing stays as it is: it is the layer's other figures' too. A note says "Figure keyed at frame N". The figure shows where it went until the engine's pose of it there comes. A figure on a locked layer is not placed, and one without 3D bones is not turned; Layout view says so.

## Moving the view

Layout view's camera circles a point ahead of it, as Blender's does. A zoom toward that point slows to nothing beside it, however far off the things to look at are, so the zoom goes elsewhere (`src/layout/layout-navigate.mjs`), as Blender's with Zoom to mouse position and Auto depth on:

- **Zoom** finds the place under the pointer (`surfaceUnder`: the faces of the 3D figures' posed meshes that are drawn, and the pictures of layers and figures where they show something) and goes a share of the way to it (`zoomed`), so that place stays under the pointer. The view then circles a point as deep as that place. A step is never smaller than it is .1 Layout units off, so the zoom goes on through a leaf or a wall to what is behind it; nor more than half as big again as the last (`GATHER`), so when the pointer slips from a character close by onto the sky the view gathers speed instead of leaping there. The wheel is read once a frame. Over nothing, it goes toward the point the view circles, then flies on.
- **Pan** moves at the pace of the place under the pointer when it began (`gripDepth`), at most twice as far off as the point the view circles.
- **.** looks at the selected 3D figure, all of it in sight, from the angle the view has (`look`).
- **Lock camera to view**: the zoom goes straight ahead, so scrolling does not slide the shot sideways; close to the point the camera circles, it takes that point along.

## Camera preview

A picture in the bottom right corner of what the scene camera sees, at the frame on show, in playback too, so a character can be posed from any side while watching the shot. **Camera preview** in the bar turns it on and off (`layoutCameraPreview` in the settings, on at first). It hides while Layout view looks through the camera, which shows the same. It is the engine's camera monitor (`engine-previews.mjs` `EngineCameraMonitor`, drawn on its own thread, by the app's paint through `paintPreview`), so shadows, effects and flat layers are as an export has them; while things move it may be a frame or two late (`behind`). While a drag moves the camera, before the document has the move, it is drawn through that camera (`drawLive`). The camera inspector's own monitor shows a copy of it meanwhile, as the engine keeps one monitor picture.

## Picking joints

Joints of a character often share a place: at the waist start the spine and every plate of a skirt, at the chest the neck and both shoulders. A click there takes the bone the body goes on by, or where it parts into limbs the one they hang from; a little off the place's centre, the bone that runs that way; clicked again (after the double-click time), the next that shares the place (`canvas-interactions.mjs` `jointChoices`, on the stage too). The joint under the pointer shows its name. A joint next to the selected one's rings is taken rather than the rings.

## Dragging joints

A joint is dragged by its dot from any angle, as the stage's handles are (`layout-session.mjs` `beginJoint`, `moveJoint`): the bone it hangs from turns so its place follows the pointer in the plane facing the view, as far from the eye as it was, and a hand or foot with IK takes its limb along. A bone no other goes on from has a small ring at its end to drag it by (`freeEnds`). The root, and what hangs straight from it, moves the whole figure, as G does. The edit is the stage's own `poseJoint`, with `view` (`[yaw, pitch]`): the engine then works the drag out as seen from there (`styk-edit` `Editor::look_from`, `Context::seen`) instead of from the scene camera, and takes the point turned about the figure's root, before any perspective. One drag is one undo step; the dragged joint is selected after it. A selected joint keeps its rings, and its own dot in their middle is dragged. As on the stage, the bones of a glow and a light have no dots, and detailed and face controls only when they are shown. Tested in `styk-edit` `spatial.rs` (`joints_are_dragged_as_layout_view_sees_them`) and `tests/layout-view.test.mjs`.

## Animating the camera

After Blender's 3D viewport (`ED_view3d_from_object`, `ED_view3d_to_object`, `ED_view3d_camera_lock_sync` in its source), with the scene camera always looking at a point on the stage (`layout-scene.mjs`, tested in `tests/layout-view.test.mjs`):

- **Camera (0)** looks through the scene camera (`viewThrough`): Layout view's camera on its eye, along its view, with a field of view that shows the camera's whole frame and a little room round it (`THROUGH_MARGIN`); what lies outside the frame is dimmed. The view turns with the camera's own rotation (`roll`), and shows its moves (a Follow, a Shake, a path: `seenCamera`), so it is the shot the preview and an export have; a camera turned by its rotation swings along its own turned axes, as the engine's does (`placeCamera`, undone in `turnsOf`). Leaving the camera's view, Layout view stands level again. While Layout view looks through the camera it follows it (`follow`: the playhead moved, an undo, a drag of the camera); moving Layout view's camera on its own, or another view, leaves it.
- **Camera to view (Ctrl+Alt+0)** puts the camera exactly where Layout view's camera is, looking the same way (`cameraFromView`, `cameraPlaced`, below): its Swing and Tilt from the view's angles, its centre at the point the view circles, its Dolly from how far it stands off; its Zoom, Lens and rotation stay. It can stand anywhere, in the middle of a world and past the stage's canvas too. Tilt is held to ±90°. It then looks through the camera.
- **Lock camera to view** (a toggle) looks through the camera, and an orbit, a pan or a zoom then moves the camera with it: one drag of the camera (`beginNavigate`), shown live, keyed when the pointer lets go (a zoom with the wheel once the wheel has been still for 350 ms); Escape drops it. The view stays on the camera, so past a limit it stops there. Another view turns the lock off; a locked Camera layer refuses it.
- **Sliding the frame**: a drag that starts on the edge of the camera's frame moves the centre of its view over the stage by the stage points under the pointer (`stagePointAt`, `cameraSlide`), seen from where Layout view's camera was when the drag began, so looking through the camera the frame stays put and the stage slides under it.
- **The camera path**: a dotted line through where the camera's eye is at each tick, with a diamond on each of its keys. The engine samples the camera's whole shot per tick as a trail (`styk-edit` `trails.rs`, target `{kind: 'shot'}`: rows of tick, x, y, flags, Zoom, rotation, Dolly, Lens, Swing, Tilt and the depth of the point a follow in 3D circles, `_stykFocus`), a few milliseconds a frame until it is whole, at most 600 ticks (`MotionTrails` in `src/motion-path.mjs`), so a follow shows on it.

## A path for the camera

After Blender's Follow Path (`src/layout/layout-path.mjs`, no DOM; `src/camera-path.mjs`, the curve; tested in `tests/camera-path.test.mjs` and `tests/layout-view.test.mjs`). What a path stores and how the engine rides it is in docs/camera-motion.md, "Path".

- **Draw path** (the toolbar, or Path in Camera → Motion) makes the next drag a path. It is drawn on the plane level with the camera's eye (`pathPlane`), as a dolly's track lies; with Layout view's camera within 10° of level, from the side, on the plane facing the view, so it can rise and drop. The stroke is evened out and kept as the few points it bends at (`drawnPath`, at most 24). It runs from the playhead to the end of the animation; drawn while the camera is on a path, it gives that one the new way and keeps its timing and what it looks at.
- The path shows in green with its points, the first ringed; the camera's own dotted path runs along it. A point dragged stays on the plane it is on; **G** moves it anywhere, X, Y or Z along an axis. Each change is one undo step.
- **On a path the camera's keys do nothing**, so Layout view shows the camera where the engine has it (the shot, `seenCamera`), refuses to move it by hand (`refused`: 'riding') and says why, and leaves its keys off its dotted path there.

## Cards

A layer's card is its artwork at its Distance, with a border you can pick and drag. A layer that holds only 3D figures has no artwork for one (`bare`): its border would be an empty frame that follows the camera's view, so it is not drawn. Its Distance is in the Distance panel, and G then Y moves a figure nearer or farther. A layer with nothing on it yet keeps its border.

## Moving the camera freely

As Blender's G and R on a camera (`layout-scene.mjs` `cameraPlaced`, `cameraMovedBy`, `cameraAimedBy`; `layout-session.mjs` `selectCamera`, `beginCameraTransform`; tested in `tests/layout-view.test.mjs`):

- Click the camera to select it, then **G** moves it anywhere in 3D with the pointer (the same transform a figure's move is, `updateTransform`, about its eye), looking the same way; **R** turns it where it stands to look elsewhere: the pointer across turns it right and left, up and down tilts it, and Y rolls it (its rotation). X, Y or Z keeps to one way, Shift goes finer; a click or Enter keys it at the playhead (`keyCamera`), a right-click, Escape or leaving Layout view puts it back. S does nothing to the camera.
- **What it stores.** The camera looks at a point, the centre of its view, which its Swing and Tilt circle and its Dolly stands it off from. That point is the one Layout view's camera circles, or as far ahead as the camera looked before (G and R). When it is on the stage, only `x`, `y`, Swing, Tilt and Dolly are stored, and an older version shows the same shot. Anywhere else, its depth toward the viewer is in `_stykFocus` (world units, keyed and eased as the camera's other values are; `styk_eval::doc::Camera::focus`). A camera circling a point off the stage stands as far from it as its Dolly and that depth say, with no limit (`Camera::stands`, `Swing::seen_from`, `parallax::orbited`): the Dolly's ten times either way holds only one that circles a point on the stage. The point stays near what the camera looks at, so between two keys the camera glides about straight from one place to the other. An older version ignores `_stykFocus` and shows such a shot circling the stage instead. Camera to view and Lock camera to view place it the same way, so Layout view's camera can be flown anywhere and the scene camera put there.
- Its Swing stays within half a turn of where it was, so the key beside it does not spin back round, and Tilt is held to ±90°; the note says when.

## One 3D scene on the stage

The stage draws 3D Nowdz models as Layout view shows them (`engine/crates/styk-eval/src/scene.rs`), so a scene built in Layout view plays and exports as it looks there:

- **One camera, true perspective.** Every model 3D Nowdz made (a figure that keeps its source, `_styk.modelSource`, or a prop let go of one, `_styk.looseProp`; `MeshPlan::scene`) is seen through the scene camera: its parts nearer the camera show bigger and a room's walls meet toward the back, about the camera's centre. Its camera is set up in the object's own space before its layer's parallax moves it (`SceneView::camera`): its centre is where the camera's centre comes from, and its strength is how much bigger the object shows (the camera's push times the object's) over the camera's distance from the stage (`stage_distance`, its lens). While the camera is hidden or not moved, it is a camera with the default lens at the stage's centre. A model with a perspective of its own (the Pose panel's Perspective) keeps it for its shape (`Camera::of` takes the scene camera's place in `build_object`), and still shares depth with the other models on its layer, measured from the scene camera (below), so who is in front is where they stand. Joints, rings and dragging a joint go through the same camera (the figure's built `ObjectSpatial::camera`), so they stay on the model; the interface reads it as the geometry group's `camera` (`{x, y, k}`).
- **A world the camera flies through.** A model shows whatever part of it is ahead of the camera, wherever its root is: one whose root the camera has gone past is taken to stand at the camera's distance, its points as much farther back (`Parallax::lifts`, `spatial::Camera::lift`), which shows each where it is. A model with a perspective of its own is then seen through the scene camera. A part shows until it is a hundredth of the camera's distance from the stage away (`NEAREST_SHOWN`). Tested in `styk-eval/tests/spatial.rs` (`the_camera_stands_anywhere_and_shows_what_is_ahead_of_it_of_a_model_whose_root_it_has_passed`).
- **A frame being edited, seen through the camera** (the camera panel's picture, `EditScene::draw_list` with `camera`): the stage builds an edited frame without the camera's parallax, so its models are built again for the camera (`Pose::through`, `parallax::reshapes`), as a prepared frame's are. Tested in `styk-engine/tests/edit_session_frames.rs` (`the_camera_picture_of_3d_models_is_the_prepared_frame_wherever_the_camera_stands`).
- **Placing in perspective.** A point `z` nearer the camera than a model's root shows `1 / (1 - k z)` as big all round it. So **Let go** puts the prop's root where the hand is drawn and makes it that much bigger (`src/prop-let-go.mjs`), and moving a model's origin nearer or farther in 3D Nowdz puts its root where the new origin is drawn and sizes it so (`origin_shift`, `Editor::scene_cameras` in styk-edit `topology.rs`): either shows exactly as it did. The loose prop keeps the holder's depth, so where it sorts among the layer's other models is the hand's within about the hand's depth over the camera's distance (a percent or so).
- **Shared depth on a layer.** The models next to each other in a layer's order are drawn as one depth run (`merge_scene_runs`, `encode_scene_group` in `drawlist/mod.rs`): wherever they overlap, the nearer hides the farther, so a character can stand behind a counter, go through a doorway or stand inside a room. A model's depth is its layer's Distance and its own depth (G then Y), each vertex measured as one over its distance from the camera in the world (`SceneDepth`), so it compares across models. Layers still stack in layer order; to build a scene, put its set and characters on one layer.
- A model that is see-through, has effects of its own or an outline, sits inside a movieclip, or has a 2D drawing between it and the next model in the layer's order draws in a depth run of its own, as before. 2D drawings do not go between 3D models.
- Effects around a model (an aura) are drawn between it and the models behind it: the run is drawn in turns ([engine/vfx.md](engine/vfx.md), "Around a 3D model").
- Nothing new is stored: an older version opens the same file and draws its models flat, each on its own. StykAnimate's own 3D figures are drawn as before (the recorded fixtures).
- Tested in `engine/crates/styk-eval/tests/spatial.rs` (`models_on_one_layer_share_one_depth_run_and_the_nearer_hides_the_farther`), `scene.rs`'s own tests and `styk-engine/tests/camera.rs` (`a_nearer_model_drawn_first_hides_the_farther_one_however_the_camera_stands`: drawn on the processor in the workspace, through the camera and in prepared frames, with scene effects and with each model's own perspective).

## Shadows across models

The 3D Nowdz models on one layer cast their toon shadows on each other on the stage (`styk_eval::scene`), so a character's shadow falls on a set's floor and walls and the set's on the character, in playback and exports:

- **What casts:** the parts with **Cast shadows** on in 3D Nowdz (the model's `toon.casts`), as they already cast on the rest of their own model. **What takes them:** every toon-shaded model on the layer, a part with Shadows off too (evenly lit but for the shadows on it), as its own cast shadows fall. A model without toon shading neither casts nor takes them.
- **Which light:** a shadow falls along the light of the model it falls on (its Light, keyed or not), so it always agrees with that model's own shading; nothing new is stored and no scene light is added.
- **The shared world:** each model's view space (where its shading is worked out) is placed in one world for its layer, looking along the camera from it (`SceneSpace`: a point of the object's own space seen through its camera stands `(p - c) / r` from the camera, `c` the camera in that space and `r` its layer's response), so every model's casting triangles can be put in another's view space and cut its faces exactly as its own casters do (`Casters::with`).
- **How a frame is built:** with two 3D Nowdz models or more and one that casts, each model's casting triangles, light and box in the world are found first, without building its faces (`ShadowShare`, `Shadows::only`); then every model is built once, with the shadows that can reach it (`falling_on`: the casting triangles over its box seen along its light, and nearer the light than some of it). Where one of the models is joined to a figure, every model is built, then those a shadow reaches again with it. A kept build remembers which shadows fell on it (`shadows_key`), so a frame built again with nothing moved builds nothing again, and one that lost its shadow is built without it. A face looks for shadows only where the casting triangles are (`Casters::on`), so a world's big faces beside a character's small ones cost next to nothing.
- Tested in `engine/crates/styk-eval/tests/spatial.rs` (`a_model_casts_its_shadow_on_the_models_of_its_layer_along_the_light_of_the_one_it_falls_on`).
- **What it costs:** each model is posed once a frame, both for what it casts and for its own faces (`spatial.rs` `Posed`), and in the editor a model that keeps still is not posed again while a character is dragged past it: only the shadows on it are cut again.
- Not yet: Layout view itself draws no cast shadows (below); models on different layers do not shade each other; a model with its own Perspective casts and takes shadows where the scene camera puts it.

## The camera all the way round

Swing goes to ±360° and Tilt to ±90° (docs/camera-motion.md, which also says how a file keeps them for older versions). A swung camera circles the centre of its view (`styk_eval::parallax`, `orbited`, `Swing::seen`):

- Each layer stands at its Distance `d` behind the stage, `(d - 1)` times the camera's distance, its artwork `d` times as big about its rest point (where the camera's centre is at its reference), so seen from the front it is as drawn; an object's own depth adds to its layer's Distance. Swung by a hair this gives exactly the unswung offsets and push-in scales; past that, the true ones.
- **3D figures** turn with the swing (`Swing::turn`) and stand where the camera sees their root; a 3D Nowdz model's perspective follows (`SceneView::camera`).
- **Flat figures** stand on their layer's plane (`Swing::plane`, `Parallax::planes`): the draw list draws each into a picture of its own and lays it in perspective where the camera sees the plane (`LayerKind::Plane`, a projective map), as Layout view's cards are: thinner as it turns away, its back mirrored from behind, its nearer side bigger. A quarter turn round, the stage's own plane passes through the eye and is a line; a layer behind or before the stage is then seen as a floor is, running off toward the horizon. The graphics card lays it through the clip `w` (`composite_vertex`), the processor sample by sample (`plane_composite`); what passes behind the eye is clipped. Unswung, nothing is on a plane and drawing is as before.
- What is behind the camera is not drawn (of a 3D Nowdz model, the parts behind it). A layer whose X and Y follow the camera by different amounts stands at its X Distance (as the Distance panel reads it).
- Tested in `parallax.rs` (`a_swung_camera_sees_the_world_round_the_centre_of_its_view`, `a_plane_is_seen_point_by_point_as_its_points_are`), `styk-eval/tests/eval.rs` (`a_camera_swung_by_a_hair_places_every_object_as_an_unswung_one`) and `styk-engine/tests/camera.rs` (`a_swung_camera_draws_flat_figures_on_their_layers_planes`).
- Not yet: each flat figure is a plane of its own (a layer's figures are not one picture), so a layer of many figures costs a picture each when swung; selection handles and dragging a figure on a swung stage still work as if it were unswung.

## 3D figures in 3D

With WebGL, each 3D figure is its mesh, drawn by Layout view itself with a depth buffer (`src/layout/layout-meshes.mjs`, through the 3D Nowdz depth pass, `src/modeler/depth-pass.mjs`), so it can be seen from any angle as it is, and a figure and a card in front of each other overlap as they stand:

- The engine poses it as the stage does, cloth, swaying hair and billowing included, but not swung by the scene camera (`styk_eval::layout::posed_mesh`, `ExportFrames::layout_mesh`; the preview worker's `layout-figure`, styk-wasm `Previews::layout_figure`). It answers each vertex in stage space before any perspective, a toon mesh's lightness at each, the colours as the pose draws them, the shadow colours and the shadow's tint for pictures, and which way round its faces look at the viewer (`PosedMesh::packed`). That is one answer a frame, whatever the angle: orbiting asks the engine for nothing.
- The triangles, their colours, texture coordinates and pictures are the figure's mesh (`_styk.spatialMesh`, `meshDefinition`), which the interface already holds; each texture's picture is made once from its `src` and let go when it is no longer drawn (`createTextureCache`).
- Each vertex is placed as its layer's card is (`placeMatrix`): its stage point where the card puts it, its depth in front of the card's plane, scaled as the card is. The triangles are made once for a pose (`meshTriangles`) and stay on the graphics card, which places them by that matrix and the view's (the depth pass's runs with a `matrix`), so moving the camera, the view or a figure makes no triangle again, however big the world.
- A 2D face (docs/FACE-RIG.md) is laid on the texture its head shows (`src/layout/layout-face.mjs`): the engine sends its drawings for the pose, as it draws them (`PosedMesh::face`, `styk_eval::face::decals`), and the interface draws the figure's own pictures on a copy of the texture, again only when the face changes.
- As on the stage, only faces turned toward the eye show (an open part's inside is a face of its own; an ink outline's shell shows only from inside), and a toon face is lit or in shadow on either side of the exact line where its lightness crosses the cut-off (`toonPieces`); groups that are never shaded keep their colour. A face that passes behind Layout view's eye is cut there.
- Cards go to the same pass as see-through pictures after the figures (`pictureQuad`, the pass's `blend` runs), back to front, each cut off where it passes behind Layout view's eye.

Without WebGL, or until a figure's pose comes, the figure is its picture (below), and cards and pictures are laid on back to front as before.

## Pictures

Each card, and each figure not drawn in 3D, is a picture the engine draws on its preview worker with the CPU rasterizer (`src/layout/layout-pictures.mjs`, operation `layout-picture`), the way the fill's composite is drawn, so Layout view works on every graphics setup:

- A layer's card is `ExportFrames::layout_composite` with the layer: the layer's artwork as the composite draws it (no background, effects or camera), without 3D figures. Hidden layers are left out.
- A 3D figure not drawn in 3D is drawn alone, turned to Layout view's angle (`styk_eval::layout::turn`, the same turn as a camera Swing, `Swing::turn`, through `styk_eval::geometry::build_turned`), and shown as a billboard facing Layout view's camera. It turns in 5° steps, so orbiting asks for a picture every 5°, not every pixel.

Pictures are at most 1,024 pixels on their longer side. One is drawn at a time, newest wish first; until a slot's picture for the frame on show comes, its last one stands in. Pictures are kept only for what is on show and all go when Layout view closes. Drawing them reads the document and changes nothing (`engine/crates/styk-engine/tests/layout.rs`).

## Not yet

- A 3D figure drawn in 3D shows its lit and shadow colours only: its deep shadow, rim light, shine, cast shadows and glowing marks (on its face too) are the stage's. Puffs show where their part made them.
- Joints and rings ignore a 3D figure's own perspective (the 3D rig panel's Perspective): with a strong one, they sit slightly off its picture. A figure drawn in 3D is drawn without it.
- A 3D figure turns about its root, and parts joined to it are drawn on its layer's card.
- Effects are not drawn in Layout view.
- A camera looking straight on at the stage stands no nearer than a tenth of its distance from it and no farther than ten times, and one behind the stage cannot look straight away from it (its Dolly is how far in front of the stage it stands); Pivot exports bake a camera looking off the stage as one looking at it. The camera panel does not show the look point's depth.
- Placing figures: one figure at a time, by the pointer only (no typed amounts yet), and a size is the same along every axis. A figure's depth is not shown in the Properties panel yet.
