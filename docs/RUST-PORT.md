# StykNowdz on the Rust engine

StykAnimate 1.3 moved the document, editing, drawing and exports from JavaScript into a Rust engine compiled to WebAssembly (`engine/`, `docs/engine/README.md`). StykNowdz added many features to the JavaScript side before that happened. The `rust-engine` branch brings in StykAnimate 1.3.1 and moves those features over in milestones. `main` stays the working StykNowdz until the branch has all of them.

## What the merge did

- **Kept from StykNowdz:** the name, updates off, the release files, 3D Nowdz (`src/modeler/`), weight painting, the Blender link, and the interface around them. `src/model-workspace.mjs` connects the Model tab, Paint texture and the face panel to the app.
- **Taken from StykAnimate:** every file the engine now owns (`src/editor.mjs` and the files it calls, effects, the renderer, loading). StykNowdz's changes to those files were set aside, because the engine has replaced the code they changed. They still exist on `main` (the table below says where) and come back one milestone at a time as Rust.
- **Statistics are off.** StykAnimate 1.3 sends anonymous statistics to its own site. `desktop/service-config.json` has `"stats": false`, which `desktop/main.cjs` turns into `STYK_NO_STATS=1`.
- **The Model tab loads when first used,** as one piece (`src/modeler/workspace-parts.mjs`). The modules it shares with the page make one more small file at launch, so `tests/app-bundle.test.mjs` allows 16 rather than StykAnimate's 15.

## Where each set-aside change lives

| Feature | Where it is on `main` | Milestone |
| --- | --- | --- |
| Stick Nodes shapes (triangle, trapezoid, rounded ends, ellipse, polygon, curve) and the filled-circle fix | Done: `styk-edit/src/builder/shapes.rs`, `styk-eval/src/sticknodes.rs` (docs/sticknodes-import.md) | 2 |
| Textured 3D models; the extra mesh fields (`toon`, `normals`, `textures`, `uvs`, `textureIndex`, `face`, `skinning`) open | Done: `styk-edit/src/load/figure.rs`, `styk-eval/src/spatial.rs`, `styk-eval/src/drawlist/mod.rs`, `styk-render/src/prim.wgsl`, `styk-raster/src/frame.rs` (docs/SPATIAL-MESHES.md) | 3 |
| Swap sets (a model's swappable parts become stage choices), 3D Nowdz layers and loose bones, a moved origin, kept drafts and references | Done: `styk-edit/src/topology.rs` (`newLengths`, `moveOrigin`), `styk-edit/src/model_drafts.rs`, `styk-edit/src/tweener.rs`, `styk-eval/src/eval.rs` | 3 |
| Skinning: dual quaternions, Preserve Volume, stretching bones | Done: `styk-eval/src/spatial.rs` (`blended`, `MeshPlan::linear`), `styk-eval/src/rig.rs` (`skin_point`), `styk-wasm/src/spatial.rs` (`verify_skinned_mesh`, for tests) | 4 |
| Toon outlines and shadows on the stage, per-point line weight (tapered outlines), custom normals | Done: `styk-eval/src/spatial.rs` (`ToonPlan`, shadow cut), `styk-eval/src/drawlist/mod.rs`, `styk-render/src/prim.wgsl`, `styk-raster/src/frame.rs` (textured faces in shadow); outlines and line weight are 3D Nowdz's export, already here | 5 |
| Face rigs: the badge, 2D face drawings, expression swaps | Done: `styk-edit/src/face.rs` (commands), `styk-eval/src/face.rs` (tween, decals), `drawlist/mod.rs`, `prim.wgsl`, `styk-raster/src/frame.rs`; reads in `src/editor-face.mjs` (docs/FACE-RIG.md) | 6 |
| Make 3D, Make free 3D joint, Make whole group 3D | Done: `styk-edit/src/make_3d.rs`, `styk-edit/src/make_3d_group.rs`, curved bones in `styk-eval/src/rig.rs` and `geometry.rs`, the shared-control and Figure rotation rules in `styk-edit/src/spatial.rs`; the menu is `src/make-3d-ui.mjs`, the reads `src/editor-make-3d.mjs` | 7 |
| Squash and stretch | Done: `styk-eval/src/squash.rs` (drawn on screen before perspective), `styk-edit/src/squash.rs` (`setSquash`, `resetSquash`, `setPartSquash`); reads in `src/editor-squash.mjs` | 7 |
| IK, Builder branches, the tweener | Done: StykNowdz's only changes there were squash and stretch's (a pointer on a squashed figure is taken back before IK and posing, `styk-edit/src/spatial.rs` `Context::unproject`), the Stick Nodes shapes (milestone 2) and swap sets (milestone 3) | 7 |
| Movieclip join repair when opening a file | Done by StykAnimate 1.3.1 itself: its capture keeps joins and opening mends joins that loop (`styk-edit/src/load/joins.rs`); `tests/movieclip-join-repair.test.mjs` checks both | 7 |
| Hue and Invert in Color grading, camera wobble, Stick Nodes filters | Done: StykAnimate 1.3.1 has Hue; Invert is `styk-eval/src/vfx/registry.rs`, `styk-render/src/effects/shaders/color.wgsl`, `styk-raster/src/effects.rs` and `src/vfx-registry.mjs`. Filters and wobble come in when a `.nodes` file is imported (`src/sticknodes/filters.mjs`); a StykNowdz project imported before filters became effects does not gain them when it opens here, so import the `.nodes` file again | 8 |
| Paint texture and its Model preview | Done: `src/model-workspace.mjs` opens the picture as drawing cels through the engine (`prepareDrawingCel`, `commitDrawingPixels`, tiles from `src/drawing-tiles.mjs` `pictureTiles`); the Model preview reads the cel's pixels as before | 9 |
| Exports, the Blender link, the Windows app, a full check | Done: exports draw through the engine's renderers, which draw textures, toon shadows and face decals; the Windows app workflow builds the engine first (`.github/workflows/build-windows.yml`, the `engine-build` action) and no longer builds the sidecar StykAnimate removed. Not drawn: textures in SVG export and in onion skins | 10 |

To see one of these changes on `main`: `git log main -- <file>`.

## Tests waiting for their milestone

These tests check what StykNowdz drew or edited on the stage through the JavaScript code the engine replaced, so they are not on this branch. Each stays on `main` and comes back in its milestone, rewritten to check the engine (`tests/support/owned-editor.mjs`). 3D Nowdz's own tests run here unchanged.

| Milestone | Tests on `main` |
| --- | --- |
| 7 | `tests/spatial-convert-group.test.mjs`, `tests/spatial-shared-controls.test.mjs`, `tests/spatial-convert.test.mjs`, `tests/squash.test.mjs`, `tests/movieclip-join-repair.test.mjs`; the Squash and stretch section in `tests/inspector-descriptors.test.mjs` |
| 8 | `tests/sticknodes-filters.test.mjs`: how a filter tweens between poses, and how the camera wobble sways |
| 9 | `tests/modeler-unwrap.test.mjs`: "Paint texture opens on an empty one-frame project the size of the texture" |

## Milestones

1. **Bring it in.** The merge, the app starting, the checks and tests passing, the engine building in CI.
2. **Stick Nodes shapes** drawn and edited by the engine. Done.
3. **3D Nowdz models on the stage:** textured models open and draw, swap sets, layers and loose bones, a moved origin. Done. Main's "every drawn corner of a textured face keeps the UV" is replaced by the engine's own tests (`styk-eval/src/spatial.rs`, `styk-raster/tests/textured_mesh.rs`); the other milestone 3 tests are back, rewritten for the engine.
4. **Skinning:** the stage matches 3D Nowdz's preview. Done. Main's skinning tests are back (`tests/skinning.test.mjs` against the engine, the weight-painting `.stage` golden results, and `tests/spatial-mesh-skinning.test.mjs` and the joint tests as engine tests in `styk-eval/src/spatial.rs`). Main's "a model becomes a valid, posable 3D figure that faces the camera" and "on the stage a swap set is a choice…" measure the stage mesh the way the editor shows it, with the figure's camera; they come back with the stage-against-preview helper (`tests/support/stage-pose.mjs`) in milestone 6, with the face rigs, where swap sets are posed.
5. **Toon look:** ink outlines, toon shadows and custom normals on the stage. Done. Main's "toon look" and "custom normals shade the stage" tests are back, against the engine (`tests/support/stage-pose.mjs` `facesOnStage`).
6. **Face rigs.** Done: the face's commands (`setFaceValues`, `blinkFace`, `resetFace`) and its tween are the engine's, and its drawings are laid over the head as decals by both renderers (docs/FACE-RIG.md). Main's face tests are back against the engine, with "on the stage a swap set is a choice…" (the engine's stage mesh through `tests/support/stage-pose.mjs` `stageMeshOf`).
7. **Make 3D, IK and editing.**
8. **Effects.**
9. **Paint texture and Model preview** on the engine's drawing layers.
10. **Exports, the Blender link and the Windows app,** then a full check of everything.

## Building and testing this branch

The engine needs the Rust version in `rust-toolchain.toml`. `npm run engine:build` puts it in `src/engine/pkg/`, which git ignores. The Tests workflow builds it on every push and keeps it as the `engine-pkg` download, which can be unpacked into `src/engine/pkg/` to run the app and the JavaScript tests without building Rust.
