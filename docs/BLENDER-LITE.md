# 3D Nowdz

A 3D modeler inside StykNowdz for making characters and props, which then pose
and animate like any other 3D figure. Open it from the **Model** tab beside
Animate, Draw and Build (it edits the selected model, or starts a new one),
**File › New 3D model**, the command palette ("3D Nowdz"), or right-click a
figure made in it and choose **Edit 3D model**. Opened from the tab it sits
under the band, so Animate, Draw or Build take you back (asking first when
there are changes); the animation's history, Save, Export and menus wait until
it closes.

It needs no new renderer: a finished model becomes an ordinary figure of the
existing 3D engine (`_styk.spatialMesh` skinned to spatial bones, see
docs/SPATIAL-MESHES.md and docs/RIG-CONSTRAINTS.md).

## Using it

| Area | What's there |
| --- | --- |
| Top bar | Object / Edit / Bones modes; Points / Edges / Faces in Edit; Move, Rotate, Scale (keys only on narrow windows); Undo, Redo; Front, Side, Top; perspective or flat view; Frame; File (Save model file, Open model file, Append from model file, Import OBJ, glTF, FBX or STL, Export OBJ, Export GLB, Export FBX, Export STL, Open in Blender and Choose Blender… in the desktop app, Start over); the keyboard button (the controls card); Close (or any other workspace tab: the unfinished model is kept as a draft, see below); **Add to animation** (or **Update figure**) |
| Left | Parts list (click, Shift-click, double-click to rename, ● to hide), Add (Base character and primitives), Duplicate, Delete; the color palette (click to paint, right-click to change a color, + to add one) |
| Right | Properties for the mode: part position, rotation, size, Mirror left and right, Smooth 0–3, Moves with (a rigid bone or automatic); Edit tools; Skeleton tools and the selected bone; View toggles; reference images |
| Controls card | Shown over the viewport when 3D Nowdz opens: the main keys in four groups (Look around, Select, Shape, Bones). "Don't show this when 3D Nowdz opens" remembers the choice on this computer (`localStorage` key `stykNowdz.modeler.hideControls`); the keyboard button in the bar opens it again. Esc, Got it or a click outside closes it |
| Viewport | Right-drag or Alt-drag to orbit, Shift+right-drag to pan, scroll to zoom; click to select; drag what's under the pointer to move it (see Dragging), drag empty space (or Shift-drag) for a box; the status line says what the current tool expects |

### Modes

- **Object**: arrange whole parts. Start from the **Base character** (eleven
  parts with a matching 19-bone skeleton) or a cube, sphere, capsule, cylinder,
  cone, ring or plane. Join parts into one (into the last one clicked, as
  Ctrl+J in Blender; a part in Mirror mode keeps it, asking first when the
  joined parts would be mirrored too), or hide them while working.
- **Edit** (Tab): shape the selected part. Extrude (E), Inset (I), Loop cut
  (Ctrl+R), Subdivide, Merge (M), Fill (F), Delete (X), Duplicate (Shift+D),
  Separate (P), Select all (A), Select connected (L, Ctrl+L), Grow (Ctrl++),
  edge loops (Alt+click), Flip faces, Fix inside-out faces (Shift+N),
  Symmetrize, Merge doubles, and the tools ported from Blender below (Bevel,
  Knife, Dissolve, Merge options, Grid fill, Rip). Points behind the model can't be picked unless
  X-ray is on, as in Blender.
- **Bones**: Humanoid skeleton (fitted to the model's hands, crotch, ankles and toes; see Automatic weights), Add bone, Extrude
  bone (E: from the clicked joint; from a bone's end it continues the bone as its child, from its start it points
  the other way and hangs where that bone does, as in Blender), Delete, Mirror .L to .R; click a bone to select it and drag its
  joints (see Dragging). With one bone selected the model shows what it moves,
  dark blue (nothing) through cyan, green and yellow to red (fully), blended
  smoothly from point to point (see Weight colours). Bones mode sets the skeleton's rest shape: the
  mesh doesn't follow, as in Blender. Posing happens on the Animate stage, or
  as a preview with Pose (see Pose mode). New bones start loose (see Layers).
- **Paint**: paint straight on the model; the paint lands on its textures,
  across seams and from part to part (see Texture Paint).

### Layers

The left panel lists the model as layers, like Procreate's (`renderOutliner` in
modeler-ui.mjs, the model side in src/modeler/layers.mjs):

- **Folders** hold parts and other folders (`model.folders`, `part.folder`).
  An imported OBJ or glTF with several pieces arrives as one closed folder
  named after the file, so a 40-piece model is one row. Ctrl+G (or + › Group
  into folder) puts the selected parts in a new folder; drag rows onto a
  folder to move them in, onto empty space to take them out. Clicking a folder
  selects everything in it; its eye hides it all. Folders left empty go.
- **Parts** have an eye and a lock (`part.locked`): a locked part can't be
  picked, box-selected or moved in the view.
- **Skeleton** lists the **Origin** and the bones nested under the bone each is
  attached to; drag a bone onto another to attach it, onto Skeleton to detach.
  Each bone layer is in one of three states (`bone.state`, armature.mjs
  `boneState`):
  - **Loose** (every new bone: Add bone, Extrude, Humanoid skeleton, Face
    bones): moves only points painted for it, so it can be placed without the
    model reacting.
  - **Grouped** (bones stored before states, and imported rigs): also takes its
    share of the skin by itself (automatic weights), can be moved and painted.
  - **Merged**: locked in place. `mergeBone` freezes the weights of every point
    it moves into painted weights (on a Mirror part also where its other side
    moves the part's own points), and it takes nothing new by itself, so later
    changes to other bones can't shift its share; painting other bones shares
    only what merged bones leave (`paintPoint`). Moving it, or a bone it rides
    on, is refused with a message. A bone and the skin stay separate objects
    (the stage needs the bone to bend the model), so merging means locked with
    its weights frozen. **Unmerge** asks first, with "Don't ask again"
    (localStorage `stykNowdz.modeler.unmergeQuiet`); its frozen weights stay
    until repainted or Back to automatic.
- Right-click any row (or a part, bone or point in the view, with a right-click
  that doesn't move: a right-drag still orbits) for its menu: rename, folders,
  lock, Group to model / Make loose / Merge to model / Unmerge, Extrude, detach,
  delete. **+** at the top adds parts, a folder or bones; the right panel keeps
  only the selected thing's settings.

### Origin

The origin (`model.origin`, the middle of the floor unless moved) is the point
the figure stands on and turns about on the stage: the orange dot there. In
Bones mode it shows as an orange dot with dashed lines to every bone attached
to nothing (those hang off it on the stage) and dashed grey lines between a
bone and its parent where they don't touch (`connections`). Drag the dot to move
it (one undo step); its layer's menu puts it back on the floor or at the
selected bone's start. The figure is exported relative to it
(export-figure.mjs). Updating a placed figure after moving it keeps the model
where it was on the stage: `originShift` moves each frame's root by the
difference, turned and sized as the figure is in that frame
(`replaceFigureDefinition`'s `moveRoot`), in the same undo step.

### Toon look (cel shading)

The anime look from Blender tutorials, built in:

- **Ink outline** (part panel, Look): an inverted hull, the same trick as
  Blender's Solidify modifier with flipped normals and a black back-face-culled
  material. A copy of the part is pushed out by the line thickness and turned
  inside out; only its far side faces the viewer, so it shows as a rim around
  the silhouette and along deep creases. It shares the part's skin, so it bends
  with the bones. `src/modeler/toon.mjs` (`outlineHull`) builds it, and its
  topology is validated like any edit. Open shapes (a plane, a circle) get no
  rim, as in Blender.
- **Toon shadows** (Toon look section): a light fixed to the viewer (side and
  height), a shadow size and darkness. **Shadow colour** picks what white
  looks like in shadow (`model.toon.shade`), and every colour and texture in
  shadow is multiplied by it, as Blender's Multiply mix tints a toon shadow
  (a cool purple or blue for an anime mood); **Auto** goes back to a darker,
  slightly blue version of each colour set by Darkness, which shows only then.
  **Deep shadow** adds a third step, as a three-colour Blender toon ramp has:
  where the surface turns furthest from the light each colour takes the
  shadow of its shadow (`model.toon.deep`); **Deep size** (`deepSize`, 0..1)
  is how much of the shadow it covers, from where the surface faces straight
  away from the light (`toonDeepThreshold`). **Rim light** brightens the lit
  side's edge, where the surface turns away from the viewer, 45% of the way to
  white (`model.toon.rim`, `RIM_LIFT`, like a Blender Fresnel rim mixed over
  the lit colour); **Rim width** (`rimWidth`, 0..1) is how far in from the
  outline it reaches (`toonRimCut`). A textured face's picture is brightened the
  same way. **Soft edge** (`softness`, 0..1) puts three steps between lit and
  shadow, a quarter, half and three quarters of the way to the shadow, like a
  Blender Color Ramp with more stops (`toonSoftWidth`: the lightness they spread
  over, `toonLevels`, `softColor`); 0 keeps the crisp edge. **Shine** (part
  panel, Look) gives a part a glint where the surface turns toward halfway
  between the light and the viewer, 75% of the way to white (`SHINE_LIFT`, like
  a Blender specular step on hair or eyes); **Shine size** (`shineSize`, shown
  once a part shines) sets how big it is (`toonShineCut`). **Casts shadows**
  (part panel, Look) makes a part throw its shadow along the light onto the rest
  of the model, as bangs shadow a forehead (Blender's shadow-casting lamp; the faces
  behind are cut along the shadow's outline, and a casting triangle never shades
  its own neighbours). Takes shadows has no say in it, as in Blender, where an object's
  shading and its shadow are separate: a part with Takes shadows off casts, and
  takes the shadows cast on it while staying evenly lit everywhere else, so a
  flat drawn face still gets the bangs' shadow (`flat` in `BandCuts::tones` and
  `toonParts`). On the stage the light can be keyed: the figure gets a hidden
  Light control bone and a Light choice in the Choices section (As modelled,
  From the left, Front left, From the front, Front right, From the right, From
  behind), so a pose turns the light round the character (`LIGHT_SIDES`: each
  tenth of the bone's length longer is a further 36° to the right).
  On the stage
  (`src/spatial-mesh.mjs`), each vertex gets a smooth normal from the posed
  mesh, and triangles that straddle the lit/shadow cut-off are split along the
  exact line, so the edge is a clean curve rather than a staircase of faces.
  Shadow colours are worked out from the colours shown
  (`src/toon-shading.mjs`), so recolouring a figure recolours its shadows.
  Parts with **Takes shadows** off, and all outlines, stay flat.
- **Toon preview** (View) shows 3D Nowdz's viewport the same way.
- **Line weight** (Edit mode, *Toon look of selected points*): each point's
  outline thickness factor (0–4; 0 = no line, 1 = the part's thickness).
  **Taper** thins it from the selection's root (where it joins the rest of the
  mesh) to 0 at the far end, for sharp hair tips and lashes (`taperWeights`).
- **Colour from the part** (Look): instead of one ink colour, each outline face
  takes a darker shade of its own face's colour (`inkColor` in
  toon-shading.mjs, *Darken* 0–1), for coloured line art. Shell faces carry
  `ink`; on export each (colour, darken) pair becomes one stage colour.
- **Shading normals** (Edit mode, same section): custom normals for toon
  shadows, like Blender's Normal Edit / Data Transfer tricks for anime faces:
  *Face front* (the model's front), *Face view* (the current view), *Like a
  sphere* (away from the part's middle: soft shadows without nose and cheek
  bumps), *Flatten* (one shared normal), *Reset*; *Strength* blends from the
  shape's own normal (`shadingNormals`). They change only shading: outlines
  still follow the shape.
- **Painted shadow** (Edit mode, same section): *Keep lit* and *Keep in shadow*
  lean the selected points toward light or shadow whichever way the light
  falls (the hand-painted shadow map anime models use, such as a shadow under
  the bangs); *Clear* lets them take the light again. Stored per point in
  `vdata.shade` (-1 shadow .. 1 lit), it moves each point's lightness by up to
  `PAINT_REACH` (2), so it wins over any light.
- **Ink lines** (Edit mode, edges selected): *Mark ink line* draws a line along
  edges where no outline reaches, such as a nose, a jaw or cloth folds, in the
  part's outline colour (else the palette's darkest) at three quarters of its
  outline thickness (`partInk`, `INK_SHARE`); *Clear ink line* removes it. The
  edit cage shows marked edges in blue; the toon preview and the stage draw the
  line only beside a face that shows. Stored in `vdata.ink` by edge.

Per-point data lives in `mesh.vdata = {line: {[point]: weight}, normal:
{[point]: [x, y, z]}, shade: {[point]: -1..1}, ink: {[edge]: 1}}` (sparse; missing = default;
Catmull-Clark blends `shade` and both halves of a split edge keep its `ink`; the Blender link carries both). `cleanup` renumbers it with
the points, `atomic` restores it when an edit is refused, transforms turn
normals with the inverse transpose, the mirror modifier and Symmetrize mirror
it, and Catmull-Clark gives new points the mean of their sources (a normal
only where all sources have one). Points added by an edit start at the
default. `readModel` keeps line weights in 0..4 and unit normals on existing
points, and drops the rest.

Stored on the figure as `_styk.spatialMesh.toon = {light, threshold,
strength, flat, shade, deep}` (`flat` lists part groups drawn without shadows;
`shade`, three whole numbers 0..255, only when a shadow colour is picked;
`deep`, the deep shadow's cut-off at or below `threshold`, only when it is on;
`rim`, 0..1, the most a rim-lit normal may point toward the viewer, only when
the rim light is on; `shine`, -1..1, the shine's cut-off, with `shiny`, the part
groups that shine; `soft`, the soft edge's width; `paint`, each point's painted
shadow; `casts`, the part groups that cast shadows; `lightControl = {bone, turn,
height}`, the Light control bone and the model's light, each only when used), the
mesh's `ink` (`[a, b, colour, half width]` per line), plus
`normals` when any point has a custom shading normal; a model
keeps `toon` and each part's `outline` / `shadows` for re-editing.

### Soft select, shear, clipping, circle

- **Soft select (O)**, Edit mode: points within the radius of the selection
  follow the move, rotate, scale, shear or drag part of the way (measured in
  world space). **Falloff** picks the curve, as Blender's proportional editing:
  Smooth, Sphere, Root, Inverse square, Sharp (pulls stay near the selection,
  the jaw-and-chin choice in anime-face tutorials), Linear or Constant
  (`SOFT_FALLOFFS`). Scroll while moving to change the radius;
  a dashed circle shows it. Each point gets its own matrix (`softWeights`,
  `transformMeshEach`). **Connected only (Alt+O)**, as Blender's: distance is
  measured along the mesh's edges and lines from the nearest selected point
  (Dijkstra over faces' edges and traced lines), so only points joined to the
  selection follow: an upper eyelid moves without the lower one passing close
  by.
- **Shear** (Ctrl+Alt+Shift+S or the Edit panel): slants the selection along
  the view's right (or a locked X/Y/Z) by its height in the view
  (`matrix.shearing`).
- **Keep the middle joined (clipping)**, on mirrored parts (on by default):
  points on the mirror line stay there and none cross it (`clipToMirror`).
- **Circle** (Add): one flat disc facing the front, for eye rings (inset it).

### Tracing a shape point by point

The anime-face method ("extrude a single vert"): start from one point and draw
the outline like dot-to-dot over a reference drawing, then fill faces.

| Step | How |
| --- | --- |
| Start | Add › Single point (opens Edit mode with it selected) |
| Next point | E, move, click (pulls a new point out of the selected one), or Ctrl+click where it should go |
| Start a new line | Deselect (Alt+A), then Ctrl+click |
| Join two points | Select both, F; or right-click a point › Connect to…, then click the other |
| Close a shape | Ctrl+click the line's first point while placing points, or right-click an end › Connect to first point |
| Split a line | Right-click a point › Split here (a ring opens there) |
| Face from a ring | Select a closed ring of traced lines, F, or right-click › Fill shape (keeps the ring's order) |
| Fill between two lines | Select both lines, Bridge (Ctrl+E): quads, or triangles where one line has more points; two rings make a tube |
| Grow a strip | Select a traced line (or an open border), E: quads |

The two open ends of each line show as hollow circles, so a gap is easy to
see. In Layers a part with traced lines opens (▸) to list them, each an
**Open line** or a **Closed shape** with its point count (`tracedLines` in
src/modeler/layers.mjs); clicking one selects its points. A filled shape is
part of the surface and leaves the list; a single point on its own isn't a line.

New faces face the viewer unless they touch older faces, whose winding they
follow. On mirrored parts the other half shows dashed, and with clipping on a
point can't cross the middle.

**Data.** A mesh may carry `edges` ([[a, b]]: wire edges, lines with no face
yet) and `loose` ([i]: single points kept on purpose). The topology check adds
W1 (a wire joins two different existing points), W2 (a wire appears once and
isn't also a face edge) and L1 (a loose point exists, is listed once and is
used by nothing else); H7 now accepts points on wires or listed as loose.
Every edit keeps them consistent: `tidyWires` (run by every atomic edit) drops
wires that became face edges, `cleanup` renumbers them, and deletes, merges,
duplicates, joins and symmetrize carry them. Evaluation (`evaluatePart`)
takes only the surface, so traced lines never reach the stage, the outline
shell or export.

### Loops, loop cuts and slides

| Tool | How |
| --- | --- |
| Loop select | Alt+click an edge: a loop through quads, a whole open border (the outer edge of an eye ring), or a traced line through points with exactly two lines (stops at forks and ends). Shift+Alt+click adds |
| Loop cut | Ctrl+R, point at an edge, scroll (or + and -) for more cuts (up to 16, spaced evenly), click. A single cut then slides with the pointer along the ring; click or Enter places it, right-click or Esc leaves it in the middle |
| Edge slide | G, then G again: the selected points slide along their edges toward the pointer, all by the same share of their edges, so they stay on the surface (`slideNeighbours`, `slideMesh`) |
| E then S | G, R and S during a move, rotate or scale switch to the other one, starting over from where the selection began. Cancelling an extrusion's move keeps the new faces where they were made (E, right-click, S works as in Blender); a traced point's extrusion is undone instead, since a point on top of another is a trap |

`edgeRing` returns the ring end to end, every edge pointing the same way, so a
cut at `t` is at the same place on every quad.

### Dragging

Click and drag works like moving a node in the animation (no key needed):

| Drag | Bones mode | Object mode | Edit mode |
| --- | --- | --- | --- |
| A joint (a bone's end, or a child's start joined to it) | Bends that bone around its start, keeping its length; the bones below follow rigidly | | |
| Ctrl + a joint | Stretches: the joint follows the pointer, the bones below ride along | | |
| A bone's middle | Joined to its parent: bends it. Free: moves it with everything below | | |
| Ctrl + a free bone's start | Moves the start alone | | |
| A part / a point, edge or face | | Moves the selected parts (selecting it first) | Moves the selection (selecting it first) |

Drags move in the view's plane (use Front or Side for clean poses), Shift
snaps, release finishes, Esc or right-click cancels, and each drag is one undo
step. G, R and S still work for axis locks and exact moves.

### Transforms

G, R and S (or the buttons) start a move, rotate or scale that follows the
pointer. X, Y or Z locks to an axis (again to unlock), Ctrl snaps (0.05 units,
15°, tenths), click or Enter finishes, right-click or Esc cancels. Extrude moves
the new faces along their normal; when that points at you, drag up to push it out.

Typing a number replaces the pointer, as in Blender: units along the locked
axis (X when none) for G, degrees about the locked axis (the view's when none)
for R, a factor for S and Shear. `-` flips the sign, Backspace takes off a
character, and the status line shows what is typed. `G Z 0.5 Enter`,
`R Z 90 Enter`, `S 1.5 Enter`; E then `Z -0.03` pushes a fresh extrusion in.

### glTF (.glb / .gltf) with bones

**File > Import OBJ, glTF, FBX or STL** reads glTF 2.0: a `.glb`, or a `.gltf` chosen
together with its `.bin` files (data-URI buffers work too). Written from the
glTF 2.0 specification:

- Each mesh becomes a part. Triangles of all its primitives come in at the rest
  pose: a skinned mesh is placed with the file's own joint matrices and inverse
  bind matrices (the skinning sum), others by their node's world matrix. Points
  the file split along UV or normal seams are welded back (1e-6), the file is
  repaired (`repairImportedMesh`, below), and the result is checked like any edit.
  Triangles stay triangles (Tris to quads, Alt+J, joins them).
- Base colour factors become palette colours (sRGB); a material with no base
  colour image but an emissive one and a non-zero emissive factor (a toon or
  unlit setup, which Blender exports as a black base colour) takes its emission
  as colour and image. Morph targets, animations and compressed files (Draco,
  meshopt) aren't read; a file that requires an extension says so.
- Bones come from the skins the meshes use (an armature no mesh uses, such as a
  second one of face controls or a leftover metarig, brings nothing), and only
  the joints that move points, as Blender's "Deform bones only", plus the other
  side's twin of each (`thigh.R` for `thigh.L`, for a half model): a control rig's
  helpers and controls (Rigify's ORG-, MCH-, IK targets) stay behind. Each bone
  hangs from its nearest kept ancestor, or through a helper chain from the kept
  bone named like the helper (Rigify's DEF-upper_arm.L sits under ORG-shoulder.L:
  its parent is DEF-shoulder.L). Names lose `DEF-` and a shared `mixamorig:`
  prefix (when that names no two bones alike), and Blender's segment numbers move
  before the side (`thigh.L.001` → `thigh.001.L`) so both sides pair up. Head at
  the joint; tail from `extras.tail` (3D Nowdz's own exports), else the kept
  child lying along the joint's +Y axis (Blender's bone direction), else the
  middle of its kept children, else along +Y for half its parent's length.
  Imported bones join any the model already has.
- Half models: Blender exports only the modelled side when its Mirror modifier
  isn't applied (as when an Armature modifier comes first). With a skeleton that
  has both sides, a part all on one side of the middle, with no other part
  mirroring it, that touches the middle or has 80% of its weight on one side's
  bones whose twins move nothing in the file, comes in with Mirror on.
- The file's weights stay on the points (`mesh.vdata.skin`, bone ids), from
  every set of joints (`JOINTS_0`/`WEIGHTS_0`, `JOINTS_1`/`WEIGHTS_1`, …), so a
  point keeps more than four bones (see "Vertex groups and stored weights"). The
  animation and **Export GLB** use them (`partWeights`, the strongest four);
  points without them (new points from edits, a mirror modifier's other half)
  get automatic weights.

**File > Export GLB (with bones)** writes the visible parts, evaluated (mirror,
smooth), as triangles with smooth or custom normals, one material per palette
colour (linear factors), and with a skeleton a skin named Armature: one joint per
bone, +Y along the bone like Blender's exporter, inverse bind matrices, up to
four weights per point (the strongest four, normalised: `limitTotal`). Bone tails ride along in `extras.tail`, so
a model exported and imported again keeps its exact skeleton.

### FBX with bones

**File > Import OBJ, glTF, FBX or STL** reads binary FBX of version 7 (7.0 to
7.7, 32- and 64-bit; compressed arrays are inflated by `src/zlib-sync.mjs`),
as Mixamo, Unity and Unreal asset stores, Maya, Prisma3D and Blender write it
(`src/modeler/fbx-format.mjs`, written from the published structure of the
format and Blender's own reader). A text (ASCII) FBX says to export it as binary.

- The file's axes and unit come from its GlobalSettings (`UpAxis`, `FrontAxis`,
  `CoordAxis` with their signs, `UnitScaleFactor` in centimetres), so a Z-up or
  centimetre file (Mixamo's) stands up at its real size in metres, as Blender's
  importer reads it.
- Each mesh becomes a part, its polygons kept as they are (quads stay quads).
  A node's place is composed as FBX does (translation, rotation offset and pivot,
  pre-rotation, rotation in its own order, post-rotation, scale offset and pivot,
  scale) with its geometric transform on the mesh only. A skinned mesh stands
  where its skin binds it (each cluster's `TransformLink` · `Transform`), not
  where its node was left, so a file saved mid-animation still comes in at rest.
- Materials (in the order the mesh's material indices count them) give palette
  colours from `DiffuseColor` (linear, as glTF's); a material's diffuse picture
  becomes a texture, from the file itself (a Video's `Content`) or from a PNG or
  JPEG chosen together with the FBX by its file name, with the first UV set
  (FBX counts V from the bottom, as 3D Nowdz does). Other picture types (TGA,
  PSD) leave their faces coloured.
- Bones are the LimbNode nodes and every node a skin cluster links; the bones
  that move points (and their twins) are kept, named, parented and given tails
  exactly as for glTF (above), with each head at its bind place. The clusters'
  weights stay on the points. Animations, blend shapes and cameras aren't read.

**File > Export FBX (with bones)** writes binary FBX 7.4, Y up, one unit a metre
(`UnitScaleFactor` 100): the visible parts, evaluated, as polygons with smooth or
custom normals; one material per palette colour (linear) and one per picture,
the picture embedded; with a skeleton, one LimbNode per bone (+Y along the bone,
as Blender's exporter), a skin with one cluster per bone that moves the part
(the strongest four weights per point, normalised) and a bind pose. Each bone's
tail is a `StykTail` property, so a model exported and imported again keeps its
exact skeleton. The file id, creation time and footer are the fixed ones
Blender's exporter writes.

### STL

STL (`src/modeler/stl-format.mjs`) holds triangles only, with no colours, parts or
units. Import reads binary STL (a file whose size matches its triangle count,
whatever its header says) and ASCII STL into one part named after the file, in
the first palette colour, its repeated corners joined into shared points and
checked like any import; one unit is a metre, as Blender reads it, so a model
drawn in millimetres comes in large (the import message says to scale it).
**File > Export STL (for 3D printing)** writes the shown parts' evaluated surface
as one binary STL, each face split into triangles with its normal.

### Open in Blender

**File > Open in Blender** (desktop app) hands the model to the person's own
Blender and brings their changes back every time they save there (Ctrl+S) or
press **Send to 3D Nowdz** in Blender's sidebar (N > 3D Nowdz). Nothing leaves
the computer and nothing is installed into Blender.

- `desktop/blender-bridge.cjs` finds Blender (the one chosen with **File >
  Choose Blender…**, else the installer's `Blender Foundation\Blender x.y`
  folders newest first, Steam, the Microsoft Store alias, /Applications, Snap,
  PATH), writes a session folder in the temp folder (`outgoing.json` and a copy
  of `desktop/blender/styk_link.py`, since Blender can't read inside the app
  archive) and starts `blender --python styk_link.py -- --styk-session <folder>`.
  It watches `incoming.seq` (plus a 1.5 s poll) and tells the window; the
  renderer reads `incoming.json`. Folders older than two days are swept.
- `src/modeler/blender-link.mjs` is the format, both ways, in 3D Nowdz's space
  (the script converts Y up ↔ Blender's Z up: (x, y, z) ↔ (x, −z, y)). Parts go
  as their own mesh in object space with their transform, so quads, n-gons and
  wires survive; **Mirror** (about a locked "3D Nowdz Middle" empty at the
  world's middle), **Solidify** (offset −1) and **Smooth** (Subdivision Surface)
  become live Blender modifiers and come back as settings. Creases, line weights
  (`styk_line`) and custom normals (`styk_normal`) ride as attributes; bones
  become an armature with Strength and Reach as bone properties; every part
  gets the weights the animation uses as vertex groups, and its Armature
  modifier takes the model's **Preserve volume** (`preserveVolume` in the
  document; switched in Blender, it comes back); reference images become image
  empties where 3D Nowdz shows them.
- Coming back, objects and bones are matched by a key (new ones get their own),
  so a renamed bone keeps its id and the animations on it. An object Blender
  didn't change leaves its part exactly as it is in 3D Nowdz (edits made here
  meanwhile survive); a changed one takes Blender's mesh, transform and
  modifiers and keeps the 3D Nowdz-only settings (outline, shadows, Moves with).
  Anything Blender can't express as those three modifiers (Bevel, Boolean,
  Remesh, Array, Displace…, or a text, curve or metaball object) comes back
  **baked**: its final shape (Armature modifier left out). Boolean cutters,
  guide curves with no surface, cameras, lights and empties stay in Blender.
  Weights painted in Blender are kept on the points; points whose weights are
  what 3D Nowdz would give anyway stay automatic. The whole merge is one undo
  step. Up to 2 million points come back (Decimate in Blender for more).
- The link outlives the Model tab: changes saved while it's closed arrive when
  it opens again. A reply for another model is refused.

`.github/workflows/blender-link.yml` checks this against real Blender releases
(3.6, 4.2, 4.5 and the newest): `scripts/blender-link-stress.mjs` sends Juniper,
`scripts/blender-link-stress.py` stands in for a person in Blender (a bevelled
sword painted to the hand, a Boolean-cut mirrored pauldron, a remeshed and
displaced stone pedestal, a 3D text nameplate, a curve scarf, an Array of studs
bent round the waist, a second Smooth level on the head, creases, a new bone, a
rename, weaker shoulders, a deleted part), then the reply must merge, become a
posable figure whose sword follows the forearm, and a second untouched round
trip must change nothing. Under Xvfb it also saves with Ctrl+S's operator in a
real Blender window.

### Blender tools

Blender's own tools, run inside 3D Nowdz with no Blender window (desktop app):
**Remesh** (voxel), **Decimate** (keep a share of points, or merge flat areas),
**Boolean** (Cut, Join, Keep overlap; select the part to change, then the other),
**Smooth and sculpt** (Smooth, Laplacian smooth that keeps volume, Corrective
smooth to relax points, and Displace bumps with a Clouds, Cells, Marble or Grain
pattern), **3D text**, and in Edit mode a **Tube** through a selected row of
points (closed loops make rings; Taper thins it towards the end). Each is one
undo step. **Colour for new parts** picks the colour they are made in from the
model's palette; its **+** opens a colour picker, and the colour chosen joins the
palette (one undo step; a colour already there is picked instead).

- The engine is `desktop/blender/styk_engine.py`, run by
  `desktop/blender-engine.cjs`: on Windows it is Python 3.13 with Blender's
  `bpy` module shipped in the app (`resources/blender-engine`, built by
  `scripts/build-blender-engine.mjs`); elsewhere, or without it, the person's own
  Blender (`blender -b --factory-startup`, found as Open in Blender finds it).
  One process stays running and answers one request at a time: a request is a
  JSON line on stdin naming a request and a result file, the answer one
  `@@styk-engine {...}` line on stdout. A tool running past 10 minutes is
  stopped; a stopped engine restarts on the next request.
- A request is the link document above with only the parts the tool needs (no
  bones or reference images), built by `styk_link.build`; the result is read by
  `styk_link.collect`, so tools and Open in Blender share one conversion
  (`src/modeler/blender-engine.mjs` merges it with `readBlenderPart`). A changed
  part keeps its name and its 3D Nowdz-only settings (outline, shadows, Moves
  with) and comes back baked (Mirror, Smooth and Solidify applied, since a
  Remesh or Boolean works on the finished shape); painted weights go back to
  automatic. A Boolean's cutting part is removed, or kept hidden.
- `scripts/blender-engine-check.mjs` runs every tool on Juniper through the real
  engine; `.github/workflows/blender-link.yml` runs it in Blender 3.6–newest and
  on `bpy` alone, and `build-windows.yml` runs it on the packaged app's engine.

### Depth buffer

The viewport works out every face's colour on the CPU (lighting, toon shadows
cut along the exact shadow line, outline shells), then draws the coloured
triangles through a hardware depth buffer (`depth-pass.mjs`, WebGL with
antialiasing) onto a scratch canvas laid over the background, grid and
reference images. Each pixel shows the nearest surface, so parts that pass
through each other (hair through a head, a collar through a neck) meet along
the right line, and outline shells show only at silhouettes, as in Blender.
Projected points carry `d`, the depth value (1 − near/distance in perspective,
affine in screen space, so plain interpolation is exact; toon shadow splits
interpolate it too). Wire view draws edges with the same depth test, so hidden
edges stay hidden. Picking takes the nearest face at the clicked pixel.
X-ray goes through WebGL too, with no depth test: the faces, sorted back to
front, are blended at 55% in one batch drawn in runs (a new run where the
picture changes), so a textured model in X-ray costs about what it does
opaque instead of drawing each textured triangle's whole picture on the CPU
(Leo, 528 faces with 15 1K textures: the page's own work per frame about 53 →
6 ms in software rendering). Setups without WebGL or after a lost context fall
back to filling faces sorted back to front on the 2D canvas.

### Both sides of open meshes

Blender draws both sides of every face. Back-to-front sorting can't hide a
closed mesh's far side reliably and the depth buffer doesn't need to draw it, so a closed mesh still skips its far
side (it's hidden anyway), but an open one (a traced band, half a face, a
plane) is drawn and edited from both sides (`isOpenMesh`, `openOf` in
viewport.mjs, cached per face list). Before, a band folded over itself, such
as an eye ring extruded and moved sideways, lost the half that faced away,
along with its edges and points. Toon outline shells stay one-sided.

### Blender's modeling tools

Ported from Blender's own source (GPL-2.0-or-later, compatible with this
project's GPL-3.0-or-later): `source/blender/editors/mesh/editmesh_tools.cc`,
`editmesh_rip.cc`, `editmesh_knife.cc` and `bmesh/operators/` (`bmo_dissolve`,
`bmo_fill_grid`, `bmo_bevel`). The behaviour follows Blender; the code is a
smaller rewrite for this mesh format (src/modeler/mesh.mjs), each edit atomic
and validated like the rest.

| Tool | Keys | What it does |
| --- | --- | --- |
| Dissolve | Ctrl+X | By select mode. Points: the faces around each point become one face without it (a point in a line joins its two edges). Edges: the faces on both sides become one; ends left joining two edges go too (Blender's "Dissolve Vertices" option, on by default). Faces: each touching group becomes one face; a group around a hole is refused |
| Merge | M (menu) | At Center, At First, At Last (selection order), Collapse (each connected group at its own centre), By Distance (selection, or the whole part) |
| Grid fill | Edit panel | A selected closed ring of open edges (a hole or a traced outline), even point count: quads, Span × (ring/2 − Span). Start at the sharpest corner; Span from the next sharpest corner, else ring/4 (`gridFillLayout`). Inner points: a Coons patch of the four sides (Blender blends rails slightly differently). Span and Offset can be changed afterwards in the Edit panel (redoes the fill, like Blender's Adjust Last Operation) |
| Rip | V | Selected edges with faces on both sides: the side nearer the mouse gets its own points, then follows the mouse. Ends inside the surface stay joined (a slit); a line reaching the border cuts through |
| Bevel | Ctrl+B, Ctrl+Shift+B | Edges: a strip at right angles `width` from the edge (Offset mode, slide clamped at 95% of the edge), rounded by Segments (scroll; quadratic profile toward the old corner). Faces between two bevelled edges get the meeting point of the offset lines; corners left open are closed with one face; a corner left joining two edges is dissolved (the cube-corner pentagons). Points: each selected point is cut off by a face |
| Knife | K | Click points on edges, corners or anywhere on a face (Ctrl: edge middle); the cut starts and ends on an edge or corner, points inside a face become corners of the cut through it (in from an edge, through a point and back to the same edge cuts a notch), and between points the cut follows the straight screen line across faces. Backspace removes the last point, Enter/Space cuts, Esc or right-click cancels. A face seen edge-on (the wall of a recess or a step straight down the view) has no area on screen; the cut goes down it to its far edge under the same spot, once per wall, so a line across an inset and pushed-in panel cuts its walls and floor too. Clicks inside a face (away from edges) aren't supported yet |

| Smooth | Edit panel | Each selected point moves Factor of the way to the mean of its neighbours, Repeat times (Vertex > Smooth Vertices). Border points use border neighbours only; a traced line's ends stay put |
| Triangulate | Ctrl+T | Quads split along the shorter diagonal; larger faces by ear clipping in their own plane (concave faces come out right) |
| Tris to quads | Alt+J | Pairs of selected triangles sharing an edge join when they bend less than Max bend and the quad is convex with corners within 45° + Max shape of square; best pairs first |
| Poke | Edit panel | A point in the middle of each selected face, fanned to its corners |
| Fill holes | Edit panel | Every hole touching the selection with at most Sides corners (0 = any) gets one face |
| Shrinkwrap | Edit panel | Applied once, like the modifier's Nearest Surface Point: selected points move to the closest point on the other visible parts (world space, `shrinkwrapPoints`), then Offset out along that face's normal. Wrap: Along view is the Project mode: each point moves to where a ray from the eye (as the view stood when the tool ran) through it first meets a surface, so a shape drawn in Front view lands where it is seen; a ray that misses leaves its point alone (`rayTriangle`) |

| Hide / Reveal | H, Shift+H, Alt+H | Edit mode: hide the selected points (or all others); faces using a hidden point aren't shown or picked in Edit mode, hidden points can't be selected (refresh drops them), Alt+H shows all and selects what comes back. Stored as point data (`vdata.hide`), so it survives edits, undo and saving; Object mode and the animation show the whole part |
| Edge crease | Shift+E | Selected edges between faces get crease 1 (again: 0). Catmull-Clark (Smooth) blends toward the sharp rules by the crease: edge points toward the edge's middle, a point on two creased edges uses the crease-vertex rule (6p + n1 + n2)/8, on three or more stays put. Each half of a creased edge keeps its crease at the next level, so 1 stays sharp at every level (fractional creases stay a little sharper than Blender's, which decay per level). Stored per edge (`vdata.crease`, 'a,b' keys renumbered with the points) |
| Solidify | Object panel | Like the modifier with Offset −1: after Mirror and before Smooth, a second layer Solidify units inside along the point normals, faces reversed, joined along open edges by a rim (closed surfaces get an inner shell only). Point data copies to the inner layer (custom normals turned inward) |

Smooth, Fill holes, Tris to quads, Shrinkwrap and Grid fill can be adjusted
after the fact in the Edit panel, like Blender's Adjust Last Operation:
`adjustable()` keeps the state from before the edit, and each change redoes
the edit from it with the new settings (one undo step in all). Inset (Thickness)
and Bevel (Width, Segments) are set with the mouse and then join the same panel
when they finish, so an exact amount can be typed after. Any other edit (a move, a slider, a
paint stroke, a knife cut) ends the panel, as in Blender, since changing it
would undo that edit.

Adding a shape works the same way in Object mode (Blender's Add Mesh panel):
right after Add, the Part panel shows **Add <shape>** with its settings
(primitives.mjs `PRIMITIVE_SETTINGS`), and each change rebuilds it in place:

| Shape | Settings |
| --- | --- |
| Cube, Plane | Size |
| Circle | Vertices, Radius, Fill type |
| UV sphere | Segments, Rings, Radius |
| Cylinder, Cone | Vertices, Radius, Depth, Cap fill type |
| Capsule | Segments, Rings, Radius, Depth |
| Torus | Major and minor segments, major and minor radius |

Fill type is **N-gon** (one face a cap), **Triangle fan** (a middle point
and a triangle to each side) or **Nothing** (open: a tube, or a circle as a
ring of lines to extrude or bridge). Vertices run 3–256; settings outside their
limits come back inside them. The new part is still one undo step.

Vertex slide is GG on points (the existing edge slide). Not ported yet: Bevel
profile shapes and vertex-only corner patches with several segments (an
n-gon closes them), Knife cuts starting or ending inside a face, Rip of a single point,
Grid fill between two separate lines, Limited dissolve.

### Examples

**Start > Examples** opens a finished character in place of the model (asking
first when there is one; Undo brings it back), to take apart or build on. Both
were made in 3D Nowdz with its own tools, driven through the workspace the way
a person uses it, and are kept as model files in `src/modeler/examples/`
(loaded only when opened):

- **Juniper**, an anime-style girl from Base character: Like a sphere face
  normals; eyes from a circle inset twice (iris, pupil) and a mouth and brows
  from planes, pressed onto the face and bangs with Shrinkwrap (Along view) and
  mirrored; bangs and long back hair extruded from the hair cap with typed
  moves and scales; an ahoge bent with typed rotations; a skirt from a
  cylinder with its caps deleted, the hem flared and every other point pushed
  out for pleats, a loop cut and Solidify; collar and bow; boots; toon
  shadows and outlines; a face of swap sets (Face sets, below): Eyes (her own
  eyes as Open, Closed, Happy), Mouth (her own as Closed, Open, A, O, Smile)
  and Brows (her own as Normal, Angry, Worried), from `starterFace` with
  `adopt` and `brows`.
- **Kettle**, a robot from primitives in an A pose: body, head and feet
  bevelled (Ctrl+B, exact width and segments in the panel); a chest panel and
  visor inset and pushed in (E then Z typed); a belt line cut with the knife
  across the recessed panel; arms rotated with R Z 40 typed; loop-cut
  forearms; subdivided hands with extruded fingers; edges creased (Shift+E)
  under Smooth; toon shadows, outlines and a Humanoid skeleton fitted to the
  model; a starter face (Eyes and Mouth swap sets) on its visor.

Selecting faces is selecting their points, so in Faces mode picking both caps
of a cylinder picks every point and with them the sides: delete one cap at a
time (Blender keeps a separate face selection).

### Saving progress, drafts and starting over

An unfinished model is kept **with its project** (`_styk.modelDrafts` in the
document: `new` for a new model, a figure type id for an edit of a placed
one), so saving the project saves the modeling in progress and opening the
project later carries on. The draft holds the model, the camera and where you
were (mode, part and selection, `where`); the undo history stays in memory for
the session only (app.mjs `modelHistories`, per document).

- **Autosave**: while 3D Nowdz is open, the draft is updated within about five
  seconds of a change (checked against the undo stacks) and the project's
  recovery copy is scheduled, so a crash or closing the app keeps it. The
  project shows unsaved changes.
- **File › Save progress** (Ctrl+S) updates the draft and saves the project
  (Save, or Save as for a project never saved).
- Leaving without **Add to animation** (Close or another workspace tab) never
  asks and never loses work. Opening the Model tab again resumes the draft; a
  draft with one part comes back with that part selected.
- **Add to animation** or **Update figure** clears the draft; drafts for
  figures no longer in the project are dropped.
- **File › Save model file** writes the whole model (parts, bones, weights,
  references, textures, the 2D face) as a `.nowdz` file
  (`{"format": "stykNowdz.model", "version": 1, "model"}`), and **Open model
  file** opens one in place of the current model (asking first; one undo step).
- **File › Append from model file…** (Blender's File › Append, `src/modeler/append-model.mjs`) brings parts of
  another `.nowdz` model into this one and replaces nothing: one undo step. A window lists the file's parts (with
  their folders; All parts ticks every one) and its bones parent first. Each appended part keeps its shape, place,
  modifiers, painted data and Look settings; its colors are matched in this palette or added; its textures come with
  their painted layers (a picture this model already has is shared; when they don't fit in 64 textures nothing
  changes). Bones join by name: the bones a ticked part needs (painted weights, Follows bone, its swap set's bone)
  are always ticked, a bone this model has is shown as joining it, and a missing one is added under the nearest bone
  above it that this model has, so Kara's hair chain hangs from your Head. Painted weights and vertex groups
  without a bone move with them. Folders come by name (a sword from Attachments lands in your Attachments; a new
  swap set keeps the choice it showed). The other model's face, glowing marks, toon look and reference images
  belong to a whole model and stay with it.
- **File › Start over** asks once and clears parts, bones and references as one
  undoable step.

Older versions kept a new model's draft in `localStorage`
(`stykNowdz.modelDraft`); the next project to open 3D Nowdz picks it up.

### Mirror mode and Symmetrize

- **Mirror mode (X)** sits at the top of the Edit panel (and as Mirror left and
  right in Object mode). It mirrors across the world middle (X = 0), which is
  where new parts are now added, so tracing on one side shows the other side
  live. Turning it on says which side holds the points, or warns when every
  point is on the middle; Keep the middle joined (clipping) sits right under it.
- **Symmetrize** (Edit panel) copies one side of the world middle onto the
  other, even for a part placed off the middle: it uses the selection's side,
  or the side holding more of the part, and says which side it kept.

**Join to middle** (Edit mode, with Mirror on) moves the selected points onto
the mirror line (world X = 0). `mirrored` shares points on the line between the
halves and drops faces lying on it, so the halves become one piece; clipping
then keeps those points on the line. Turning Mirror on for a part that is all
on one side and touches the line nowhere says how to join it (or that arms and
legs stay apart).

A part with points on both sides of the middle (a whole head, say) is cut at the
line first and keeps its +X side, as Blender's Mirror with Bisect
(`bisectKeepPositive` in `mirrored`): faces crossing the line are clipped, the new
point on each crossing edge is shared by the faces on both sides of it, and the
-X side is replaced by the copy. Copying such a part whole would lay an
inside-out second copy over it whose faces meet the original's along the line in
the same direction, breaking rule H4; applying that, then saving, made model
files that would not open.

`readModel` repairs a stored part that breaks the topology rules
(`repairImportedMesh`, as for imported files, plus out-of-range colours) instead
of refusing the whole file, and the modeler says which parts it fixed.

**Apply mirror** (Blender's Apply on the Mirror modifier) makes the mirrored
half real points of the part and turns Mirror off (`appliedMirror`: the
mirrored mesh taken back into the part's space, weights on the copy resolved
from negated ids to the other side's bones). Turning Mirror off while a half
shows asks: **Keep both halves** applies it, **Remove mirrored half** just
turns Mirror off; dismissing changes nothing.

### Modifiers

- **Mirror left and right** builds the −X half from the +X half (across the
  model's middle), welding points on the middle and dropping faces that lie on it.
- **Smooth** is Catmull-Clark subdivision, 0–3 levels.

Both apply live in the viewport and on export; the editable cage stays the
original half and level 0.

### Reference images

Load a front and a side drawing. As in Blender, both stand in the scene and show
from any angle (`referenceCorners`, viewport.mjs): the front image is a wall 2
units behind the middle (-Z), facing the Front view; the side image a wall 2
units to the left (-X), facing the Right (Side) view, where the model's front is
on the left. Each is square-on in its own view and edge-on, out of the way, in
the other. Images are stored downscaled (1024 px JPEG) with the model. In a
perspective view an image is drawn in pieces on a scratch canvas, then laid on
at its opacity, so no seams show.

They are **layers**: a References group in Layers (above the skeleton) lists
them, each with an eye (`hidden`) and a lock (`locked`). Click one to select it
(it is outlined in the view; clicking in the view leaves it), double-click it
to look at it from its own view, and:

- **Arrow keys** nudge it as seen from its own view (0.01; Shift 0.1), one
  undo step each.
- **G** moves it with the mouse; **X** or **Z** (whichever is across its own
  view) or **Y** keeps it to one direction; Shift for fine steps; click or
  Enter to place it, Esc or right-click to cancel. The pointer's movement is
  turned into the image's own left/right and up/down through its plane as the
  current view shows it, so it works from any angle but edge-on.
- **S** scales it around its middle with the mouse.
- **Right-click** for Move, Scale, Flip left to right, an opacity slider,
  Lock, Hide, Look at it, Reset place and size, Replace and Remove. The
  selected image also shows its opacity slider under its row.

A locked image can't be selected for moving. Values stay `offsetX`
(left/right as its own view shows it), `offsetY` (its bottom edge) and
`height`.

References never go into the animation: **Add to animation** and **Update
figure** export the model without them, and the project keeps them beside it
(`_styk.modelReferences`, by figure type id) so editing the model again brings
them back. Figures made by older versions keep theirs in `modelSource`.

### Textures and UVs

(src/modeler/uv.mjs; the UV tools and Paint texture follow below.)

- A face may carry `uv`, one `[u, v]` per corner in the order of `v` (Blender's
  convention: 0..1 across the image, v up), and `t`, the id of one of
  `model.textures` (`{id, name, src, width, height}`, src a PNG, JPEG or WebP data
  URL; at most 64 textures, 4096 px a side). A face with both is textured; every
  face keeps its palette colour `c` as well.
- Edits keep UVs without each tool knowing about them: every atomic edit ends with
  `keepUVs`. A face the edit kept keeps its UVs; a corner whose point the edit
  swapped (inset and extrude reuse the face with new points) takes the UV at its
  new place on the old face. A new face lying inside an old textured face
  (subdivide, inset, loop cut, knife, triangulate, poke, dissolve, tris to quads)
  takes its corners' UVs from that face by mean value interpolation, which keeps
  any linear mapping exact. As in Blender, the sides of an extrusion start as
  strips along their edge's UVs. A face lying on no old face (fill, bridge, grid
  fill) starts without UVs and shows its colour.
- Copies, clones, joins and flips keep each UV with its corner; mirrored copies
  (Mirror, Symmetrize, mirrored scale) reuse the same UVs, so both sides show the
  same image, as Blender's Mirror modifier does by default (Mirror U, below,
  gives a Mirror part's copy its own side).
- Smooth subdivides UVs linearly; Solidify gives the inner layer the outer UVs
  and each rim face its edge's UVs.
- `readModel` drops textures that are not image data URLs or are oversized, and
  UVs or texture ids that don't match their face.
- The viewport shows textures while View > Textures is on (offered once the model
  has one; Blender's Material preview). The depth pass draws one batch per image,
  the image multiplied by the face's lighting colour, so lighting and toon shadows
  fall across textures as across colours. Vertices carry their eye distance, so
  UVs interpolate with perspective; toon shadow cuts interpolate UVs the same way.
  Texels under half alpha are cut out. UVs outside 0..1 repeat. Machines
  without WebGL draw each triangle with an affine image transform.
- glTF: import reads each material's base colour image as a texture (one per
  image, up to the model's limit; the same picture twice is one texture) and the
  faces' first UV set, V flipped (glTF counts it from the top). Seam points are
  welded as before, each face keeping its corners' UVs. Export embeds each used
  image with an alpha-clip material and splits points where their UVs differ.
- Open in Blender: textures travel as packed images (key `tex-<id>`) on materials
  whose Image Texture feeds Base Color and Alpha (alpha clip), UVs as a "UVMap"
  layer. Coming back, a face's texture is the image wired straight into its
  material's Base Color, with the active UV layer. An image painted in Blender
  (Texture Paint) or never saved is sent from its current pixels as PNG and
  replaces that texture's picture; an image Blender added becomes a new texture.
  UV and texture changes count as edits; a repaint alone leaves the mesh as it is.
- Add to animation stores the used images, each triangle's corner UVs and image
  in the figure mesh (docs/SPATIAL-MESHES.md). On the stage, in playback and in
  exports textured faces show their images under the toon shading; an image that
  hasn't loaded yet shows the faces' colours meanwhile. A textured model inside a
  movieclip shows its colours for now.

### UV tools

(src/modeler/unwrap.mjs, src/modeler/uv-editor.mjs.)

- **Unwrap (U)**, in Edit mode on the selected faces (with only points or edges
  selected, the faces they touch; all faces when nothing is selected) and in
  Object mode on every selected part together, packed into one texture:
  **Unwrap** (Blender's Unwrap: each connected piece of the faces lies flat in
  one piece, keeping its shape, by a least squares conformal map solved with
  conjugate gradients; turned so up on the model is up in the texture and sized
  by its area on the model; a closed piece, which can't lie flat in one, falls
  back to Smart UV Project. The map holds two points still and spreads the rest
  around them, and how it spreads depends on which two: on a piece across the
  model's middle (x = 0), such as a face, the pins are ones its mirror image
  maps onto themselves, the lowest and highest middle points, or with no point
  on the middle the border point and mirror twin farthest apart, so a
  symmetric face lies flat symmetric; elsewhere the two border points farthest
  apart. Before, a face was pinned by two corners on a diagonal and one half
  came out larger and skewed: up to 17.5% of the layout on Kettle's head, now
  under 2%), Smart UV Project (faces join an island while their normal stays within
  66° of its first face; each island lies flat along its area-weighted average
  normal and is turned to fill its box), Cube Projection (by the side a face
  points at most), Project from View (the faces as the camera sees them, as one
  picture) and Reset (each face fills the square). Islands are measured in world
  space and packed in shelves, all scaled alike, so texture detail is even.
- **Mark seam / Clear seam** (U menu, Edit mode, selected edges between faces;
  `vdata.seam`, edge-keyed like crease, drawn red on the cage): Unwrap cuts
  the surface open along seams (`cutAtSeams`: each seam point gets one copy per
  side, the corners around it joined across the edges that aren't seams), so a
  sleeve, leg or hair strand cut along its length lies flat as one strip. The
  other methods ignore seams, as Blender's Smart UV Project does. Seams travel
  to Blender as Mark Seam edges and come back.
- **Follow Active Quads** (U menu, and **Straighten** in the UV editor's
  **UV ▾** menu or Shift+W; `followQuads`, Blender's with Length Average): the
  quads become a straight grid. It starts from the quad whose UVs are closest
  to a rectangle (the largest when none has UVs), squares it in place (sides
  as long as the model's, its UV area and facing kept), then lays each quad
  across an edge as the next cell of that grid, rows as long as the model's
  edges. Seams stop it, other faces keep their UVs, and a grid reaching past
  the square is shrunk into it. In the UV editor it takes the faces with every
  corner selected, or all shown. **Align X / Align Y** (UV ▾) put the selected
  UV points in one column or row, at their middle.
- **Mirror parts and Mirror U.** A part's `mirrorU` (Blender's Mirror U on the
  Mirror modifier) makes its mirrored copy read the texture at 1 − u. Unwrap
  turns it on for a single Mirror part when it lays out the whole part (or
  nothing else on it has UVs); the other methods keep the half layout once it is
  on; unwrapping several parts together, or applying the mirror, turns it off.
  With it on, the layout goes in the right half of the square: a piece reaching
  the middle keeps its middle points on one straight line (held at u = 0 in the
  solve) standing on u = 0.5, and one whose half lies left of that line is packed
  by its reflection and reflected back, so the half and its copy make one face
  across the middle, each with its own side of the texture. The UV editor shows
  the copy dashed, and the colour bake and Paint texture's guide include it.
- Faces unwrapped without a texture take the one picked in the UV editor for that
  part, else
  the one their faces already use, else a new 1024 px texture with each face's
  colour baked in at its UVs (edges grown 1.5 px), so the model looks unchanged
  until it is painted. A model holds 64 textures (`TEXTURE_LIMIT`, and
  `MESH_TEXTURES` on the figure and in the engine), enough for a face built
  from layers (docs/FACE-RIG.md).
- **UV editor** (the UV button): the shown texture with the UV layout of the
  faces Unwrap would take. Click a point (all corners at that point and UV move
  together; Shift adds), drag a box, A / Alt+A, L the island under the pointer,
  Ctrl+L the islands of the selection; drag a selected point, or G, S, R with X or
  Y to keep one direction; click or Enter keeps, right-click or Esc puts back.
  Wheel zooms on the pointer, middle drag pans, Home fits. Keys go to the editor
  while the pointer is over it. Each move is one undo step.
- Its header picks the texture shown (which also puts it on the faces shown);
  each is listed with the parts that wear it ("Texture 12 · Feet"), and the one
  shown is the one the part's faces wear, so each part shows its own. It makes a New one (colours baked in), opens a PNG, JPEG or WebP, and unwraps.
  **Texture ▾** holds the rest (src/modeler/texture-picture.mjs draws the
  pictures): **New clear texture** (a clear sheet, Overlay on, so the
  faces keep their colours and only what is painted shows), **Replace image…**
  (a file in place of the shown texture's picture; faces, name and Overlay
  stay; one undo step), **Save image…** (the picture as it is stored: PNG, JPEG
  or WebP), **Save UV layout…** (the faces' outlines on a clear PNG the
  texture's size, the same lines Paint texture lays over it), **Overlay**, and
  **Resolution 1K · 2K · 4K** (`TEXTURE_SIZES`: the shown texture redrawn with
  that many pixels along its longer side, shape kept, as a PNG, one undo step;
  lines already painted keep their sharpness, new ones get the finer pixels).
  New and New clear texture make a texture as big as the one shown
  (`newTextureSide`: 1K when none is, or when it is another size). A face seen
  close up needs the pixels: a 1K texture spread over a whole model gives an
  eye a few hundred, so its lines show stairs when zoomed in. 4K is 64 MB to
  paint and the stage's 4096 px atlas page keeps it at 4094.
  Together they let a texture be painted in Krita, Photoshop or any other
  program: save the layout, paint over it, Replace image. Last, **Delete
  texture** (`removeTexture`, one undo step, asked first when anything uses
  it): the faces that showed it go back to their colours with their UVs kept,
  and a face layer showing it is left empty; when it was the face's own
  texture, the face goes.
- **Overlay** (a texture's `overlay: true`, saved only when on): its clear and
  faint parts show the faces' own colours under the picture, blended by
  opacity, instead of cutting holes (texels under half alpha) as a texture
  otherwise does. 3D Nowdz, the Model preview and the stage draw it alike
  (`overlayPicture` lays the faces' colours under the picture in 3D Nowdz,
  remade when the palette, a colour or a UV changes; the stage blends in the
  engine, styk-draw `F_TEXTURE` mode 2, so a figure's recolours show through).
  Open in Blender and Export GLB carry the picture with alpha clip as before,
  so there its clear parts are holes.
- Undo steps keep each texture image once (a pool keyed by image), not a copy per step.

### Paint texture

(src/app.mjs `startTexturePainting`, `finishTexturePainting`; src/modeler/modeler-ui.mjs `paintTexture`.)

- Paint texture (a textured part's right-click menu, or Paint in the UV editor)
  closes 3D Nowdz keeping its model as a draft, its undo history included (held in
  memory only, never in the stored draft), and opens the texture as a project of
  its own: a one-frame canvas the size of the image (`createBlankDocument`) with a
  drawing layer "Texture" holding the image (a v1 cel at pixel (0, 0), so the Draw
  tab's own migration and tools apply) under a locked drawing layer "UV layout"
  with every face using that texture drawn as lines. Draw opens on it, its
  vertical symmetry line on the model's middle as the texture lays it out (the
  median u of the corners on world X = 0, `textureMiddle` in uv.mjs), so
  mirror painting copies one eye onto the other where the UVs put it.
- A texture painted here before with more than one layer (or one with Texture
  Paint's "3D paint" layer) opens with those layers instead, in order, with
  their names and hidden ones hidden (`texture.layers`, below).
- The band shows Cancel and Done for it (the `paint` band session). Done reads
  every drawing layer of the paint project but the locked pictures around them
  (`paintLayers`: layers added while painting count too), lays the shown ones
  over one another (texture-paint.mjs `composite`, normal blending) into the
  texture's picture, writes it as PNG into the draft's texture, closes the
  paint project without asking and goes back to
  the project the model belongs to, reopening 3D Nowdz (editing the same figure
  when it was placed). Cancel does the same without the pixels. The animation is
  never touched; a placed figure changes only with Update figure, as always.
- While painting, the Model tab asks to finish first; closing the paint project
  by hand simply ends the session (the draft stays as it was).
- **Model preview** (src/modeler/model-preview.mjs, `startPaintPreview` in
  src/model-workspace.mjs): a small window over the Draw tab showing the model
  wearing the texture as painted so far, facing the parts that wear it (a head)
  front on. It is drawn as 3D Nowdz draws (`paint` with its own depth pass:
  WebGL, a depth buffer and perspective-correct textures, so a line crosses a
  big face as it will after Done; the canvas fallback, which bends textures
  across big faces, only without WebGL) on a copy of the draft's model taken
  when painting began. The painted picture is redrawn in place and raises its
  `textureVersion`, so the depth pass uploads it again; the pass frees the GPU
  texture of a picture it no longer draws, and its context when the window
  (or 3D Nowdz) closes (depth-pass.mjs `release`). The
  model's other textures show as they are. Every quarter second it checks the
  paint layers' revisions and visibility and, only when one changed, lays them
  over one another again (the same picture Done keeps). Drag turns it, the wheel zooms, a double-click
  faces it front on again, its title bar moves it and Hide folds it to that
  bar. It shows only while the paint project is open in the Draw tab and goes
  with Done, Cancel or the tab. The 2D face's drawn features and the UV guide
  aren't in it.
- **Layers kept with the texture** (`texture.layers`, read by uv.mjs
  `readTextureLayers`): when Done finds more than one layer, or one from Texture
  Paint, it keeps them with the texture, bottom first, each `{name, src, hidden,
  paint3d}` (`src` left out for an empty layer), with `layersMark`, the mark of
  the picture they make (texture-paint.mjs `pictureMark`, FNV-1a over the data
  URL). With one plain layer it keeps none. The model always uses the picture
  itself (`src`): the layers are only for painting again. When the picture is
  changed some other way (Blender, Replace image, Resize) the mark no longer
  matches, and the layers are set aside (texture-paint-ui.mjs `layersOf`) and
  dropped at the next paint. Undo keeps layer pictures in the history's image
  pool like any other picture. Before, Done kept only the Texture layer:
  anything painted on a layer added in the Draw tab was lost.

### Texture Paint

(src/modeler/texture-paint.mjs, the painting; src/modeler/texture-paint-ui.mjs,
the mode; tests/modeler-texture-paint.test.mjs.)

Paint mode (the fourth mode button, Blender's Texture Paint mode) paints on the
model in the view; the paint lands on its textures. It is projection painting,
as Blender's:

- **A dab is a circle on the screen.** It paints a texel when the point of the
  model that texel covers, through its face's UVs, shows inside the circle
  (`circleTexels`): every texel is carried through the model to the screen
  (`frame.project`), so a stroke runs across UV seams and from part to part with
  no break, and paints the model as it looks. Only the texels the circle's
  square can reach are visited: a projective map takes the square to a
  quadrilateral on the texture, found from its four corners.
- **What shows** (`depthWindow`, `seenAt`): the faces the view drew last
  (`S.polys`, split into the triangles it drew, `paintSurface`) are rasterized
  under the brush, nearest kept per pixel, nearness `k` being 1/distance in
  perspective and depth in orthographic views (both affine on the screen). A
  texel is seen when it is no farther than that pixel's nearest surface at the
  texel's own place, give or take a pixel and a half of that surface's slope,
  so texels on the edge between two faces aren't lost to the neighbour. Faces
  without a texture hide what is behind them too. **Seen only** off, the brush
  also paints what is hidden behind other surfaces; **X-ray** on, it reaches
  every surface under the circle, front and back, as the view shows them all.
- **Mirror painting** adds a ball around the spot under the brush mirrored
  across x = 0 (`sphereTexels`), on every textured face, drawn or not, that
  faces the mirrored viewer (`facesMirroredViewer`; all of them in X-ray), as
  the other side usually faces away. It is not hidden by what is in front of
  it there. A Mirror part's two halves share their UVs (unless Mirror U), so
  painting one side already shows on both.
- **A stroke** (`createStroke`) remembers each texel as the stroke found it and
  the most paint it has had: Draw paints at most Strength over a stroke however
  often the brush passes (Blender without Accumulate), the colour laid over the
  old texel with straight alpha. Dabs fall Size/5 apart (paint-stroke.mjs
  `spacedDabs`), Falloff as the weight brush, a pen's pressure scaling Strength
  (Pen strength, on) and Size (Pen size, off). Lifting the brush is one undo
  step that holds only the changed pictures (modeler-ui.mjs `textureCommit`, a
  `{"textures": …}` step, as weight strokes have their own); Esc during a
  stroke puts it back (`cancelStroke`). Pictures no undo step or model names
  any more leave the history's image pool (`pruneImages`), as every stroke
  makes a new picture. The pool (history-images.mjs) numbers its keys from a
  counter that only goes up: numbering by how many pictures it held made a new
  picture take the key of one still in use once pictures had been forgotten,
  so undo gave textures the wrong picture or none, and reading the model again
  dropped them. Undo also never gives a texture something that is not a
  picture: it keeps the one it has (`isPicture`).
- **Bleed** (`bleed`): after each dab, texels within 2 (or texture size / 512)
  of the dab that no face covers (`coverageOf`, made once per texture while the
  parts stay the same) take the colour of the nearest covered texel, so
  filtering never mixes the old colour in along a seam.
- **Tools** (the rail): Draw; Soften (towards the average of the covered texels
  around, premultiplied, building up); Smear (each texel takes what the surface
  showed where the brush was a moment ago, read before any is written); Erase
  (takes opacity away; only on the 3D paint layer or an overlay texture, as a
  plain texture would get holes: refused there with a message); Fill (the piece
  under the click, `pieceOf`, every texel of it); Sample (the colour shown
  under the click; a face without a texture gives its palette colour). The bar
  has the colour (a colour well and the model's palette as swatches), Size,
  Strength, Falloff, Seen only, Pen strength and size, and Mirror painting. F
  sizes the brush in the view, Shift+F its strength, S (or Shift+X) samples
  under the pointer. Keys that change the model do nothing in Paint mode.
- **The pictures** (`load`): entering Paint mode reads every texture the shown
  parts wear into pixels; leaving it lets them go (the view keeps the painted
  canvas until the model's own picture has loaded, so nothing flashes; any
  changed picture now keeps showing the one before until it loads). While
  painting, each is drawn from a canvas updated dab by dab (`textureVersion`
  raised, so the view uploads it again), and the view shows textures whatever
  View > Textures says. An overlay texture and the face texture are composed
  again as they are painted.
- **Layers**: a texture with layers from the Draw tab (`layersOf`) gets the
  paint on a layer of its own, "3D paint" (`paint3d: true`), made on top the
  first time; the picture is the layers over one another, the ones under and
  over it flattened once on the way in. The panel says so. Without layers the
  texture itself is painted, and stale layers are dropped.
- **No texture yet**: the panel counts the shown parts without one and offers
  **Unwrap and add a texture** (`prepareForPaint`: Smart UV Project on those
  parts, one new texture with their colours baked in, one undo step); faces
  without UVs on a textured part are counted and left to the UV editor. Each
  worn texture also has a button to paint it in the Draw tab.
- Speed: on a 9,000-triangle sphere with a 2048 texture, a dab of Size 60 takes
  about 8 ms and one of Size 150 about 45 ms (the texels it visits, each carried
  to the screen); the surface is made once a stroke.

### Inside of open parts

(src/modeler/uv.mjs `addInside`, `insidesOf`; the view, viewport.mjs `paint`;
the stage, export-figure.mjs `addBack`; tests/modeler-inside.test.mjs.)

A part with open edges (a hood, a cape, a bang, a torso open at the neck) is
one sheet: its back is the same faces seen from behind, on the same UVs. Painting
the inside of a hood used to paint its outside too. Now:

- **A texture can have an inside** (`tex.inside`, the id of another texture):
  the picture the back of open parts shows where their faces wear that texture.
  Paint mode makes it the first time a stroke (or Fill, or Mirror painting's
  other side) reaches a back face: a new texture named "<texture> inside",
  starting as the same picture, so nothing changes until it is painted. Making
  it is part of that stroke's undo step (the stroke's step is then a snapshot of
  the model, `textureCommit`'s `whole`), and Esc or a stroke that paints nothing
  takes it back. There is no setting for it. A model with no room for another
  texture (64) paints the inside like the outside, with a message.
- Every part on the texture shares its inside, as they share the texture (their
  UV islands don't overlap). Deleting a texture deletes its inside; deleting the
  inside leaves the texture one picture both sides. Reading a model keeps a link
  only to another texture that is no one else's inside and has none itself.
  Append from model file brings a texture's inside with it.
- **The view**: the back of an open part's face shows its texture's inside, and
  is toon-shaded by the side you see (its lightness and shine from the turned
  normal), as on the stage; a back without an inside is drawn as before. Paint
  mode paints the inside there (`poly.tex`);
  for Mirror painting, Fill and Bleed, `meshTriangles` with `insides` gives an
  open part's faces their back triangles too (`poly.back`, turned round).
- **The stage** culls every triangle turned from the viewer, so an open part
  shows nothing from behind, and models are made to look that way (a cape the
  arms pass through, hair with nothing inside it). So only the faces of open
  parts whose texture has an inside get a back on the stage: the same triangles
  turned round (the front's split kept), on points of their own at the same
  places (so the stage's smooth normals don't cancel), skinned, painted and
  billowing like the front, custom normals turned round, in a group of its own
  ("<part> inside") with the part's Takes shadows and Shine, showing the inside.
  Every other face, and every model without an inside, reaches the stage as
  before. (Giving every open part a back changed how existing characters looked:
  hair and cape insides showed through the head and arms.) The back casts no
  shadow (the front does), and `toon.twins` (`[from, to, count]` runs: the back's
  points standing for the front's) keeps the front's shadow off its own back and
  its neighbours' backs, as the stage
  never lets a face shade a face it shares a corner with (styk-eval toon.rs
  `Casters::on`). An open cloth's back points follow its cloth points.

## Data integrity

Three rules keep every model valid, whatever the tool or file it came from.

1. **Pure matrix math for every vertex transform** (src/modeler/matrix.mjs).
   4×4 affine matrices (row-major, p' = M·p) built by `translation`,
   `scaling`, `scalingAlong`, `rotationAxis`, `eulerXYZ`, `fromTRS`, `about`,
   `compose`, `multiply`, `invert`, `decomposeTRS` and `toEulerXYZ`, and applied
   by `transformPoint` and `transformDirection`. Each function checks its inputs,
   never changes them, and returns a new frozen value. `transformMesh` returns a
   new mesh, and moves in the workspace always start again from the mesh as it
   was when the drag began. Part transforms, evaluation, the viewport's rotate
   and the export's model → figure mapping all go through these functions.
2. **Every topology edit is atomic and validated** (src/modeler/mesh.mjs).
   Extrude, inset, subdivide, loop cut, merge, merge doubles, fill, flip, fix
   normals, duplicate, delete and symmetrize run on fresh arrays, then
   `validateMesh` checks the result. If any rule breaks, the mesh is put back
   exactly and a `TopologyError` (carrying the full result) is thrown. The
   workspace then restores its state, keeps the undo history unchanged, shows
   the reason in the status line, and the report is printed to the console.
   Opening a stored model, importing OBJ, joining and separating parts, and
   adding the evaluated (mirrored, smoothed) parts to an animation are checked
   the same way. Imports (OBJ and glTF) are repaired first by
   `repairImportedMesh` (src/modeler/mesh.mjs), because files from games and
   other programs routinely break these rules where Blender would accept them:
   points at the same place (1e-6) are welded, doubled faces dropped, a face
   that would be the third on an edge (a fin) or that cannot agree in winding
   with its neighbours (a Möbius strip) gets its own copies of that edge's
   points, bow-ties are split, and unused points go. Per-point data (bone
   weights) follows the copies. Only what is still wrong after that is refused,
   and the status line then shows the reason, never "imported".
3. **`validateMesh(mesh, options)`** (src/modeler/topology.mjs), a standalone
   helper. Meshes are stored as a face-vertex list; it builds the half-edge view
   (one half-edge per face corner, twins found by reversing) and checks what a
   half-edge/BMesh structure guarantees:

   | Rule | Meaning |
   | --- | --- |
   | H1 structure | Vertices are three finite numbers; faces are `{v, c}` |
   | H2 dangling vertex index | Every corner points at an existing vertex |
   | H3 degenerate face | At least 3 corners, none repeated |
   | H4 half-edge used twice | Each directed edge belongs to one face: neighbours agree on winding |
   | H5 non-manifold edge | An edge joins at most two faces |
   | H6 bow-tie vertex (a note) | Faces around a vertex that only touch there (two fans) are allowed, as in Blender: merging a point of one piece onto a point of another makes one. Merging the next pair along joins them by an edge. |
   | H7 orphan vertex | Every vertex is used by a face |
   | H8 duplicate face | No two faces use the same vertices |
   | H9 invalid color index | A face's color is a palette index |

   Open borders and faces with no area are allowed and listed as notes. It
   returns `{ok, errors, warnings, stats}` with the face, vertex or edge of each
   problem, and prints a grouped report (`formatTopologyReport`) to
   `console.error` when the mesh is broken, or always with `{print: true}`.
   `assertValidMesh` throws a `TopologyError` instead.

Rules that follow from this: Flip faces flips whole connected pieces (flipping
part of a closed surface would break H4), and edge extrusion works on open
border edges only (H5), and merging points along the edge of a closed piece
onto another is refused with a hint (open the faces where they meet first).
Bow-ties are allowed (merging pieces point by point makes them), but where
an edit would only leave one by accident the tools still split it: Delete and Duplicate give each fan of
faces its own copy of a shared corner (`splitBowTies`; nothing moves), and
region Extrude moves corners inside the region with it and copies border
corners once per fan, as Blender does, so no corner is left unused. A piece of
the region standing alone (open edges and no other face joined to it, such as a
plane shaped into an ear) also leaves its faces behind, turned round, as a base,
so extruding it makes a closed solid rather than a box with no lid, as Blender's
extrude of a lone plane does (`aloneFaces`). Loop cut
on a traced line splits the line. tests/modeler-integrity.test.mjs covers each rule,
purity, rollback and a run of random edits validated after every step.

## Adding to an animation

**Add to animation** (src/modeler/export-figure.mjs):

- One unit is 100 px. Model space is Y up with +Z toward the front view; figure
  space is Y down with +Z toward the camera (the mesh depth test keeps the larger
  depth). The engine shows triangles that look clockwise on screen, so each
  triangle's winding is reversed on export.
- Joints: a hidden zero-length **Figure rotation** joint first (figure rotation
  is measured from segment 0) with Figure turn/tilt controls, two hidden
  reference joints (Surface X, Surface Y) for the mesh's facing, then one 3D
  bone per skeleton bone with its own turn and tilt controls, so every joint
  poses in depth.
- Each bone's structural parent (`parent_id`) is its parent bone, the same as
  its 3D parent, so dragging a joint on the stage carries everything below it as
  with any Pivot figure. Root bones hang from the figure's root. The templates
  hang the thighs from the root beside Hips (as in Pivot), so bending the hips
  bends the upper body and leaves the legs. (Before 1.3.0 every bone had
  structural parent 0, so a drag turned one bone's mesh while its children
  stayed put and the model tore.)
- The mesh: every visible part evaluated (transform, mirror, smooth),
  triangulated, colors reduced to the palette entries used, one named group per
  part, skinned with up to four bones per point. Faces split where `fanStart`
  (`src/modeler/mesh.mjs`) says, by their shape and never by which corner is
  listed first: a quad along its shorter diagonal, a larger face from its widest
  corner, ties to the same corner of the twin across X. The 3D Nowdz view, the
  brush, the knife, 2D face placement and glTF export split the same way, so a
  texture painted symmetrically shows symmetrically. (Before this, every face
  fanned from its first corner, and mirrored twins could split along opposite
  diagonals, bending one side of a texture differently.)
- Without a skeleton, the whole model follows one Body bone.
- A new figure's arms and legs start with IK on, unpinned (`setSpatialLimbsIK`,
  docs/RIG-CONSTRAINTS.md): bones named like Hand, Wrist, Foot or Ankle mark
  them, as the Humanoid skeleton and most imported rigs name them. Update
  figure keeps each placed figure's IK, which belongs to its poses.
- The model rides along as `_styk.modelSource`. **Edit 3D model** reopens it;
  **Update figure** rebuilds the definition reusing each joint's ID by name, so
  `Editor.replaceFigureDefinition` keeps the figure's poses in every frame, as
  one undoable step.

### Automatic weights

`autoWeights` (src/modeler/armature.mjs) gives each point up to four bones:

1. Only bones that run through the part (sampled along the bone, inside the
   part's slightly grown bounds) are candidates, so a torso never follows an
   arm hanging beside it while a hip still takes the thighs that start inside it.
2. Each point blends its nearest candidate bone with that bone's parent and
   children, by inverse distance (power 6), skipping bones on the other side of
   the middle (.L is +X).
3. Weights are smoothed twice across the surface, keeping each point's allowed
   bones, then normalized.

Each bone has **Strength** and **Reach** (Bones mode, Bone panel; `pullOf` /
`setPull`). Strength (0–2, default 1) scales the bone's share in step 2 (cubed,
so it is felt against the steep distance falloff); 0 makes the bone move
nothing, like Deform off in Blender: its points go to the bones around it, and
its parent and children count as each other's neighbours. Reach, when set, is
the farthest a point can be from the bone and still follow it (fading over its
last quarter), also after smoothing; it gives way only where no other bone is
left. Defaults are not stored; Mirror bones copies both across.

Steps 1 and 2 work per connected piece: a part made of separate pieces (an
OBJ that imported both legs, or both legs and the hands, as one part) gets its
candidates from each piece's own bounds and blends each piece by its own
centre (and, on a Mirror part, each side by its own), so a left shin never pulls
the right leg and a hand hanging beside a thigh doesn't follow the leg
(`piecesOf`: points joined by faces or edges).

Only **grouped** bones take their share by themselves (see Layers): loose and
merged bones still divide the skin with the others in steps 1–3, so a grouped
bone takes only its own region, but what they would take goes to the part's
holding bone (`holdingBone`: its Moves with bone, else the skeleton's root), so
it moves only with the whole figure. With no grouped bone at all every point
does. Models saved with the old Automatic weights checkbox off
(`model.autoWeights: false`) open with their bones loose, which is the same.

Two refinements: a bone that only touches a part's edge (a thigh starting just
under the shirt, sampled inside the part's tight bounds once or its grown
bounds at most once) is not a candidate; and a part centred on a root bone
(the Hips piece) also blends with the other root bones (the thighs), since they
meet at the figure's root.

### Weight painting

Bones mode, one bone selected, Weight painting > **Paint weights**: drag to
paint how much that bone moves each point, in the colours of "Show what the
selected bone moves" (red all, blue none), as Blender's Weight Paint mode.
Brushes, as Blender's: **Draw** (Amount, mixed in by Blend), **Blur**,
**Average** and **Smear**; Size (pixels on screen) and Strength. Ctrl paints the
other way, Shift+click picks another bone, and a stroke is one undo step. Strength and Reach are sliders, previewed live, saved on release.

- The brush is a sphere around the surface point under the pointer (its radius
  the brush circle at that depth), as Blender's default, so it never paints
  through to the far side. It paints a part's own points (every visible part
  in reach); on a Mirror part, the mirrored half is painted through its source
  point with the other side's bone (`mirrorBone`). Sides are read from bone
  names as Blender's Flip Names reads them (`sideParts` in armature.mjs): `.L`,
  `_L`, `-L` or ` L` at either end (any case), and Left/Right at the start or end
  (`LeftHand`, `mixamorig:RightArm`, `Thigh_Left`), a `.001` number kept aside;
  `Bright` and `upright` are not sides. A bone with no other side (a middle bone,
  or one named in a way that names no side) paints both halves of a Mirror part,
  because both halves are one set of points: the panel says so while that bone is
  painted, with **Apply mirror** to give each half its own points.
- **Paint only on highlighted parts**: while painting, click a part without
  moving the pointer (Alt+click) to add it to the highlight; the brush then
  paints only highlighted parts and the others are greyed out. **Paint
  everywhere** clears it, as Blender's face mask.
- **Mirror painting** paints the same spot on the other side with the other
  side's bone (Shoulder.L ↔ Shoulder.R), as X-Mirror in Blender.
- **The painting toolbar**, as in Photoshop: while painting, a rail of tools runs
  down the left of the view (Draw, Blur, Average, Smear, then Gradient (Linear
  or Radial), Fill,
  Sample and Select points) and the tool's options sit in a bar along its top (the bone
  being painted, Draw's Add/Remove/Set presets and Blend, Amount, Size, Strength, Falloff, Seen only, Front
  faces only, Accumulate, Pen strength, Pen size, Mirror painting, Auto
  Normalize, Multi-Paint, Lock relative, Picked only, Stop painting); the properties panel keeps starting
  and stopping, the part highlight and Back to automatic. The rail's buttons
  carry `data-paint-tool`, not `data-tool`, which the app's own tool rail
  answers to. Sample goes back to the tool you had once it has taken the
  weight; Fill is a click on a piece; Select points picks with clicks and boxes
  (a box takes only the points the view shows: none with something of the
  model in front of them, with slack for smoothed parts).
- **Precise painting.** **Seen only** (on by default) makes the brush the circle
  on screen: it paints the points inside it that the view shows, not ones round
  the back or in a piece behind (each point's visibility is worked out once per
  stroke). Off, the brush is a ball as wide as the circle around the surface
  point under it, as before. **Falloff**: Smooth (the old fade), Sharp or
  Constant (the whole circle evenly). The brush can be as small as 2 pixels.
- **Brush strokes** (`src/modeler/paint-stroke.mjs`), as Blender's:
  - **Spacing**: dabs fall a quarter of the brush apart along the pointer's
    path, by distance only, the leftover carried from one pointer move to the
    next. A stroke paints the same however fast it is drawn and however often
    the pointer reports (`tests/modeler-paint-stroke.test.mjs`; the browser
    test draws one stroke with 4 and with 60 pointer moves and gets the same
    weights). Before, every pointer move painted at least one dab, so a slow
    stroke or a fast mouse painted harder.
  - **Strength** is used as set: a dab gives Strength × falloff × pressure.
    Before, it was halved in the code (Strength 1 acted as 0.5).
  - **Accumulate** (off by default, as Blender's weight brushes): off, a
    stroke works from the weight each point had when the stroke first reached
    it, by the strongest dab it has had, so going over a spot again in the same
    stroke adds nothing unless the dab is stronger: Add at Strength 0.5 takes
    a point halfway to 1 per stroke. On, every dab goes on from the last, as
    before (and as painting from code, Gradient and Fill, which pass
    `accumulate` to `startStroke` and default to on). Blur and Smear always
    go on (Smear as Blender's; Blur as the old Smooth did), so the toggle
    shows only for Draw and Average.
  - **Pen strength** (on) and **Pen size** (off): a pen's pressure scales
    Strength and the brush's size. A mouse or a finger counts as full pressure
    (browsers report 0.5 for a pressed mouse button, which is ignored).
  - **Front faces only** (off by default, as Blender's): a point is painted
    only where its surface (its normal, averaged from the faces around it) turns
    towards the viewer. Seen only also skips points something else hides.
  - **Undo**: a stroke's undo step holds only the points it changed (their
    stored weights from before, or none), with the selection, as
    `{"weights": …}`; undoing one keeps the same points as they are now for
    redo. Before, every stroke saved the whole model as text at its start.
- **Draw and its blends** (`blendWeight`, `brushOf`, `invertedBrush` in
  `weight-paint.mjs`), as Blender's Draw brush. A dab of strength *a*
  (Strength × falloff × pressure) painting Amount *p* on a weight *w*:
  - **Mix**: *w* + (*p* − *w*)·*a*, `alpha` of the way to Amount.
  - **Add** / **Subtract**: *w* ± *p*·*a*.
  - **Lighten** / **Darken**: Mix, but only where *w* is below / above *p*.
  - **Multiply**: *w*·(1 − *a* + *a*·*p*).

  The result is kept within 0–1; with Auto Normalize the other bones share
  the rest as before, and with Multi-Paint the bones' sum (or average) is
  blended. Accumulate off blends the weight the stroke found with the
  strongest dab, as Blender (`tests/modeler-weight-blend.test.mjs` checks each
  blend against Blender's own formulas). Under Auto Normalize, Amount (but not
  Multiply's factor) is a share of the whole point: with Merged or locked
  bones holding part of it, it's capped at what is free, as Set always was.
  - **Presets**: the old **Add**, **Remove** and **Set** tools are Draw with
    Mix at 1, 0 and Amount (Set comes back to the last Amount it painted,
    at first 0.5). `paintPoint` still takes `add`, `remove` and `set`, and
    they give exactly the weights Draw does, so painting from code and the
    golden results are unchanged. The bar shows which preset Draw is on.
  - **Ctrl** paints the opposite: Mix at 1 − Amount (so Add paints as
    Remove), Lighten and Darken swap at 1 − Amount, Add and Subtract swap,
    Multiply is unchanged. (Our choice; it keeps Ctrl's old Add ↔ Remove.)
  - Sample (and Shift+X) sets Amount and goes back to Draw.
- **Blur, Average and Smear**, as Blender's (`weight-paint.mjs`; Smear's
  source in `paint-stroke.mjs`; `tests/modeler-weight-blur.test.mjs`). Each
  dab mixes the points it reaches towards a weight, by Strength × falloff ×
  pressure:
  - **Blur**: the average over every corner of every face around the point,
    the point's own corners included (a point on more faces counts more), as
    Blender's. Loose points have nothing to blur with and stay.
  - **Average**: Draw (Mix) with the mean weight of all the points under the
    dab (every part it reaches; each Mirror half with its own side's bone).
  - **Smear**: of the points sharing a face with the point, the one behind it
    along the brush's way since the last dab, as the view shows them (both
    flattened onto the view plane, so depth doesn't count); the one lining up
    best with the stroke wins, and none if every neighbour is ahead. The first
    dab of a stroke has no way yet and smears nothing. Mirror painting's
    second dab smears the mirrored way.
  - **The dab's starting weights** (`startDab`): Blur, Smear and Average read
    every point's weights as they were when the dab began (a point's old list
    is kept the first time the dab changes it), as Blender's precomputed
    weights, so the order the points are painted in doesn't matter. Before,
    Smooth read the weights as it changed them, so the first points painted
    in a dab pulled the later ones. Mirror painting's two dabs share one start.
  - `paintPoint` still takes `smooth` (the edge neighbours' average, read as
    they are) for painting from code; the golden results use it. The brush
    no longer offers it: Blur replaces it.
    Other edits still save the whole model.
- Blender's quick tools, with its keys, while painting:
  - **Gradient** (a tool; Blender's Weight Gradient, `weight-tools.mjs`):
    drag a line. **Type** Linear places each point along the line (behind
    the start counts as the start), Radial by its distance from the start
    over the line's length (a dashed circle shows where it ends). The
    brush's **Falloff** of that place mixes the point's own weight towards
    the Amount: all Amount at the start, its own weight at the end, and
    points at or past the end keep theirs. Before, Gradient faded to none
    and points just inside the end dropped to 0 beside points just past it
    keeping their weight (a seam); now it fades back to what was there.
    Blender also multiplies by the brush's Strength; here Gradient leaves
    Strength out (its default 0.5 would halve every gradient), so the start
    gets the Amount as before.
  - **This piece only** (Gradient and Fill; on, as they always worked): only
    the piece the line starts on (else the piece it ends on), or the piece
    under the pointer for Fill, changes: its connected points, found on the
    part whose shown surface is under the pointer, since a smoothed sleeve's
    own points lie nearer a forearm inside it. Every point of that piece
    changes, seen or not. Highlighted parts are the piece instead. Off: the
    whole model (or the highlighted parts), as Blender works on a whole
    object. Picked points (below) always limit both.
  - **Fill** (**Ctrl+X**, Blender's Set Weight): the Amount on the picked
    points, else on the piece under the pointer (This piece only) or the
    whole model. Its button says what it fills.
  - **Sample** (**Shift+X**): the Amount becomes the bone's weight at the point
    under the pointer.
  - **F** / **Shift+F**: the brush size / strength follows the pointer's
    distance from the circle's middle (200 pixels is full strength); a click or
    Enter keeps it, Esc or a right-click puts it back.
  Gradient and Fill set weights exactly (no Strength) and take Mirror painting
  along: the mirror image (found by position) gets the other side's bone. Each
  is one undo step.
- **Weights** (the Weight painting panel; Blender's Weights menu,
  `weight-tools.mjs`, `tests/modeler-weight-tools.test.mjs`). Each works on
  the picked points, else the highlighted parts, else every visible part, and
  is one undo step (none when nothing changes):
  - **Invert**, **Levels** (Gain × (weight + Offset)) and **Quantize** (to
    Steps even levels, a half rounding up) change the painted bone (Multi-Paint:
    the painted bones together), each point set as Fill sets it, so Auto
    Normalize, locks, Merged bones and Hand off hold. Invert gives points the
    bone didn't move all of it, as Blender's Add Weights.
  - **Clean**: every bone's weights at or below Limit (0.01 here; Blender's is
    0, which only takes zeros) leave the point, locked bones staying; Keep
    single keeps a point's largest rather than none. With Auto Normalize the
    rest are scaled to fill the share again.
  - **Mirror** (Blender's Mirror Vertex Group with Flip Names, for every
    bone): a point takes its mirror image's weights (the point nearest
    (−x, y, z), across parts too, within 0.1% of the model's size), each bone
    swapped for its other side's. **Swap sides** exchanges both sides at once,
    as Blender; **Left → Right** and **Right → Left** copy one side over the
    other (left is +X, where .L bones are). A Mirror part is left as it is:
    its two halves are one set of points, always mirror images. Points with no
    mirror image, or where a locked bone would change, stay; the message says
    how many.
- **Paint only selected points** (Blender's vertex selection masking): the
  model's points show as dots; a click (no drag) picks the point nearest the
  surface under the pointer within 12 pixels, Shift+click adds or drops one
  (ahead of picking a bone), A picks all, Alt+A none. Brushes, Gradient and
  Fill (Ctrl+X: the Amount on exactly the picked points, the tutorial's
  click-points-then-Set-Weight) then change only picked points; Mirror painting
  also changes the points lying at their mirror images. A drag still paints.
  Until a point is picked the brush paints everywhere. Picks are kept by part,
  point and half (`part:point:0|1`, 1 for a Mirror part's mirrored half), for
  the session only.

### Weight paint options

Blender's Weight Paint options, as its manual describes them, with the same
names (`src/modeler/weight-paint.mjs`; paint bar, Bone panel and Weight painting
panel):

- **Auto Normalize** (paint bar; saved as `weightPaint.autoNormalize = false`
  when off, on by default): on, painting keeps a point's bones adding up to 1,
  as 3D Nowdz always has. Off, only the painted bone's weight changes, anywhere
  from 0 to 1, nothing else is rescaled, and the animation divides by the total
  (as Blender's Armature modifier). Weights painted that way are kept as they
  are when saved and opened.
- **Lock weights** (Bone panel; the bone's vertex group `lock`): a locked bone
  can't be painted (the panel says so), and painting other bones never changes
  its weights, as a Merged bone's. Normalize All keeps them too.
- **Multi-Paint** (paint bar): Shift+click bones on the model to add or remove
  them; they are painted as one, each keeping its share: their sum with Auto
  Normalize (the other free bones share the rest), their average without (the
  others untouched). As in Blender, a point where they have no weight can't be
  painted, and they never go all the way to zero (`MULTI_PAINT_MIN`, 0.001
  together). The colours show the same sum or average.
- **Lock relative** (paint bar; only the colours): weights shown as if the
  locked bones were deleted and the rest re-normalized (a bone's weight ÷ what
  the locked ones leave). A locked bone itself shows as it is.
- **Normalize all** (Weight painting panel; one undo step): every painted point
  of the highlighted parts (or every part) gets its bones scaled to add up to 1,
  locked bones kept; when locked ones alone reach 1 the others go to 0; groups
  that move nothing are left alone (`normalizeStoredWeights` in
  weight-manager.mjs). **Keep this bone** is Blender's Lock Active: the painted
  bone keeps its weight too. Automatic points add up to 1 already.
- **Hand off to nearby bones** (Weight painting panel; saved as
  `weightPaint.handOff = false` when off, on by default): not in Blender. On,
  where a bone moves a point on its own, painting it down gives the rest to the
  bones automatic weighting would choose there (or its parent), as 3D Nowdz
  always has. Off, as Blender with Auto Normalize: the bone keeps the point
  until another bone has weight there.
- A stroke that can't change a point (nothing free to take the weight) leaves
  it exactly as it was and counts as no change.

With every option at its default, painting gives the same numbers as before
these options existed (`tests/modeler-weight-golden.test.mjs`).

### Weight colours

With one bone selected in Bones mode, while painting (or with **Show what the
selected bone moves** ticked; off at first, so Bones mode otherwise shows the
model as it looks, its textures and face included, for placing bones) every
point shows the bone's weight as Blender's Weight Paint mode shows it
(`src/modeler/weight-display.mjs`):

- The weight is blended across each face from its points, and only then turned
  into a colour, pixel by pixel. So halfway between a point at 0 and one at 1 is
  green, and a face runs through every colour in between, as in Blender. Before,
  each face took the average of its points as one flat colour.
- The colours are Blender's ramp (its `weight_to_rgb`, as recalled: values
  checked against the documented blue, cyan, green, yellow, red at 0, ¼, ½, ¾
  and 1, each brighter as the weight rises; recheck against Blender's source
  before relying on exact values). Shown as display colours; Blender blends
  them in its scene-linear space, so in-between shades can differ slightly.
- The value is the bone's own group weight (`groupWeights` in armature.mjs):
  every group the point has, not cut to the four deformation uses, blended with
  automatic weights where carried and automatic points meet exactly as
  `partWeights` blends them. Where a point has four bones or fewer it is the
  same number deformation uses.
- **Zero weights in black** (Bones panel > Skeleton, off by default; Blender's
  Overlays > Zero Weights > Active): points the bone doesn't move at all show
  black, fading into the colours around them, so a little weight stands out
  from none.
- WebGL (the usual view): the weight is a texture coordinate into a 256×2 ramp
  image (`weightRampImage`: black row, colour row), so the GPU blends weight and
  zero flag per pixel through the depth pass's existing textured batches.
  X-ray goes through the same ramp. No WebGL: each triangle is a canvas linear gradient along the
  direction its weight changes fastest (`gradientLine`), through the ramp every
  1/16 (within half a step of 0–255 of the curve), plus a black fade gradient
  for zero weights; even faces are one flat fill (with weights shown a redraw
  there costs about 10% more than with flat faces: Juniper, software rendering,
  about 115 → 128 ms).
- A part outside what the weight brush may paint stays one greyed colour.

### Vertex groups and stored weights

Blender keeps weights in **vertex groups**: a named list of point weights per
group, any number of groups per point, each weight 0–1, and a lock per group.
3D Nowdz keeps the same data (`src/modeler/vertex-groups.mjs`,
`src/modeler/weight-manager.mjs`), so Blender's weight tools can be built on it.

- `model.groups`: `{id, bone}` for each bone, with the bone's own id, so a stored
  weight `[id, w]` names the group and the bone at once and models saved before
  groups existed need no change; `{id, name}` for a group with no bone (its
  weights move nothing, as Blender's non-deforming groups; its id comes from
  `model.nextId`, so it never matches a bone); `lock: true` on a locked group.
  Opening a model (`readModel`) and `syncGroups` make a group for every bone and
  drop the groups of bones that are gone (their weights stopped counting
  already). Names are unique among all groups, bones' included
  (`uniqueGroupName`: Blender's `.001`, `.002`…), so a name still says which
  group it is in Blender.
- **The Vertex groups panel** (Bones mode, Blender's Object Data > Vertex
  Groups): every group, bones' first, with a lock icon each (the same lock as
  the Bone panel's Lock weights). Clicking a bone's group selects the bone, as
  clicking a group does in Blender's Weight Paint; clicking a group without a
  bone makes it the **active group** (`S.group`, used while no bone is
  selected), and Weight painting paints it. **Add group** makes one without a
  bone (named Group, Group.001…) and makes it active; **Remove group**
  (`removeGroup`) takes the active one and its weights off every part, points
  left with nothing going back to automatic; its Name field renames it
  (`renameGroup`). A bone's group can't be removed or renamed here: it goes
  with its bone and takes its name. Each is one undo step.
- **Painting a group without a bone** changes only its own weight, with Auto
  Normalize on or off (Auto Normalize keeps the bones adding up to 1 and
  leaves such groups out, as Blender's applies to deform groups only), and
  painting a bone leaves it as it is. A locked one can't be painted. Mirror
  painting finds its other side by name (Mask.L ↔ Mask.R). Clean's closing up
  scales the bones only. Deformation never sees these groups.
- Groups without a bone, their names, locks and weights are saved with the
  model. Open in Blender doesn't carry them yet: Blender gets the bones'
  weights, and a part changed in Blender comes back with Blender's bone
  weights only, so its masks are lost (parts not changed there keep theirs).
- Stored weights (`mesh.vdata.skin`, `{point: [[group, weight], …]}`) are read
  and written through the Weight Manager (`setStoredWeights`,
  `clearStoredWeights`, `remapStoredWeights`, `readStoredWeights`). They are kept
  as given: any number of groups per point, not rescaled to add up to 1, so a
  file opens with exactly the weights it was saved with. A group named twice
  on a point counts once (its weights added); a weight above 1 is cut to 1.
- **The four-bone limit is applied where weights are used, not where they are
  stored.** `limitTotal` keeps the strongest four bones of a point and scales
  them to add up to 1 (Blender's Limit Total, then the Armature modifier
  dividing by the total); weights within 1e-9 of each other go by group id, so
  every computer keeps the same four. Deformation (`partWeights`: the Pose preview, the
  stage, the weight colours, Open in Blender) and Export GLB use it. Painting,
  saving, opening, the Smooth modifier, glTF import and Blender's weights coming
  back don't trim. Before, every one of those cut a point to its four strongest
  bones and rescaled the rest, so painting one bone quietly changed others.
- **Auto Normalize** (see Weight paint options) is stored with the model as
  `weightPaint: {autoNormalize: false}` when off and is on by default. While it
  is on, painting reads a point's stored bone weights as shares of 1
  (`completeSkin`); off, as they are.
- Weights in a group with no bone are left alone by painting, applying a
  skeleton and deformation; a point storing only such weights keeps automatic
  bones beside them.
- Golden results (`tests/support/weight-golden.mjs`,
  `tests/fixtures/weight-golden.json`, `tests/modeler-weight-golden.test.mjs`)
  hold what the Juniper and Kettle examples give for weights, posed points, a
  fixed paint series, saving, glTF export, merging a bone and applying a
  skeleton file. They were recorded before this data layer; the three results
  that changed with it are a point that now keeps its fifth and sixth bones
  (merging Chest, then painting) and glTF weights opening exactly as the file
  stores them (no longer rescaled, a 0.000001 difference).

### Skeleton files

File > **Save skeleton…** writes the bones alone as a `.nowdzskel` file
(`src/modeler/skeleton-file.mjs`, format `stykNowdz.skeleton` v1: each bone's
id, name, head, tail, parent, layer state, face settings, Strength and Reach,
Sway and Bendy segments, plus the origin). Painted weights stay with the model: they belong to its
points. **Load skeleton…** puts a file's bones in place of the model's (asking
first when it has bones; one undo step), as saved, without fitting: a bone
named like one the model has takes that bone's id, so weights painted for it
stay; weights for bones that are gone are dropped and the bones left share the
point out to 1 again (a point left with none goes back to automatic), and so
are parts' and folders' links to them and their vertex groups; groups with no
bone stay. A file with
loops or missing parents loads with those bones hung from the root.
- `src/modeler/weight-paint.mjs`: a painted point stores complete weights in
  `part.mesh.vdata.skin` (where an imported rig keeps its weights, saved with
  the model, through the Weight Manager), keeping every bone it has, and its
  bones always add up to 1 (Auto Normalize): weight taken from the
  bone goes to the bones already there, or where it had the point alone, to the
  bones that would have it without it. Weight taken away (Remove, or any
  brush lowering it) goes only to bones that don't ride on the painted bone
  (`ridersOf`: everything below it), else to its parent, so an erased spot
  really stops moving when the bone turns: erasing Shoulder.L from the chest
  gives it to the Chest, not to UpperArm.L, which the shoulder carries along.
  Bones below it keep what they had. Painted points no longer follow
  automatic changes (Strength, Reach, moving a bone) until **Back to
  automatic** forgets them.
- `partWeights` (armature.mjs): a part with carried weights gets complete
  weights on its own points (`completeSkin`: carried, automatic for the rest),
  which travel through Mirror (the copy's bones as negated ids, read back as
  the other side's bone by `sideResolver`) and Smooth. A smoothed point blends
  them with the automatic weights of the shown shape by how much of it comes
  from carried points (carried as a point value through Smooth), so points away
  from the brush keep exactly their automatic weights; at a brush edge a few
  percent of the painted area's neighbours can blend in, as at a Blender brush
  edge. Open in Blender sends a painted part's own points' weights
  (`{cage: true}`) as vertex groups.

A part set to **Moves with** a bone follows it rigidly; its mirrored half
follows the opposite-side bone. A part that lies along one bone (at least 70%
of its points, per side for mirrored parts, project onto that bone's span
widened by 35% of its length) is bound rigidly to it too, so sleeves,
forearms, legs, shoes and heads keep their shape instead of pinching where they
touch the next bone. It is not bound when more than 12% of its points run on
past a joint: beyond the span at a child's end or the parent's end, or along
the middle of the parent itself and nearer it (a leg in one piece from hip to
ankle, a shoe in one piece with the shin), so it still bends there. A parent
much shorter than the bone (under 40% of its length: a neck under a head)
doesn't count. Nor is it bound when its bounds hold most of a child bone (6 of
9 samples along it): a tall boot in a piece of its own holds the whole foot
bone, and bound to the shin it left the Foot bone moving nothing; it now
blends, its sole and toe with the foot and its top with the shin.

On a humanoid skeleton (bones named Neck, Head and UpperArm), a part centred
above the base of the neck and inside the shoulders (hair, quills, ears, a
hat) takes only the Head and Neck, even where it hangs down beside an arm or
behind the chest.

**Humanoid skeleton** fits the bones to the model itself (`fitHumanoid`, like
the marker step of an auto-rigger), reading the surfaces (sampled about every
1/60 of the height, so low-poly boxes have points in their middle) for:

- the crotch: going up from the ankles, the first height where the middle
  (X ≈ 0) fills in for good;
- the legs' X halfway up, and the trunk's half-width just above the crotch (the
  run of points out from the middle with no wide gap, so arms held out on a
  short cartoon trunk don't count);
- the hands: the widest point. Arms reaching less than 2.4× the trunk's
  half-width (down at the sides) fall back to an average adult fitted to the
  model's height and width, as before;
- the arm's line, tracked in from the hand tip a slab at a time around the
  previous centre, then fitted straight (Theil–Sen) through the forearm and
  upper arm so hair or quills beside the shoulder don't pull it. The wrist is
  where the hand's dense points (fingers, a fist, a glove) end, kept to 60–85%
  of the way out; the elbow is halfway to it;
- the ankles: going up, where the foot (long front to back) narrows into the
  leg; the toes: the foot's far end on the side it reaches further, which also
  gives the facing (±Z); knees halfway, nudged forward;
- the spine: the middle of the trunk front to back at each height, the chest
  60% of the way to the shoulders, the neck a fifth of the way from the
  shoulders to the top.

It is tested on a cartoon figure in separate pieces (big head, spikes behind
it, one-piece legs, large shoes, dense fists) in a T and an A pose.

### Pose mode

Bones panel > **Pose** (as Blender's Pose mode): drag a bone to turn it about
its start, in the view's plane; the bones below follow and the model bends by
its weights, so you can see how it will move before **Add to animation**.
Grabbing a joint shared with the parent turns the parent. Weight painting works
on the bent model (the brush finds the same spot on the unbent shape), so a
bad bend can be painted out while you look at it. **Reset pose** straightens
every bone and **Stop posing** (or leaving the Bones tab) ends it. A pose is
only a preview: it isn't saved, isn't an undo step and never moves the bones'
rest positions; G, R and S are blocked while posing.

**Preserve volume** (Bones panel > Skeleton, on by default, as Blender's
Armature modifier option) sets how a point between bones bends: on, the bones'
motions are blended as dual quaternions, so a bent or twisted joint keeps its
thickness; off, Blender's default linear blend, which pinches at bent elbows,
knees and waists. The Pose preview, the stage and Open in Blender all follow it,
so the preview bends exactly as the animation will. Stored as
`model.preserveVolume = false` when off; the stage mesh gets `skinning:
'linear'` (docs/SPATIAL-MESHES.md). Figures made before keep their meshes as
they were.

`src/modeler/pose.mjs`: a pose is a Map of bone id → quaternion about the
bone's head in the rest frame; `poseFrames` composes parents first
(`turn = parent.turn · own`, the head carried by the parent), `posedMesh`
moves points with the stage's own skinning (`src/skinning.mjs`, `skinPoint`,
each bone's frame as the stage keeps it: rotate by `turn`, then move by
`at − turn·head`) by `skinningMethod(model)`, and `turnBone` turns a bone by a
rotation given in the scene's frame. Before, the preview used a linear blend of
its own while the stage used dual quaternions, so the two differed by up to
about 0.02 model units at bent joints; `tests/skinning.test.mjs` checks they
now agree to 0.00001 for both settings.

### Face sets

Expressions are made the 2D puppet way: replaceable mouths, eyes and brows, one
shown at a time. A **swap set** is a folder in Layers whose direct parts (or
folders) are its choices (`folder.swap`, `folder.shown`, `folder.bone`;
src/modeler/layers.mjs). Right-click a folder › **Make swap set**; each choice
row then has a round button, and the filled one is the one showing. Choices not
shown are left out of the view and of picking, never out of the figure;
selecting a choice shows it. A swap set can't sit inside another. Each set rides
a bone, the head unless **Attach to** another was chosen.

- **+ › Starter face** (src/modeler/face-sets.mjs, `starterFace`) adds a Mouth
  set (Closed, Open, A, O, Smile) and an Eyes set (Open, Closed, Happy): flat
  shapes made as rings around their middle and pressed onto the face from the
  front (`shrinkwrapPoints` along -Z, a little in front of the skin) so they
  follow its curve. The face is the part named Head or Face (not hair), at
  anime heights: mouth 22%, eyes 45% of it. They have no outline and no toon
  shadow. With `adopt` the model's own Eye, Mouth and Brow parts become the
  first choices and the others are made where they are; `brows` adds Angry and
  Worried brows turned about each brow's middle as seen from the front.
- **Stick to face** (a choice's or set's menu) presses parts onto the face as
  they are seen in the view, just in front of the skin (`stickToFace`).
- **Look at the face** frames the face in Front view and opens the **Second
  view**: a small read-only view in the stage corner from another side (Side,
  Front, Back, Top, the other side; the view bar's Second view), drawn with
  the same picture each time the main view is, with the active part's selected
  points, so a feature's depth can be checked while placing it from the front.

On the stage (export-figure.mjs) each choice is a hidden **choice bone** under
the set's bone (`<set> › <choice>`, `_stykPoseChoice: {group, label, shown,
hidden: 0}`), and its parts ride it whole. A choice with no length collapses
(rig-spatial.mjs `choiceScale`), so a new figure starts with only each set's
shown choice (`withChoicesHidden`), and updating a placed figure starts choices
it didn't have hidden (`replaceFigureDefinition`'s `newLengths`) while every
frame keeps its own. Choice bones have no handles. The **face badge** on the
head opens a menu with each set's choices (the one showing checked) and, when
the figure also has face bones, Show face joints; picking one changes that
frame's pose in one undo step, and keys like any pose. Between eased keys a
choice switches at the next key instead of growing or shrinking
(geometry.mjs `evaluatedNativeFrame`; the tweener's Push likewise).

### Billow

A part can billow on the stage, like Blender's Displace modifier with an
animated noise texture: its surface churns slowly in soft lumps, which makes
cloud hair, smoke or a ghost's tail read as soft and alive even when the
character stands still. The part's **Billow** under Look is Off, Gentle or
Strong (`part.billow`; off is not stored). On the stage (export-figure.mjs
`billowOf`) each of its vertices, and its outline's, carries how far it
churns, how big its lumps are (both as parts of the part's size) and how fast
(`spatialMesh.billow`); the engine (styk-eval billow.rs) moves each vertex
before skinning by a smooth field of waves that drifts with the frame's time,
so the part still follows its bones and a frame looks the same however it is
reached. Sway and Billow work together: Sway swings the clumps, Billow makes
them churn. Billow and Cloth work together too: a cloth's hanging points churn
about where the cloth puts them (cloud hair set as cloth still billows).

### Cloth

A part can be cloth on the stage, like Blender's Cloth modifier: a cape, a
hood, a skirt hangs and flows. Its **Cloth** under Look is Off, Silk, Cotton or
Heavy (`part.cloth`): silk falls slowly and flutters, heavy cloth falls hard
and swings little. Model and weight the part as usual; on the stage
(export-figure.mjs `clothOf`, `spatialMesh.cloth`) its points that touch the
rest of the body are pinned and follow their skin (the top tenth when none
touches), the others are a net along the part's edges that the engine
(styk-eval cloth.rs) runs over the two seconds before each frame from the cloth
as its skin puts it: gravity pulls it, it is drawn back part of the way toward
where its skin puts it (so a sleeve keeps round its arm and a cape keeps its
cut), the net keeps its edges' lengths, the air holds it back as the figure
moves (a cape streams behind a run), and it stays out of the bones (capsules:
each body bone as thick as the body's outside about it, where three in four of
its points lie within, plus a gap of half a typical cloth edge so the cloth's
faces do not cut into the body between its points; each bone the cloth is worn
on a little thinner than the cloth about it). A cloth point is never pushed
further from a bone than its skin puts it, so a cloth made to sit close to the
body keeps its shape and only stops falling deeper. The outline follows the cloth. One kind for a
figure (the first cloth part's). The stage, playback and exports show it; the
3D Nowdz preview shows the cloth as skinned.

### Wind

Like Blender's Wind force field, the scene can have a wind that blows on what
moves by itself: cloth, swaying bones and puffs. With nothing selected on the
stage, the inspector's **Wind** sets its strength (stage pixels a frame, 0–60),
direction (degrees on screen: 0 blows right, 90 down, 180 left, −90 up) and
gusts (0–100%: it rises and falls over time, never blowing backwards), read
by styk-eval wind.rs. Each of them takes the wind as the air's own speed, so a
wind to the left streams a cape as running to the right would; puffs drift with
it.

On a layer timeline the wind is keyed on the Scene track, as the scene colour
is (`setSceneWind`, styk-edit scene_wind.rs; src/scene-wind.mjs): changing it
sets the Scene key at the playhead (a held key before it changes unless Auto
key is on), stored as that pose's `_stykWind`, and the wind holds until it is
keyed again: the Scene keys after it that blew the wind it replaced take the new
one too, up to the first that blows another; a strength of 0 is a still key. Cloth, hair and puffs ease into a
change by themselves, so a key that picks the wind up or drops it reads as a
gust or a lull. On a timeline without layers, and wherever no Scene key sets
one, the wind is the project's `_stykWind` (`updateProject`); the inspector and
the fan show the wind at the playhead. The engine reads the wind of each tick
(`Prepared::wind_on`): the Scene track's pose there, or the key's on a timeline
without layers.

A wind can blow from a spot, like a fan in Blender: the inspector's **Reach**
(stage pixels; 0 blows everywhere) makes it strongest at its fan and fade out
smoothly by that distance, blowing only ahead of the fan (it fades out a short
way behind it). The spot is the project's (`_stykWind` `x`, `y`, `reach`; a
reach given first puts the fan in the middle of the stage). Each figure feels the
wind where it stands on each tick (`Prepared::air`, wind.rs `Spot::share`), so
walking out of its reach calms its hair and cloth.

On the stage the wind shows as a green fan (src/wind-gizmo.mjs), two rings like
Blender's Wind field with an arrow that points the way it blows and grows with
its strength: in the stage's lower right corner for a wind that blows
everywhere (the same wherever the view is), at its spot with a dashed ring as
far as it reaches for one that blows from a spot. With nothing selected, drag
the arrow's dot to aim it and pull it out for a stronger wind (back into the fan
stops it), and drag a spot's fan to move it; each drop is one undo step (a Scene
key on a layer timeline), the gusts are kept, and the inspector shows the same
numbers. With a figure selected the fan only shows, faint, while there is wind;
it hides during playback and is never exported.

### Puffs

A part can shed little clouds on the stage (a cloud hair's wisps): its
**Puffs** under Look is Off, A few or Many (`part.puffs`). On the stage
(export-figure.mjs `puffsOf`) the part gets little clouds of four lumps each, six or
twelve, coloured like one of its faces (its texture at that face's corner), listed in `spatialMesh.puffs` with the part's own vertices; the engine
(styk-eval puffs.rs) makes each blob one puff at a time on a beat of its own:
when the character moved fast or landed hard at the blob's latest beat, a puff
breaks off about the part where the character stood then, drifts up and behind
the move, swells and shrinks away over a second and a half; otherwise the blob
is folded away. The puffs follow how the whole figure moved (its root), so a
frame looks the same however it is reached. Many lets puffs go at gentler moves
than A few.

### Holding a prop

A hand with finger bones (two or more chains hanging from the hand bone, named as
fingers are: Index, Middle, Ring, Pinky or Little, Thumb, Finger) closes on what
it takes. `handFit` (src/modeler/grip.mjs) reads where the palm is from the bones
(across the knuckles toward the thumb, along the straight fingers, and the side
the thumb lies toward) and how thick the palm and fingers are from the skin.
`gripFit` lays the handle in the palm, its thickness read from the prop about its
Handle (`handleRadius`), pointing along the knuckles, and turns each finger bone
about it until it touches, the thumb from the other side.

On the stage (export-figure.mjs `gripBone`) a prop in a hand hangs from three
joints of its own, marked `_stykGrip: {prop, place, part}`: `palm` slides it off
the palm, `hold` turns it in the hand, and `slide` slides it along its handle, so
it always turns about the palm and slides the way it points. The slides are the
rig's own sliding joints (`motion: {type: 'slide'}`), so an older version shows
the same pose. `hold` also carries the hand's `width`, the `axis` the fingers turn
about and each finger's `joint` and `angle` closed.

Picking a hand under **Choices** closes its fingers on the prop and opens the
hand that held it, in the same undo step and in the same frames. Fingers posed by
hand are left as they are. While a hand holds a prop, the inspector's **Grip**
(src/prop-grip.mjs) has, for each: **Slide** (along the handle, never past the
prop's ends), **Off palm**, both in shares of the hand's width, **Close fingers**
(0% open, 100% on the handle) and **Turn in hand**, which picks the joint its
rings turn. All are read from the pose and written to it (`setGrip`), so they key
and ease as any pose does. A hand without fingers has all but Close fingers.

A character put on the stage before this holds props as it did until it is
updated from 3D Nowdz.

Not yet: one prop held in both hands.

### Letting go

A prop can leave the hands for a while: thrown, dropped, stuck in the ground.
On the stage, select the character and pick **Let go** in the prop's set under
Choices (prop-let-go.mjs): from the playhead on, the prop is a figure of its
own (`modelToFigure(model, {loose})`: the prop alone, as it sits in the place
it was shown in, turning about its grip, without the model source), standing
exactly where it was shown, with the same turn, size and flip, and the
character shows none of it. Move and spin it like any figure. Choosing a place
(or Hidden) again while it is loose catches it: the place shows from there on
and the loose copy leaves those frames. Each is one undo step (styk-edit
`setPropPlace`), applied from the playhead through the later keys of the
character's layer that showed the same place, so a later change of place
stays. The loose copy carries `_stykLooseOf` (the holder's uid and the set).

### Sway

A bone can sway on the stage, like Blender's spring-bone add-ons: a cape, a
coat's tails, hair or a ponytail lags behind whatever carries it, swings past
when that stops and settles. The bone's **Sway** in Bones is Off, Soft, Medium
or Stiff (`bone.sway`, armature.mjs `swayOf`; off is not stored; Symmetrize
copies it to the other side). Soft swings about once a second and takes a few
swings to settle, Stiff quickly and once; face bones have none.

On the stage (export-figure.mjs) the bone's joint carries `_stykSway`, and the
engine (styk-eval sway.rs, docs/engine/evaluation.md) adds the swing to the pose
as keyed, never storing it: pose the bone as usual, and dragging it moves it as
far as the pointer goes. The swing answers the bone's parents bending and
turning and the character moving (running makes a cape trail; a jump's fall
lifts hair hanging down toward the side it leans to in depth, behind when it
hangs straight, and it settles back on landing),
and swings what hangs below the bone with it; a swaying bone below another adds
its own swing to that one's. A cape of several bones, each set to sway, ripples
down its length. The swing starts at rest on the first frame of the animation.
The stage, playback and exports show the swing; while you pose, a bone's handle
stays on its pose as keyed, so new keys never take the swing in.

A swaying bone stays out of the body (**Stays out of the body** under its Sway,
on unless turned off; `bone.swayCollide: false` when off, armature.mjs
`swayCollides`). On the stage (export-figure.mjs `hairOf`, `spatialMesh.hair`)
the swaying bones and the bones below them are listed, parents first, with the
body bones they stay out of (capsules as thick as the body's outside about each,
none of the hair's own bones). Drawing the mesh, the engine (styk-eval hair.rs)
builds the pose as keyed too (bones only) and turns each swaying bone about its
start so its tip goes no deeper into a capsule than the capsule's thickness, and
never deeper than its tip lies in the pose as keyed: hair posed close to the
head or resting on a shoulder stays as posed, and only the swing stops at the
body; the bones below follow. The pose's angles are not changed, only what the
mesh draws, so keys, handles and a bake are as before. A swing fast enough to
carry a tip right across a thin bone between two frames can still pass it.

To see the swing while posing and change it, select the character on the stage
and use **Sway › Bake into keys** in the inspector (styk-edit sway_bake.rs,
`bakeSway`): it writes the swing into the character's layer over the whole
animation, on your own keys or on 1s, 2s or 3s (keeping your keys too), as one
undo step. The baked poses carry `_stykSwayBaked`, which stops the live swing
for them, so it is not added twice. The scene's wind is left out of a bake and
keeps blowing the baked poses live (as if the figure stood as it does on each
tick), so the Wind fan still moves baked hair. **Back to live sway** (`unbakeSway`) takes the
bake out again without undoing anything done since: the baked poses keep the
angles the swing changed (`_stykSwayBaked.before`), so the swaying bones go back
to them (changes made to those bones since the bake go too) and swing live. Other
figures on the same layer get keys at the new frames too, posed as they were.

### Bendy bones

A bone can bend like Blender's bendy bones (B-Bones), for tails, hair,
tentacles, spines and hose arms: **Bendy segments** in Bones cuts it into 2 to
32 pieces that curve between its two ends (1 is a straight bone, and is not
stored; `bone.bendy = {segments, easeIn?, easeOut?}`, armature.mjs `bendyOf`,
`setBendy`; Symmetrize copies it, skeleton files keep it, face bones have none).
With several bones picked (Shift+click) the panel sets them all at once.

A bendy bone curves together with the bendy bone it touches: its child that
starts where it ends, and its parent when it starts where that one ends
(`src/bendy-bones.mjs` `bendyNeighbours`; where several children start there,
the one that goes on straightest). At their joint both are turned halfway
between them, so the skin runs through it in one curve. A joint with a bone that
is not bendy stays sharp, so a bendy arm does not bend at a shoulder that is
not (Blender's automatic handles curve toward any connected bone). **Ease in**
and **Ease out** say how far the curve reaches into the bone from its start and
its end: 1 is a round bend, 0 keeps that end straight, 2 reaches furthest.

Nothing about posing changes: the joints, keys, IK and Sway stay as they are,
and only the skin between a bone's two joints follows the curve (a cubic Bézier;
each segment's end has a turn and a place, and a point moves by the two it lies
between, blended as skinning blends bones, so a tube keeps its thickness). 3D
Nowdz draws a bendy bone as its curve, with a dot at each segment's end. More
segments need a mesh with enough edge loops along the bone to show.

How much they bend is a value of the pose, too: **Bend** in the 3D rig panel's Bendy bones (`_stykBendAmount`, 0 to 1,
all of it when missing), keyed and tweened as its size is, so they can be off (0%) in some frames.

On the stage (export-figure.mjs) the bone's segment carries `_stykBendy`, and
the engine (styk-eval bendy.rs) curves the skin the same way as the Pose
preview (tests/bendy-bones.test.mjs compares them). An older StykNowdz leaves
the setting alone and shows the bone straight. The curve can't be keyed by
itself, and .blend, FBX and glTF files get straight bones.

### Glowing marks

Marks painted on a model's textures, such as a character's power markings, can
glow on the stage: the anime power-up cue (src/modeler/glow.mjs). **Texture ▾ ›
Glowing marks…** in the UV editor shows the texture's main colours as swatches
(near shades counted as one, none under 0.15% of the picture); pressing one
makes that colour glow for the whole model (up to eight, kept as
`model.glow.picks`): every texture it is painted on glows, the eyelids and mouth
shapes of a face from layers too. A small picture shows the texture dimmed with
what glows lit, and a line names the textures the colours picked are found in.
**Glow colour** is one for the model (`model.glow.color`); left alone it is the
first colour picked made bright and vivid, dark purples leaning toward violet.
Each change is one undo step; **Stop glowing** clears the picks. A model saved
when picks were kept with each texture (`texture.glow.picks`) opens with them
gathered into the model's, near copies counted once.

A pixel glows by how near it is to a colour picked: all of it within 28 (RGB
distance), fading out over 18 more, so smoothed edges glow too and black
outlines stay out of dark purple marks. Every dark colour is that near every
other one, so a colour picked with any colour in it also wants the pixel to
have it: three quarters as much of its hue as the pick has, fading to none at
under half, and seven tenths of its saturation, none at half (a mark smoothed
into black keeps its saturation). Dark grey clothes, the dark lines of eyelids and mouth shapes, a
muted mauve inside a mouth and outlines smoothed into skin stay out of dark
purple marks however near they are; a mark's own smoothed edge keeps it; a grey picked still glows its
greys. At Done (glow-images.mjs) every texture
is looked through, and each one a colour picked shows in gets two pictures its shape, at most 1024 pixels a side: the marks in
the glow colour with a soft fringe a little past their edges, and their
white-hot core. They are made then, from the texture as last painted, so a
colour painted over no longer glows.

On the stage (export-figure.mjs) the mesh's `glow` names a hidden **Glow
control** bone (`_stykGlow`, no handle) and the pictures of each texture slot
that glows (`texture`) and of each 2D face drawing that glows (`image`, the
same picture the face draws, so the engine finds it as the same image). The
bone's length is the glow: its rest length is off and twice it full, so it keys
and tweens like any length. The inspector's **Choices** sets it, Off, Low,
Medium, High or Full (`_styk.poseChoices`, group Glow), and between keys the
glow fades. The engine (styk-eval glow.rs, docs/engine/spatial.md) lays the
pictures over the faces that show each texture, at their depth and never shaded:
the colour at the glow's strength, then the core, which shows from past half and
is all there at Full. A 2D face's drawings go on over the glow, so an eye drawn
over a glowing mark covers its glow as it covers the mark. A drawing with marks
of its own (closed eyelids painted with them) glows right over itself, placed,
cut and faded as it is, and the drawings laid after it (brows, say) cover that
glow. The rest of the figure is as it was.

### Attachments

Props such as a sword and its sheath are modelled with the character, in a
top-level folder in Layers named **Attachments** or **Accessories**
(src/modeler/attachments.mjs). Each part or folder directly inside it is one
prop (Sword, Sheath). Two bone names give a prop what it needs, and nothing
else is set up:

- **Handle**: where a hand holds the prop. Its head is the grip and it points
  the way the prop points out of the hand (a sword's Handle runs from the grip
  toward the blade). Handle.001, Handle 2 and the like count too.
- **Mouth** (optional): where another prop slots in, at a sheath's opening.

A Handle or Mouth belongs to the prop it lies in: a Handle to the prop that
surrounds it most closely, a Mouth to the outer of the props passing through it
(the sheath, not the sword sheathed in it), each prop taking at most one of
each. A bone dragged onto a prop's Handle or Mouth in Bones belongs to that prop
whatever lies nearest. Face bones are never a prop's.

Where a prop starts is where it was put: a prop through another prop's Mouth
starts in that prop (the sword "In Sheath") and rides the bone that prop rides;
any other rides the body bone nearest its Handle (or its middle without one), a
prop by the hips the hips rather than a thigh ("On Hips"). A prop with a Handle
can also go in each hand: the body's bones named hand or palm (not fingers),
labelled Left hand or Right hand by their side. A hand with fingers holds it in
its palm (Holding a prop, below). In one without, the Handle's head sits halfway
along the hand bone and the prop points out the front of the fist (`gripOf`; up,
for a hand pointing forward). Either way it is turned the shortest way from how
it was modelled.

On the stage (export-figure.mjs) the props stay part of the character's figure,
so they hide behind and in front of the body correctly and keep its toon
shading, outlines and textures. A prop's parts and its Handle and Mouth bones
leave the skin and the skeleton (a bone below one hangs from the bone above it);
each place is a hidden choice bone like a swap choice (`Prop <part or folder> ›
<place>`, `_stykPoseChoice` with the prop's name as its group, plus
`_stykAttachment: {prop, place}`) from the bone it rides to the grip and along
the Handle, carrying a copy of the prop's parts whole. Where it was modelled
shows first and the hands start hidden. The inspector's **Choices** picks each
prop's place in a frame (or Hidden), one undo step that keys like any pose, so
the sword leaves the sheath without moving it. The shown place has a handle (in a
hand, its grip's):
pose it like any bone to turn the prop in the hand. Props aren't in the face
badge or its menu. A model with nothing but props goes to the stage whole.

Not yet: in 3D Nowdz's Pose preview a prop still bends with the bones near it;
the sword "In Sheath" stays at the hips when the sheath goes to a hand; a prop
can't be handed to another figure on the stage, or saved to the library on its
own.

### Face from layers and eye rig

Right-click the face part (named Face or Head) for **Eyelids…**, **Mouth…**
and **Blush & sweat…**: the tutorial way of rigging 2D eyes, with every piece of
the face a texture painted on the face's UV layout. Right-click a bone named
Iris.L, Pupil.R, Sclera.L, Eyeball.R or EyeWhites.L for **Eye rig…**: it picks
the eye whites and iris and makes the bone the eye's control, and **Pair with**
moves both eyes with one bone. See docs/FACE-RIG.md, "Face from layers". A
painted 2D face from before (no longer added from **+**) stays editable from
the part's menu.

### Face rig

Face bones still work alongside or instead of face sets.

**Face bones** (Bones panel) adds a face rig on the head: Jaw, LipUpper,
LipLower (under the jaw), LipCorner, Brow, Lid (upper eyelid) and Eye, .L and .R
where paired (`faceSkeleton`). They are fitted to the head bone (a bone named
Head; with none, one is added through the model, for a head modelled on its
own) and to the face's surface in front (+Z), at anime-ish heights: mouth 22%,
eyes 45%, brows 58% of the head. Running it again replaces them. Adjust them
like any bones (Mirror .L to .R copies the face settings), and set each eyeball
part to **Moves with** its Eye bone; **Move to selection** puts the selected bone
at the centre of the selected points or parts (its own side of a mirrored
selection), as Blender's cursor-to-selected.

A face bone (`face: true`, the **Face bone** checkbox) is posed like any joint
(it turns about its head), but:

- It is left out of the body's weights, so the head still binds to Head.
- It pulls only the skin around its tip, fading out (smoothstep) over **Reach**
  (`reach`, model units; 0 for the eyes, which move eyeballs rigidly), on skin
  that mostly follows the body bone it hangs from. Overlapping pulls share a
  point (squared, so the nearest wins) and the body keeps what they leave.
- **Pulls skin** (`cut`) keeps it to skin below (Jaw, LipLower) or above
  (LipUpper) its own head, over a soft band, so opening the jaw doesn't drag
  the upper lip.
- Parts set to Moves with a body bone (hair, a hat on Head) take no face pulls.
- On export the bone's joint gets `_stykControl: {level: 'face'}`.

On the stage, face controls stay hidden so the head isn't crowded: a figure with
any shows a small face badge beside its head joint. Clicking it shows that
figure's face joints (the badge turns blue); clicking again hides them. The
**Face controls** switch in the 3D rig panel does the same, a joint chosen from
Articulation stays visible on its own, and Build and joining show them all. Like
Show / hide joints, this is presentation state per editor (`rigFaceShown`,
src/face-badges.mjs): it never changes the pose or the figure and is not an
undo step.

## Files

| File | Purpose |
| --- | --- |
| src/modeler/matrix.mjs | Pure 4×4 matrix math |
| src/modeler/topology.mjs | validateMesh, the topology rules and TopologyError |
| src/modeler/mesh.mjs | Polygon mesh and its atomic edit operations |
| src/modeler/primitives.mjs | Primitives, the Base character, the default palette |
| src/modeler/model.mjs | Model document, validation, mirror and smoothing |
| src/modeler/armature.mjs | Bones, humanoid templates, automatic weights |
| src/modeler/export-figure.mjs | Model → figure |
| src/modeler/obj-format.mjs | OBJ/MTL import and export |
| src/modeler/gltf-format.mjs | glTF 2.0 (.glb, .gltf + .bin) import and export, with skeleton and skin weights |
| src/modeler/fbx-format.mjs | Binary FBX import and export, with skeleton and skin weights |
| src/modeler/stl-format.mjs | STL import (binary and ASCII) and export (binary) |
| src/modeler/blender-link.mjs | Open in Blender: the link format and merging Blender's changes |
| desktop/blender-bridge.cjs | Finding and starting Blender, watching for its saves |
| desktop/blender/styk_link.py | The script Blender runs: builds the scene, sends it back on save |
| src/modeler/viewport.mjs | Camera, projection and drawing |
| src/modeler/modeler-ui.mjs | The workspace |
| src/styles/features/modeler.css | Its styles |
| tests/modeler.test.mjs | Operations, weights, export and re-editing |
| tests/modeler-integrity.test.mjs | Matrix purity, topology rules, atomic edits |
| tests/modeler-blender-link.test.mjs, tests/blender-bridge.test.mjs | The Blender link's merge rules and desktop session |

## Not yet

Sculpting, weight painting by hand, UVs and
textures, and glTF. Faces are flat-colored in the animation (the viewport adds
lighting only while modeling).
