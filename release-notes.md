# StykNowdz 1.7.3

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

StykNowdz is free and open source, built on StykAnimate under the GPL-3.0 license.

Installed with Setup or the Linux AppImage? StykNowdz updates itself: it checks when it starts, or use Help › Check for updates. Portable copies don't update; download the new version here.
