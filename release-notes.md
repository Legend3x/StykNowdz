# StykNowdz 1.8.0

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

StykNowdz is free and open source, built on StykAnimate under the GPL-3.0 license.

Installed with Setup or the Linux AppImage? StykNowdz updates itself: it checks when it starts, or use Help › Check for updates. Portable copies don't update; download the new version here.
