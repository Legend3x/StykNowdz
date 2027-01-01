# StykNowdz changelog

What's new in each version of StykNowdz. StykNowdz is built on StykAnimate; its earlier history is in docs/STYKANIMATE-CHANGELOG.md.

<!-- Maintainers: follow the writing guide in docs/RELEASING.md before adding entries. -->

## [Unreleased]

### Added

- New aura styles: Blaze, a glowing flame; Magic, an inked flame with color gradients; and Veil, a thin layer of light over the body. They bend along the figure's path as it dashes, jumps and flips.
- Every aura has a mood: Calm, Angry or Berserk. Choose how it starts, too, from a slow rise to a burst.
- Auras can crackle with electricity, reach the sky, light the figure in their color, darken the scene behind it and add mini flames.
- An aura can come from one part of a character, such as a fist: choose it under Comes from.
- Two new presets: Charge up and Magic aura.
- New Lightning effect with three looks: Dark impact, black lightning that rips across the scene when a punch lands; Dread, heavy bolts that crack the air around a character; and Volt, bright bolts that leap around a character and light it up.
- Turn on Move hair and cape, and a 3D character's hair and cape react to an aura or lightning: they float in a calm aura, stand and stream in an angry one and whip about in a berserk one.
- Pale tint gives any lightning the nearly white light Volt throws on a character, in any color.
- Impact frames: the scene snaps to black and white the moment lightning strikes.
- New Fire effect: inked flames that stream behind what moves. Set a hand, a foot, a sword or a whole character on fire, turn a character's hair to fire in its own shape, or have it breathe fire. Pick any color, and change the flame size at any moment.
- Eye color change on Fire: a 3D character's pupils turn to a color you pick, and back when the fire ends.
- New Smears: add one to a character and its fast moves are torn and dragged like hand-drawn smear frames, while slow moves stay clean. Pick Watery, Zigzag, Stretch or Multiples, and set how much and how fast a move has to be.
- Kicks and punches sweep in a curve on their own, and you can put a smear on just one arm or leg.
- Speedster: a character trembles, then dashes off in one long streak of their own colors.
- Two teleports: Teleport melts a character away and brings them back somewhere else, and Afterimage leaves their old image standing until it melts.
- Slow motion: open Camera, then Motion, and add a Slow motion clip where the moment should slow down. Everything under it slows together: poses, hair, cloth, effects and the camera. Set the speed, and how softly it slows and speeds up again.
- Sound keeps its normal speed through slow motion, and lip sync stays with the voice.
- Camera whip: the picture smears into bands when the camera moves fast. Add it to the scene.
- Auras, fire, lightning and smears have a Power tab of their own when you add an effect.
- Auto lip sync: right-click a voice clip on the audio timeline, choose Lip sync and pick who speaks, and the character's 2D mouth follows the words. The mouths move with the clip, and it all happens on your computer.
- Lip sync misheard a name? Choose Fix the words under Lip sync, type what is said, and it listens again.
- Fix any sound yourself: stop on it and pick another mouth in the character's Face panel.
- Motion paths work on 3D characters. The path runs through the joint however the camera stands, and dragging a point on it poses that frame. Press M to show paths.
- Motion paths show in Layout view too: see a move from any angle and drag it there, nearer and farther included. Right-drag to reshape the frames around a point.
- Camera preview in Layout view: a picture in the corner shows what the camera sees while you pose and animate from any angle. Turn it on or off with Camera preview in the bar.
- Press R with a 3D character selected to rotate the whole character or the selected joint, and R again to go back to posing.

### Fixed

- An aura around a 3D character stays behind it and in front of the scenery.
- Fixed dragging a point on a 3D character's motion path barely moving it.

### Performance

- Posing, moving and playing 3D characters that cast shadows is several times faster, most of all in scenes with big sets.
- Motion paths of characters that cast shadows draw almost at once.

## [1.8.1]

The stage matches the shot, and messages stay out of the way

### Added

- Drag a 3D character's joints in Layout view, from any angle, as you do on the stage. Drag the hips to move the whole character.
- Layout view shows a 3D character's 2D face: eyes, brows and mouth, as posed.
- Bendy bones can be turned down or off in any frame: select the character and set Bend under Bendy bones.
- 3D joints show their names under the pointer.

### Fixed

- Fixed the stage not matching Layout view and the final shot while you edit: depth, camera turns and 3D perspective now show as the camera sees them. To edit flat, turn off Match the camera in Settings.
- Fixed messages covering the toolbar and hiding its tools while you draw, paint textures or work in 3D Nowdz.
- Fixed Layout view not matching the shot through a camera that is rotated, follows a character or shakes.
- Fixed a 3D character's joints coming off the character on the stage when the camera is swung or tilted.
- Fixed clicks on a 3D character picking the wrong joint where several share a spot, such as the waist. Click again for the next one there.
- Fixed a 3D character seeming to turn when you let go of it after moving it.
- Fixed a shoulder or hip turning about the wrong point when you drag it.
- Fixed zooming and panning in Layout view crawling beside a character, then leaping away.
- Fixed Layout view showing dots for glow, light and hidden face controls.

### Performance

- Moving and playing 3D characters that cast shadows is much faster, most of all for characters with cloth.

## [1.8.0]

3D scenes, a camera that goes anywhere, and hands that hold props

### Added

- Layout view shows your scene in 3D: arrange layers in depth, and move, turn, size and pose 3D characters from any angle with G, R and S, as in Blender. Open it with Layout in the stage header.
- Get around Layout view quickly: scroll to zoom to whatever is under the pointer, and press . to go to the selected character.
- 3D characters and sets on one layer now share one 3D space, in playback and exports, so a character can stand behind a counter or inside a room.
- 3D characters and sets on one layer cast toon shadows on each other, from the parts with Casts shadows on.
- Put the camera anywhere: click it in Layout view, then press G to move it or R to aim it. It can stand among your characters and look across the scene.
- The camera can ride a path: press Draw path in Layout view and draw where it goes. It looks ahead or at a character you choose.
- The camera can swing all the way round the stage and tilt to look straight down or up, and flat layers turn like real planes as it does.
- Hands with fingers close around the props they hold, such as a sword or sheath, and open when they let go. Adjust and animate the hold under Grip. Update a character already on the stage from 3D Nowdz to get it.
- Bendy bones in 3D Nowdz: tails, hair, tentacles and hose arms curve smoothly instead of folding at each joint.
- 3D Nowdz imports and exports FBX with bones, skin weights, colors and textures, so characters from Mixamo and other stores come in ready to animate.
- 3D Nowdz imports and exports STL, for 3D printing.
- Build characters faster from ones you've made: Append from model file in 3D Nowdz's File menu brings in the parts you tick, with their textures, settings and bones.
- Paint the inside of a hood, cape or other open part in 3D Nowdz's Paint mode without changing its outside.

### Changed

- Follow with camera keeps a 3D character in the middle of the shot wherever it stands in 3D, and circles it as the camera swings round.
- A 3D Nowdz model can now hold 64 textures instead of 32.

### Fixed

- Fixed a big 3D set vanishing from the stage when the camera went past its middle.
- Fixed the app freezing when a finely detailed 3D character cast its shadow on a big floor or wall.
- Fixed shadows on big floors and walls falling in the wrong place through the camera, or disappearing when it came close.
- Fixed weight painting on a mirrored part painting both sides for bones named like Thigh_L, LeftHand or mixamorig:RightArm.
- Fixed a trapezoid's Start and End thickness and rounded ends changing on every frame, so they can now be animated.
- Fixed the shadow color in 3D Nowdz's Toon look being impossible to pick.
- Fixed glowing marks in a dark color making dark clothes, eyelids or mouth shapes glow too.
- Fixed bangs and other parts with Casts shadows not casting onto parts with Takes shadows off, such as a drawn face.
- Fixed a lone plane or circle missing a side after it was extruded in 3D Nowdz.
- Fixed the UV editor not showing the texture of the part you're working on. It now lists each texture with the parts that use it.
- Fixed saving a skeleton in 3D Nowdz losing each bone's Sway settings.

### Performance

- Scenes with several 3D models that cast shadows play much faster.
- Smoother playback for 3D characters with cast shadows and ink outlines.
- X-ray in 3D Nowdz stays smooth on a model with textures.

## [1.7.3]

Automatic updates, anime toon shading, cloth and wind

### Added

- StykNowdz now updates itself: installed with Setup or as the Linux AppImage, it downloads new versions in the background and installs them when you choose Restart to update. Install this version by hand once to start.
- Anime shading in 3D Nowdz's Toon look: pick a shadow color, add a Deep shadow, a Rim light and a Soft edge, and tick Shine on hair, eyes or metal for a glint.
- Tick Casts shadows on a part, such as bangs or a hat brim, and it throws its shadow onto the rest of the character.
- Paint where the shadows go: in Edit mode, Keep in shadow keeps the selected points shadowed whichever way the light falls, and Keep lit keeps them lit.
- Mark ink line in 3D Nowdz's Edit mode draws a line along the selected edges, such as a nose, a jaw or cloth folds.
- Key the light on a toon character: pick From the left, From the front, From behind and more under Light in the Choices section on the stage.
- Make painted marks glow, like a power-up: pick their colors under Texture › Glowing marks in 3D Nowdz, then turn Glow up in the Choices section on the stage. A drawn face's eyes stay in front of the glow.
- Paint straight on your 3D Nowdz models: Paint mode puts the paint where you see it, across seams, with Draw, Soften, Smear, Erase, Fill and Sample, X-ray and Mirror painting.
- Paint 3D Nowdz textures in any painting program: the UV editor's Texture menu saves a texture or its UV layout as an image, and Replace image brings your painting back.
- Overlay textures show the model's own colors through their clear parts, so a few painted marks sit on top instead of cutting holes. New clear texture starts one.
- 3D Nowdz textures can be 1K, 2K or 4K for sharper painted lines up close, and a model can hold 32 of them.
- Mark seams in 3D Nowdz so Unwrap cuts sleeves, legs and hair strands into flat strips, and Follow Active Quads straightens them into neat grids. The UV editor can also align points in a row or column.
- Build a face from painted pictures, the way 2D eye rigs are made in Blender: eye whites, iris, eyelids, mouth shapes, blush and sweat, picked from the face's right-click menu. One pupil picture works for both eyes, and pictures named Wink.L or Wink.R make winks.
- Name a bone Iris.L or Pupil.R and right-click it for Eye rig: the bone moves the iris on the stage, and Pair with moves both eyes together.
- Brows from a painted picture that raise, tilt and bend on the stage: Place brow bones puts controls on each brow's inner end, middle and outer end.
- Paint each face picture right in the Draw tab: the Paint button on a face panel row opens it over the face, lined up.
- 3D Nowdz models come into your animation with IK on their arms and legs, so dragging a hand or foot moves the whole limb. For figures added before, use IK on arms and legs in the 3D rig panel.
- Turn on Stretchy arms and legs in the 3D rig panel, and an arm or leg stretches to follow a hand or foot dragged past its reach, then springs back.
- Capes, coat tails and hair can sway: set a bone's Sway in 3D Nowdz to Soft, Medium or Stiff, and on the stage it swings behind the character's moves and stops at the body. Bake it into keys on 1s, 2s or 3s to fine-tune it by hand.
- Capes, hoods and skirts can move like cloth: set a part's Cloth in 3D Nowdz to Silk, Cotton or Heavy, and on the stage it flows with the character's moves without passing through the body.
- Make cloud hair, smoke and other soft parts billow: set a part's Billow in 3D Nowdz to Gentle or Strong, and on the stage it churns slowly in soft lumps.
- Parts can shed little clouds: set a part's Puffs in 3D Nowdz, and puffs break off when the character moves fast or lands.
- Add wind to a scene: a fan on the stage shows which way it blows, and capes, swaying hair and puffs blow with it. Key it on the Scene track, or give it a Reach to blow from a spot you drag.
- Give characters props like a sword and sheath: model them in a folder named Attachments with a Handle bone, then pick In sheath, Left hand, Right hand or Let go for each in the Choices section.
- Layer parallax is now Distance from camera: set how far a layer is from the stage, from Sky to right in front of the camera. Existing projects look the same.
- The camera has a Dolly and a Lens, as in Blender: move it toward the stage and nearer layers rush past while faraway ones barely change.
- Swing and Tilt the camera around the stage: far layers slide one way, near layers the other, and 3D figures turn so you see them from the side or from above.
- 3D Nowdz's Bones mode shows the model with its textures, and the weight colors only while weight painting.
- Layers you paint on a texture in the Draw tab are kept, so it opens with the same layers next time.
- Color for new parts in 3D Nowdz has a + to add any color you like.
- Report a bug from the Help menu or Settings: it opens a bug report on the StykNowdz GitHub page with your version, computer and recent errors already filled in.

### Changed

- The 2D face option in 3D Nowdz is replaced by the face from layers. Models that already have a 2D face keep it.

### Fixed

- Fixed the canvas reconnecting over and over on computers whose graphics keep resetting, as on some Linux computers.
- Fixed a "Failed to fetch" error when opening a 2D face drawing or an imported texture to paint.
- The Model preview while painting a texture now shows lines where they'll really land on the model.
- If a texture or 2D face drawing can't be opened for painting, you go back to 3D Nowdz instead of being left in an empty project.
- Done keeps every layer you painted on when painting a texture in the Draw tab.
- Pressing Enter finishes renaming a part, bone or folder in 3D Nowdz, and Esc cancels it.
- Menus and panels in 3D Nowdz, such as Eyelids, close when you click anywhere outside them and no longer reopen on their own.

### Performance

- 3D Nowdz stays quick when you change big textures again and again.

## [1.7.0]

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

## [1.6.2]

Credits for StykAnimate

### Added

- The welcome screen now says that StykNowdz is a fork of StykAnimate by Alexio, credits his work, asks you to support him, and lists what StykNowdz adds.

### Fixed

- Fixed the missing space in "What's new in StykNowdz" on the welcome screen.

## [1.6.1]

Reference images that stay put

### Added

- Flip for reference images, for a side drawing that faces the other way.

### Fixed

- Fixed reference images in Blender lite vanishing when you orbited or switched views, which also made loading the side image look like it replaced the front one. Both now stand in the scene as in Blender: the front image behind the model and the side image off to its left, each facing you in its own view.

## [1.6.0]

Face rigs, edge slide and a cleaner Blender lite

### Added

- Face bones in Blender lite: one click adds a jaw, lips, lip corners, brows, eyelids and eyes to the head. Each pulls only the skin around it, the jaw and lower lip never drag the upper lip, eyeballs can follow their Eye bone, and Move to selection snaps a bone onto an eyeball.
- On the stage, a figure's face joints hide behind a small face badge on its head, so the head isn't crowded. Click the badge (or Face controls in the rig panel) to show them, and again to hide them.
- Loop cuts with several cuts at once (scroll while pointing), and a single cut slides along the edges before you place it.
- Edge slide (G, then G again) moves points along their edges so they stay on the surface.
- Soft select falloffs: Smooth, Sphere, Root, Inverse square, Sharp, Linear and Constant.
- A controls card shows the main keys when Blender lite opens. Tick "Don't show this when Blender lite opens" to stop it; the keyboard button in the bar brings it back.

### Changed

- Blender lite now looks like the rest of StykNowdz: floating panels, pill buttons, segmented modes and the app's icons.
- Alt+click selects a traced line or the whole open border of a shape, such as the outer edge of an eye ring.
- While moving, rotating or scaling, G, R and S switch to the other one, and cancelling an extrude's move keeps the extruded faces, so E, right-click, S works as in Blender.

## [1.5.0]

Trace a face point by point

### Added

- Model the way anime-face tutorials do, from a single point: Add › Single point, then E pulls out the next point (or Ctrl+click puts it where you click), F joins two points with a line or fills a traced ring into a face, and Bridge (Ctrl+E) fills the strip between two traced lines with faces. Traced lines show in Edit and Object mode (mirrored parts show the other half dashed), new faces face you, and lines that are not filled yet stay out of the animation.
- Selecting, deleting, merging, duplicating, joining, mirroring, undo and the mesh integrity checks all understand traced points and lines.

## [1.4.0]

Toon look (cel shading) and anime modeling tools

### Added

- Toon look for Blender lite models: ink outlines on any part (thickness and colour), hard-edged toon shadows from a light you can move, and a Toon preview that shows the model as the stage will. Shadows follow the figure as it turns, recolouring a figure recolours its shadows, and parts such as eyes can stay flat.
- Soft select (O) in Edit mode: nearby points follow what you move, less the farther they are; scroll while moving to change the circle.
- Shear (Ctrl+Alt+Shift+S) to slant points, as in Blender.
- Mirror clipping: on mirrored parts the middle stays joined and nothing crosses it.
- A Circle shape: one flat disc facing the front, ready to inset into anime eye rings.

## [1.3.1]

Smooth 3D turning, and StykNowdz everywhere

### Changed

- The app now says StykNowdz everywhere you see its name: the window title, menus, messages, file types in Windows, and the library folder (Documents\StykNowdz). Links about the original StykAnimate project still name it.

### Fixed

- Turning a 3D figure with the rotation ball on Figure rotation no longer makes it jump between poses: rolling it now turns the whole figure, so its turn and tilt stay put.

## [1.3.0]

Model tab, drag-to-pose bones, and smoother 3D models

### Added

- A Model tab beside Animate, Draw and Build opens Blender lite (it edits the selected 3D model, or starts a new one). Animate, Draw or Build takes you back.
- Drag bones like nodes in Blender lite: drag a joint to bend its bone (the bones below follow), hold Ctrl and drag to stretch it, or drag a bone's middle to move it. Drag a part or a point to move it too; G, R and S still work.

### Fixed

- Posing a Blender lite model on the stage no longer tears it: bending the hips now carries the whole upper body, and the legs stay where they are.
- Sleeves, forearms, legs, shoes and heads keep their shape when you bend a joint instead of flattening where they meet.
- Make 3D now works on figures with IK, like the starting stickman: it switches IK off for that figure (Undo brings it back).

## [1.2.0]

Blender lite: model your own 3D characters

### Added

- Blender lite, a 3D modeler inside StykNowdz: choose File › New 3D model, start from a base character or a simple shape, and add the result to your animation as a 3D figure you can pose.
- Shape parts with extrude, inset, loop cut, subdivide, merge, fill, symmetrize and more, with mirror and smooth that update as you work.
- Build a skeleton from a humanoid template or bone by bone; each part follows its bones automatically, and you can see what a bone moves.
- Paint parts and faces from a color palette, trace over front and side reference drawings, and bring models in and out as OBJ files.
- Right-click a figure made in Blender lite and choose Edit 3D model to change it; its poses stay in every frame.
- Every modeling change is checked: one that would break the model's surface (a loose point, an edge shared by three faces, a bow-tie) is undone with an explanation, so models always stay clean.

## [1.1.0]

Make 3D: turn your stick figures in depth

### Added

- Make 3D: right-click any stick figure and choose Make 3D to turn it in depth with Rotate figure and Turn / tilt. It looks the same until you turn it, curved parts included.
- Make whole group 3D: turn a figure built from many joined pieces, like a Pivot character, as one solid figure. Give it a side-view frame from a turnaround to take depth from the drawing.
- Make free 3D joint: right-click a part of a 3D figure to pose it in depth on its own.

## [1.0.0]

The first StykNowdz release: new segment shapes and curves

### Added

- Build a part as a Triangle that tapers to a point (flip it or turn it into a right triangle), an Ellipse (or half ellipse), a Polygon with 3 to 256 sides, or a Trapezoid with its own Start and End thickness and an optional rounded start or end, to shape muscles or fake depth.
- Bend a round line, square line or trapezoid into an arc with the new Curve setting.
- Stick Nodes projects keep their triangles, ellipses, polygons, trapezoids and curves when you import them.
- Everyday Props · Pivot 3D: 30 editable everyday objects with working hinges and wheels for your animations.
- Vehicles · Pivot 3D asset pack with twelve editable vehicles, spinning wheels, steering and opening parts.
- Named poses for articulated figures, with detailed controls that can be shown when needed.
- Change individual colors on 3D figures from the Colors palette.
- Keep several projects open at once in tabs, each with its own undo history, and switch between them with a click or Ctrl+Tab.
- A new Home page to start an animation in landscape, vertical or square, reopen your projects and organize them with pins and folders.
- Five short interactive tutorials that guide you step by step through the canvas, posing, the timeline and the panels.
- Right-click a joint and choose Disconnect segment to turn that part of a figure into a figure of its own.

### Changed

- StykNowdz is a free, open-source edition of StykAnimate 1.2.5 under the GPL-3.0 license.
- Automatic updates are off. New versions are posted on the StykNowdz GitHub page.
- Ctrl-dragging a node that uses IK stretches it like any other node.
- A calmer top bar: the menus are in the app menu, and your open projects take their place.

### Fixed

- Fixed an error when deleting your last color palette.
