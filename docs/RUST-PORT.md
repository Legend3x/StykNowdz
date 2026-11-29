# StykNowdz on the Rust engine

StykAnimate 1.3 moved the document, editing, drawing and exports from JavaScript into a Rust engine compiled to WebAssembly (`engine/`, `docs/engine/README.md`). StykNowdz added many features to the JavaScript side before that happened. The `rust-engine` branch brings in StykAnimate 1.3.1 and moves those features over in milestones. `main` stays the working StykNowdz until the branch has all of them.

## What the merge did

- **Kept from StykNowdz:** the name, updates off, the release files, 3D Nowdz (`src/modeler/`), weight painting, the Blender link, and the interface around them. `src/model-workspace.mjs` connects the Model tab, Paint texture and the face panel to the app.
- **Taken from StykAnimate:** every file the engine now owns (`src/editor.mjs` and the files it calls, effects, the renderer, loading). StykNowdz's changes to those files were set aside, because the engine has replaced the code they changed. They still exist on `main` (the table below says where) and come back one milestone at a time as Rust.
- **Statistics are off.** StykAnimate 1.3 sends anonymous statistics to its own site. `desktop/service-config.json` has `"stats": false`, which `desktop/main.cjs` turns into `STYK_NO_STATS=1`.
- **Features without an engine command yet are hidden or explain themselves.** Make 3D, Make free 3D joint and Make whole group 3D are left out of the figure menu. The face panel and Paint texture show "This StykNowdz feature isn't on the new engine yet" (`app.notOnEngineYet`). Each check looks for the editor command, so the feature comes back by itself when the command exists.

## Where each set-aside change lives

| Feature | Where it is on `main` | Milestone |
| --- | --- | --- |
| Stick Nodes shapes (triangle, trapezoid, rounded ends, ellipse, polygon, curve) and the filled-circle fix | `src/editor-rig.mjs`, `src/editor-builder-branch.mjs`, `src/native-property-edit.mjs` | 2 |
| Textured 3D models, per-point line weight, custom normals; the extra mesh fields (`toon`, `normals`, `textures`, `uvs`, `textureIndex`, `face`, `skinning`) | `src/spatial-mesh.mjs`, `src/renderer.mjs`, `src/renderer-mesh-raster.mjs`, `src/image-resources.mjs`, `src/preview-images.mjs`, `src/pivot/geometry.mjs` | 3 |
| Swap sets (a model's swappable parts become stage choices), 3D Nowdz layers and loose bones | `src/editor.mjs`, `src/editor-tweener.mjs`, `src/pivot/geometry.mjs` | 3 |
| Skinning: dual quaternions, Preserve Volume, stretching bones | `src/rig-spatial.mjs`, `src/spatial-mesh.mjs`, `src/skinning.mjs` | 4 |
| Toon outlines and shadows on the stage | `src/toon-shading.mjs`, `src/renderer.mjs` | 5 |
| Face rigs: the badge, 2D face drawings, expression swaps | `src/editor-face.mjs`, `src/face-rig.mjs`, `src/face-compose.mjs`, `src/scene-preparation.mjs` | 6 |
| Make 3D, Make free 3D joint, Make whole group 3D | `src/editor-make-3d.mjs`, `src/spatial-convert.mjs`, `src/spatial-convert-group.mjs` | 7 |
| Squash and stretch, IK, Builder branches, the tweener | `src/editor-squash.mjs`, `src/squash.mjs`, `src/editor-ik.mjs`, `src/rig-constraints.mjs`, `src/spatial-projection.mjs` | 7 |
| Movieclip join repair when opening a file | `src/movieclip-join-repair.mjs`, `src/editor-load.mjs`, `src/editor-movieclips.mjs` | 7 |
| Hue and Invert in Color grading, camera wobble, Stick Nodes filters | `src/vfx*.mjs`, `src/editor-load.mjs`, `src/sticknodes/filters.mjs` | 8 |
| Paint texture and its Model preview | `src/app.mjs` on `main` (Paint texture), `src/modeler/model-preview.mjs` | 9 |
| Exports, the Blender link, the Windows app, a full check | `.github/workflows/build-windows.yml` | 10 |

To see one of these changes on `main`: `git log main -- <file>`.

## Milestones

1. **Bring it in.** The merge, the app starting, the checks and tests passing, the engine building in CI.
2. **Stick Nodes shapes** drawn and edited by the engine.
3. **3D Nowdz models on the stage:** textures, line weight, normals, swap sets. Until this milestone, a project with a textured 3D Nowdz figure does not open on this branch (the engine refuses the extra mesh fields).
4. **Skinning:** the stage matches 3D Nowdz's preview.
5. **Toon look** on the stage.
6. **Face rigs.**
7. **Make 3D, IK and editing.**
8. **Effects.**
9. **Paint texture and Model preview** on the engine's drawing layers.
10. **Exports, the Blender link and the Windows app,** then a full check of everything.

## Building and testing this branch

The engine needs the Rust version in `rust-toolchain.toml`. `npm run engine:build` puts it in `src/engine/pkg/`, which git ignores. The Tests workflow builds it on every push and keeps it as the `engine-pkg` download, which can be unpacked into `src/engine/pkg/` to run the app and the JavaScript tests without building Rust.
