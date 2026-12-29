# 2D face rig

A 3D Nowdz model can wear a **2D face**: drawn eyes, brows, mouths and extras
painted onto its head's texture and rebuilt for every pose. It combines the
flexibility of a 2D puppet's face (any drawing, lip-sync shapes, smears, anime
eyes) with a head that turns in 3D, and it costs one texture.

It sits beside the other two ways to build a face (docs/BLENDER-LITE.md, "Face
sets" and "Face rig"): swap sets of modelled parts, and face bones that pull the
skin. All three can be used on one model.

## Model

`src/face-rig.mjs` owns the data and the picture; it has no DOM and runs on any
thread.

A face belongs to one texture (`face.texture`, the head's) and lists up to 24
**features**, each a box on that texture: centre `x`, `y` and size `w`, `h` in
UV units (v up, as the model's UVs), `angle` in degrees. A feature has a kind
and up to 24 drawn **states** (PNG data URLs, drawn to fill the box):

| Kind | A state holds | Posed by |
| --- | --- | --- |
| `eye` | `under` (the eye white, also where the pupil can show) and `over` (lids, lashes); the feature's `pupil` is one drawing (`size` a fraction of the width, `range` how far it moves) | state, look `x`/`y` (-1..1) |
| `brow` | `over` | state, raise `r` and tilt `a` (-1..1) |
| `mouth` | `over` (the starter set is named for lip-sync: Rest, Smile, Frown, Open, A, E, O, U, M) | state |
| `extra` | `over` (blush, sweat, tears…) | state, opacity `o` (0..1; hidden at rest) |

A feature with `mirrorOf` shows another feature's drawings flipped (a right eye
following the left until it is drawn on its own). Its look still means the same
direction on screen, and a brow tilt mirrors, so equal values look symmetric.

A feature with `layer: true` (StykNowdz, "Face from layers" below) holds
*layers*: drawings the texture's size, painted on its UV layout. Its box shows
its own part of them, never turned or mirrored (its angle is 0 and nothing
mirrors it), and an eye's pupil (the iris layer) slides as a whole by its look,
`range` a fraction of the box. An eye may name a control bone, `control: {bone,
parent}` (joint ids of the bone and of the bone it hangs from), whose aim adds to
its look on the stage.

`readFace` cleans a stored face: unknown kinds, broken images and dangling or
chained mirrors go, numbers are clamped, and a face whose texture is missing is
dropped. 3D Nowdz models keep it as `model.face` (model.mjs `readModel`), and
`modelToFigure` copies it to the figure's spatial mesh with its texture id
turned into the texture slot (`spatialMesh.face`).

## Posing

A posed object holds `_stykFace`: per feature id, `{s, x, y, r, a, o}`. Missing
values are rest (first state, looking ahead, level, extras hidden) and are not
stored, so a face at rest saves nothing. Between keys the numbers tween and
states hold until the next key (`interpolateFace`; on the engine
`styk-eval/src/face.rs`, which writes the tweened values into the frame the
editor reads).

Editor commands (the engine session's, `styk-edit/src/face.rs`; the reads `face`
and `faceValues` are `src/editor-face.mjs`):

- `setFaceValues(patch, {linked})` changes values on the selected figure as one
  undo step, or as part of a `beginDrag`/`commitDrag` gesture. With `linked`, a
  change also applies to the features mirroring or mirrored by it, and to a
  side linked with it (`link`): a face from layers links its right eye with its
  left when the eye rig pairs them (`eyes.pair`), and its right brow with its
  left when the brow rig does (`brows.pair`), a brow's tilt turned the other way
  so both tilt alike. Unpaired sides stay apart. The face panel's Both sides
  together shows linked sides as one row (Eyes, Brows), and each unlinked side
  under its own name (Left eye, Right eye).
- `blinkFace(closed)` keys the eyes closed at the playhead and back to their
  state two frames on, leaving the playhead where it was.
- `resetFace()` puts the face back to rest; `faceValues()` reads what shows now.

Auto key applies as for any pose change.

## Lip sync

A voice clip on the audio timeline can be spoken by a figure (StykNowdz,
`src/lip-sync.mjs`): right-click the clip, **Lip sync**, and pick who speaks.
The app listens to the recording and puts the mouths it hears on the clip:

    clip.lipSync = {uid, language, words, corrected, cues: [{at, sound}, {at, mouth}, ...]}

- `at` is in the recording's own seconds, so the mouths move, trim, split and
  copy with the sound. `sound` is a shape Rhubarb Lip Sync names (A closed to H,
  X silence); `mouth` is a mouth picked by name in its place.
- While the clip plays, the engine shows the mouths over the pose
  (`styk-eval/src/lip_sync.rs`, before sway and effects), in playback, exports
  and the frame on show. **No key is made**: dozens of pose keys would hold the
  body too, and leave nothing to animate between. In silence, and where nobody
  speaks, the pose's own mouth shows, so a keyed Smile returns between words.
- Each frame shows the cue at its middle. Lips that close (m, b, p) or touch the
  teeth (f, v) for less than a frame show on the frame they fall on.
- A sound shows the first of its mouths that is painted: closed M; nearly closed
  E; open Open, A, E, O (not E first: with B on E too, most of a line would be
  one mouth); wide A, Open, E, O; rounded O, A, Open, U; puckered U, O;
  f and v F, E, M; l L, E, A, Open. The closed ones fall back to Rest. F and L are
  optional extra mouths. A face with only Rest and Open still opens and closes,
  and mouths painted later are used without listening again.
- In the face panel, picking a mouth while the figure speaks changes the sound
  at the playhead (`setSpokenMouth`), not the pose.
- `setLipSync(id, value)` (`styk-edit/src/audio.rs`) stores it, one undo step;
  the change event says `lipSync` when the frames change with the audio.

It knows English words, and guesses at a name it never heard. The recording's own
name helps it (`wordsOfName`: `…-what-is-lumina.mp3`), and `words` keeps what it
heard. **Fix the words…** shows them in the clip's properties; correcting them
(`corrected`) has it listen again for those words. The cues are then smoothed
(`heardCues`): lips round early for the l of "loo", a breath after an open mouth
trails off on it, and a gap in the sound closes the mouth.

**Not in English** listens to the sounds alone instead of English words. The
listening runs on the computer, with nothing sent anywhere: the desktop's
`AudioService.lipSync` decodes the recording with the bundled FFmpeg and runs the
bundled Rhubarb Lip Sync on it (`npm run build:lip-sync` stages it in
`build/lip-sync`; `scripts/stage-lip-sync.py` pins the release). It hears up to
ten minutes at a time. The web app has no such program, so it shows lip sync made
on the desktop but cannot make it.

## Pictures

On the engine (this branch), the face is not composed into a new picture. Its
drawings are images of the document, loaded with the mesh (`FacePlan`), and the
stage lays each over the faces that show the face's texture as a *decal*
(`styk-eval/src/face.rs` `decals`, styk-draw `F_TEXTURE` mode 1): placed, turned
and flipped as the composer below places them, an eye's pupil cut to its white,
a brow raised and tilted, an extra at its opacity. Both renderers blend a decal
over its face at the same depth (`prim.wgsl` `shade_decal`, styk-raster
`decal_texel`), and a face in a toon shadow darkens it too. The composer below is
what 3D Nowdz's own preview still uses.

Each distinct combination of a face, its base texture and values is one
picture. `faceRecipe` lists what to draw and a key naming exactly that picture
(values rounded to 1/256); the mesh's texture URL for the face's slot becomes
`stykface:<key>` (spatial-mesh.mjs `faceTextures`), so the renderer's image
caches, raster keys and invalidation treat it like any image.

`src/face-compose.mjs` keeps recipes by URL (the latest 512, per thread) and
paints a URL into an ImageBitmap on an OffscreenCanvas: the base texture, then
each feature in order (an eye: white, the pupil cut to the white with
`destination-in`, then the lids). Decoded drawings are kept (96 at most). No
PNG is encoded. `ImageResources.preloadImages` composes face URLs instead of
fetching them.

Drawables made on one thread and decoded on another (the stage's preview image
worker) carry the recipe with the image item (`faceRecipe`), and the loader
registers it before painting. The stage's image batch includes textured meshes
(`frameMeshTextureDrawables`), so a face picture stays decoded while it shows.

## Face from layers (StykNowdz)

The tutorial way of rigging 2D eyes in Blender, in 3D Nowdz
(`src/modeler/face-layers.mjs` keeps the data, `src/modeler/face-layers-ui.mjs`
the panels). The face part's texture is the face without its eyes; every other
piece is a texture of its own, painted in any art program over the face's UV
layout (Texture ▾ › Save UV layout) and opened as a texture, so it lines up
with no placing:

| Piece | Pictures | On the stage |
| --- | --- | --- |
| Eye whites | one, both eyes | under the iris, which shows only inside them |
| Iris | one, both eyes (pupil and highlight painted on it), or a single pupil on its own picture | slides by the look or the eye's control bone |
| Eyelids | one per state, both eyes in each: Open, Half, Closed; Wink.L and Wink.R for winks | the eyes' states; Blink uses Closed |
| Brows | one picture of both (Normal); optional shapes (Angry, Sad, Surprised, Worried) | raise, tilt and bend by their bones |
| Mouth | one per shape: Rest, A, E, O, U, M, Smile, Frown | the mouth's states |
| Blush, sweat | one each | faded in by opacity |

Right-click the face part (`facePart`, a part named Face or Head) for
**Eyelids…** (the eye whites and iris first, then the eyelid states),
**Brows…**, **Mouth…** and **Blush & sweat…**: small panels with a row per
state, its name (click previews it, double-click renames; Enter keeps, Esc puts
back) and the texture it shows. A panel closes on Esc or a press anywhere in 3D
Nowdz outside it, and stays closed: changing the face afterwards (painting a
picture, Replace image) doesn't open it again. The first one opened makes the face: on the texture most of the part's
faces show, or, with none, the part is laid out for a face (`faceUnwrap`) on a
new 2K texture with its colours baked in; a mirrored part is made whole first,
so each eye has its own side of the texture. Empty slots are filled from texture
names (`fillFromNames`: EyeWhites or Sclera, Iris or Pupil, each state's name;
**Match names** again later), so naming pictures Closed or Wink.L is enough.
**Paint** on a row paints its picture in the Draw tab without leaving the app
(`paintLayer`): over the face, locked (with the eye whites, and an iris painted in
place, under eyelids and the iris), with the face's UV layout on top, so it is
painted where it goes; an empty row gets a clear picture the face texture's size
on no faces first (`newLayerTexture`), and a single pupil a square of its own.
Done paints it into the texture, and 3D Nowdz measures the face again when it
opens. **Open pictures…** adds image files as textures on no faces and fills the slots
they are named for, and each row's picker can **Open picture…** into that slot
(the UV editor's Open would put a picture on the part's faces instead).

The model keeps texture ids (`model.face` with `layers: true`: `eyes {whites,
iris, lids, reach, boxes, bones, pair}`, `mouth {states, box}`, `extras`,
`names`), so each picture is stored once and Replace image updates the face. The
boxes are measured from what is painted (`measureLayerFace`, on the pictures'
alpha at up to 512 px): each eye's around the whites and every eyelid state on
its side of the model's middle (`textureMiddle`), so the two irises look on
their own; the mouth's around every shape; each extra's around its picture.
They are measured again when a layer, its picture or its resolution changes.
The iris may also be the tutorial's single pupil, one iris painted anywhere on
its own picture: when most of its paint lies outside the whites
(`paintedShare` under a half), it is a single pupil (`irisStamp`), drawn trimmed
to its painted part (`irisCrop`, `irisAspect`) at the middle of each eye's whites
(`whiteBoxes`), **Iris size** (`irisSize`, 50% by default) of their width; the
figure's eye has `pupil.at`, `crop` and `aspect` (`styk-eval face.rs` `Stamp`).
`layerFeatures` turns the face into the features above (`eyeL`, `eyeR`, `mouth`,
`blush`, `sweat`, all `layer: true`) for the figure, with the pictures.

### Brows

**Brows…** holds the brows picture (its first row, Normal, both brows in one
picture) and any shapes (a shape is picked on the stage like a mouth's). Each
side's brow is a `browL` / `browR` feature with `layer: true`, its box around
every shape on its side, and its points measured on the Normal picture
(`browPoints`): down the brow's centre line (in each column, halfway between its
painted top and bottom; columns much thinner than the brow are specks), the end
nearest the model's middle is the inner end, the farthest the outer end, and the
point halfway along the line the middle, so an arched brow's middle is on the
arch. The painted brow is the brow at rest: bones add to it.

Bones by name (`isBrowBoneName`, `browRole`), each made a brow control by
**Brow rig…** in its right-click menu or all at once by **Place brow bones**
(Brows… and Brow rig…), which puts them on the points (`facePointAt`: the face
part's point that shows that texture point), hanging from the Head bone:

- **Brow.L** moves the whole brow: turning it tilts the brow, stretching it
  (Ctrl-drag its tip) raises it, a full raise a quarter of the brow's length
  (`BROW_REACH`). On the figure, `control: {bone, parent}`.
- **BrowIn.L**, **BrowMid.L**, **BrowOut.L** bend the brow at its inner end,
  middle and outer end: where each one's tip has gone (`control_look`) moves the
  brow there, up or down and along it, a full bend a quarter of its length. On
  the figure, `bend: [{at, bone, parent}]` (`at` across the brow's box).
- **Pair with** (on Brow.L or Brow.R): the right brow follows the left's bones,
  its tilt and its bends along it mirrored (`pairMirror`), so both pinch toward
  the nose together.

The engine (`styk-eval/src/face.rs` `aims`, `bent_brow`) draws a bent brow in
`BROW_SLICES` slices across its box, each moved by the bend there (straight
between the points, held past the first and last), so neighbouring slices meet.
The 3D Nowdz preview shows a brow's raise and tilt from the stage's values, not
its bones' bends.

### Eye rig

A bone whose name says it is an eye (`isEyeBoneName`: Iris, Pupil, Sclera,
Eyeball or EyeWhites with .L or .R, also _L, -L) gets **Eye rig…** in its
right-click menu: the eye whites and iris pictures, the **Reach** (how far the
iris slides, a share of the eye's box) and, when the other side is rigged too,
**Pair with** the other bone (one bone moves both: the left's, or the right's
when only it is rigged) or **Unpair**. The bone becomes a face bone that pulls no
skin (`face: true`, reach 0), so on the stage it is a face control shown from the
head's face badge. The figure's eye names it (`control`), and the engine adds its
aim to the eye's look (`styk-eval/src/face.rs` `control_look`): the bone's turn
against the bone it hangs from (so turning the head turns no eye) and its
stretch, applied to its rest direction; the tip moving half the bone's length
across or up is a full look. Drag the control to turn it, Ctrl-drag to move its
tip freely.

## 3D Nowdz

A model with a painted 2D face from before keeps it: the head's right-click menu
edits it, and opening a face-from-layers panel offers to replace it. It was added
by **+ › 2D face**, which added a face to the face part
(`facePart`: a part named Head or Face, else the selected one):

1. A mirrored head is made whole, so each side can differ.
2. If the head's front has no texture, it is unwrapped for a face
   (`src/modeler/face-2d.mjs` `faceUnwrap`): faces turned to the front are
   projected from the front into a big square (drawings keep their shape), the
   rest smart-unwrapped into a strip beside it, and the colours baked.
3. The starter places (eyes, brows, mouth, blush, sweat; `starterPlaces`, from
   the face's frame) are found on the texture by casting onto the front of the
   head (`uvAtFront`), sized by measuring the texture around them.
4. The starter drawings (`src/face-starter-art.mjs`) are drawn for each box.

Object mode's **2D face** section (the face part selected) lists the features.
For the chosen one: its states (click to preview, double-click to rename; Paint,
Copy state, Delete state), preview sliders for the look, brows or opacity, and
Place (across, up–down, size, angle), saved as one undo step when let go. Eyes
also set the pupil size and paint the pupil. A mirrored side can **Draw on its
own** (it gets flipped copies of the drawings), and a side can **Mirror** the
other. Previews are never saved. The viewport and UV editor show the composed
face in place of its texture.

**Paint** opens the state in Draw (app.mjs `startTexturePainting`, the same
session as Paint texture): a locked layer with the face around the box under
it, then a layer per image (an eye: Eye white, then Lids and lashes). Done
writes each layer back; a layer left empty removes that image (a closed eye has
no white). Cancel changes nothing.

## Stage

A figure with a 2D face shows the face badge beside its head. Clicking it opens
the face panel (`src/face-panel.mjs`): a look pad, each eye's states and Blink,
brow raise and tilt, the mouth's states, each extra's opacity, Both sides
together (on by default) and Reset face. Drags and sliders are one undo step.
The panel follows the playhead and closes when its figure goes.

## Limits

- One face per model, on one texture.
- A face from layers needs textures: about 20 of the model's 64 for a whole face,
  more with brow shapes.
  2K is plenty for these pictures.
- Drawings are raster images; a feature's box sets their resolution on the
  head (the starter set draws about 256 pixels across the longer side).
- Brow raise and tilt move the drawing; they do not reshape it. Use states for
  very different brows.
