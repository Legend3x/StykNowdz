# StykNowdz 1.7.0

StykAnimate 1.3, textured 3D models and a deep purple look

### Added

- StykNowdz is now built on StykAnimate 1.3.1: keep several projects open in tabs (Ctrl+Tab), start from the new Home page, learn with five short tutorials, and dock, group, float and save your own panel layouts.
- Named poses for articulated figures, individual colors on 3D figures, and Disconnect segment to turn part of a figure into a figure of its own.
- 3D Nowdz models can have textures: unwrap with U, arrange the UVs in the UV editor, and paint with every Draw tool while a Model preview shows the result. Textures show on the stage, in playback and in exports.
- Textured models come in from .glb files and Open in Blender with their images and UVs, and textures painted in Blender come back too.
- Weight painting in 3D Nowdz works like Blender's: one Draw brush with Mix, Add, Subtract, Lighten, Darken and Multiply, plus Blur, Average, Smear and a Linear or Radial Gradient, on a toolbar of its own.
- Blender's weight painting keys and options: Ctrl+X to fill, Shift+X to sample, F to resize, Accumulate, Front faces only, pen pressure, Auto Normalize, bone locks, Multi-Paint and Normalize all.
- Invert, Clean, Levels, Quantize and Mirror for weights, in the Weight painting panel.
- Pick points on a model to paint only those, or highlight parts to paint only them, and Mirror painting paints both sides at once.
- A Vertex groups list in Bones mode, with a lock for each group and groups that move nothing to use as masks.
- 3D Nowdz bones have Strength and Reach sliders, and Zero weights in black shows exactly which points a bone doesn't move.
- Pose mode bends your model with a bone before you add it to an animation, and you can paint weights while it's bent.
- Turn off Preserve volume to bend joints Blender's default way, in 3D Nowdz, on the stage and in Blender.
- Save a 3D Nowdz skeleton to its own file and load it back, or onto another model.
- Save your progress in 3D Nowdz with Ctrl+S, or save a model as its own .nowdz file and open it later from Open or by dropping it on the window.
- Squash and stretch 3D figures on the stage, the whole figure or a single part. Shapes keep their volume, and every change keys like a pose.
- 3D Nowdz models can have a 2D face with eyes, brows, lip-sync mouths, blush and sweat, posed on the stage from the face badge.
- Faces made of swap sets: model several mouths, eyes or brows and pick which one shows in each frame. A Starter face adds ready-made ones shaped to your model.
- Start > Examples opens Juniper and Kettle, two finished characters to take apart or build on.
- Blender's tools built in, run without a Blender window: Remesh, Decimate, Boolean, Smooth, Relax, Bumps, 3D text and tubes for cables, straps and hair.
- File > Open in Blender sends your model to Blender and brings your changes back each time you save there.
- Blender's modeling tools: Bevel, Knife, Dissolve, Rip, Grid fill, Triangulate, Tris to quads, Poke, Fill holes, Merge, Shrinkwrap, Solidify and point-to-point merging between pieces.
- Inset, Bevel and new shapes can be adjusted after you add them, and you can type exact amounts while moving, rotating or scaling (for example G Z 0.5).
- Front, Back and Side views show a Blender-style grid, a Second view shows the model from another side, and Alt+Z turns X-ray on or off.
- A Layers panel for 3D Nowdz, and reference images as layers you can move, scale, flip, fade, hide or lock.
- Mirror mode is a checkbox in the Edit panel, and can join the two halves with Join to middle or keep the mirrored half with Apply mirror.
- Humanoid skeleton fits imported and cartoon models, so a model from a game can be rigged in one click.
- Import .glb and .gltf models with their bones and weights, and export models as .glb with the rig attached.
- Shading normals, tapered outlines in darker part colors, soft select's Connected only, hiding parts while you edit, and sharp edges when smoothing.
- Stick Nodes filters such as tint, hue shift, glow, blur, outline and drop shadow import as effects you can edit, and camera wobble as a Handheld camera move.
- Color grading has Hue and Invert settings.

### Changed

- StykNowdz has its own look: a rich deep purple theme, in light and dark, and a purple app icon.
- Blender Lite is now called 3D Nowdz.
- Your unfinished 3D Nowdz model is kept when you leave the Model tab, even after a restart.
- Extrude, Delete and Duplicate work on any selection Blender allows.
- 3D Nowdz bones start loose, so placing them doesn't move the model; right-click a bone to group or merge it.
- A calmer top bar and shorter right-click menus, with your open projects in place of the main menus.
- Recent colors, personal palettes and your brush library are kept between launches.

### Fixed

- Weight painting in 3D Nowdz reaches parts under other pieces, such as an arm under a cuff, and paints a posed model where the brush is.
- A texture painted the same on both sides of a 3D Nowdz model, like a pair of eyes, now shows the same on both sides. Press Update figure to fix a figure already in your animation.
- Weight colors match Blender's, erased weight goes to bones that stay still, and every bone's weight is kept where more than four bones move a point.
- Fixed 3D Nowdz bones pulling the wrong parts of imported models, legs made in one piece that couldn't bend, and foot bones that moved nothing under boots.
- Fixed Unwrap laying out a face with one half larger and skewed.
- Fixed models that wouldn't open after Mirror was used on a whole part. They now open repaired.
- Rigged .glb models from Blender come in cleaner, and broken models from games and other programs are repaired on import.
- Fixed parts that pass through each other, such as hair through a head, drawing in the wrong order.
- Fixed E, Ctrl+X and ? in 3D Nowdz, and the knife refusing to cut across a pushed-in panel.
- Fixed half of an extruded eye ring or other open surface disappearing, and Symmetrize and Loop cut on traced lines.
- Fixed being unable to leave the Model tab without closing the app, and the 3D Nowdz bar hiding its buttons on smaller windows.
- Fixed movieclips joining figures to the wrong part, and projects that wouldn't open again after a second movieclip. Such projects now open repaired.
- Fixed older Stick Nodes heads importing as five-sided shapes.
- Fixed stretched 3D limbs pinching where two bones twist, and alternate parts growing between eased keys instead of switching.
- Fixed the web version sometimes opening to a blank page.
- The canvas comes back by itself after the graphics driver resets or fails to start, and saving no longer fails while Windows scans the file.

### Performance

- Starts faster, opens large Pivot files several times faster, and saves large projects in a fraction of the time.
- Big scenes, effects, particles and 3D figures play and edit smoothly, even without a dedicated graphics card.
- Exports with effects, particles, 3D or many figures are several times faster, and GIF exports about three times faster.

### Removed

- The Graphics mode setting: StykNowdz now picks the best option for your computer.

StykNowdz is free and open source, built on StykAnimate under the GPL-3.0 license.

Installed with Setup or the Linux AppImage? StykNowdz updates itself: it checks when it starts, or use Help › Check for updates. Portable copies don't update; download the new version here.
