# Slow motion

StykNowdz. A **Slow motion** clip (Camera → Motion → Slow motion, or **Add**) slows everything under it: poses, swaying hair, cloth, effects and the camera. It is a clip on the Motion row, moved, trimmed, copied and switched off as the camera's moves are. **Speed** is how fast the animation plays there, 5–100% of its usual speed (25% to start with); **Soft ends** is how much of the clip it spends slowing down and speeding up again. The card says how long that stretch is and how long it takes in the movie.

Nothing in the animation is stretched or moved: the timeline, its keys and its frame numbers stay as they are, and editing shows the same poses. Under the clip the playhead goes slowly, so playback and exports show moments between two frames, and the movie is longer than the timeline. Clips over each other multiply.

**Sound keeps its own speed.** Each sound starts when the playhead reaches it and plays on as it was recorded, so one that runs into slow motion is over sooner, on the timeline, than its clip is long. A mouth that Lip sync moves follows the voice, not the slowed body.

## How it works

- **Saved data:** a camera move of `type` `slowmo` with `params` `speed` (0.05–1) and `ease` (0–1). Older versions refuse a move they do not know, so a file keeps these clips with the paths in `_styk.cameraPaths` (`styk-edit/src/camera_paths.rs`). **Bake to keys** leaves them alone: they are no move of the camera.
- **The map** (`styk_eval::slow`, `src/slow-motion.mjs`): how many frames of the movie each tick of the document takes, and both ways between the two. Each run of slowed ticks takes a whole number of frames, so what follows is on whole ticks again. The engine's and the interface's are the same, both held to `tests/fixtures/slow-motion.json`.
- **Playback** (`app.mjs` `loop`) steps through the map's ticks (`next`), fractions included; the engine prepares frames at a fraction of a tick as it does whole ones. Keys a tick apart are interpolated between the two (`row_at`), swaying bones go from one tick's sway to the next's (`Prepared::apply_sway`), cloth takes part of a step (`cloth::simulate`, `ClothHistory::part`), puffs drift on (`puffs::blob`).
- **Sound** (`audio-engine.mjs`): its times are seconds of the movie; `heardClips` puts each clip where the playhead reaches it. Mouths (`lip_sync.rs`) go by how long the voice has been heard.
- **Exports** (`export-request.mjs` `filmed`): the frames, length and sound of the movie. The export's worker is given the tick each frame shows (`ExportFrames::set_samples`) and counts frames from there on.
- Tested in `slow.rs`, `cloth.rs`, `puffs.rs`, `styk-eval/tests/sway.rs`, `styk-engine/src/export.rs`, `tests/slow-motion.test.mjs`, `tests/camera-motion.test.mjs` and, playing and exporting in the app, `tests/slow-motion.browser.mjs`.
