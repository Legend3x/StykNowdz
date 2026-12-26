# Stick Nodes import in StykAnimate

Implemented and verified on 10 September 2026. The importer converts supported
Stick Nodes assets into editable native StykAnimate documents and movie clips.
It does not promise identical output from every Stick Nodes version or reproduce
all of the original application's procedural behavior.

## Opening files

Use Open, drag a file onto the workspace, or use the desktop Open dialog.

| File | Result |
| --- | --- |
| `.nodes` | Inserts an editable figure into the current scene. |
| `.nodemc` | Inserts one native movie-clip container with a shared editable timeline. |
| `.stknds` | Opens a complete project, including its figure library, movie clips, stored poses, sprites, text, backgrounds and camera keys. |
| `.zip` | Lists supported assets in the archive; selecting an entry imports it using the same path. |

Select a clip and use **Edit movieclip** to edit its contents. **Done** returns to
the parent scene. Clip instances use the existing StykAnimate playback engine,
including independent source FPS, saved frame offsets, single-frame, hold and
loop playback. Editing a definition updates its instances; the importer does not
expand every instance into a separate copy of its animation.

Save projects as `.styk`, reusable figures as `.stkz`, and movie clips as
`.stykmov` (the existing `.stkz` container also retains clips). These formats
preserve import metadata and shape extensions. Importing never overwrites the
source Stick Nodes file. PIV/STK export rejects imported shape/sprite extensions
that those formats cannot represent, instead of silently changing their artwork.
The extensions render through the shared GPU, Canvas and SVG geometry path.

## Supported layouts and differences

The inspected full-project loader covers version/build **431/117**, and
additional real-corpus profiles for figures and movie clips extend through
**434/121**. These are evidence boundaries, not import cutoffs.

**Untested versions and profile combinations are attempted automatically**, using
the existing version-based field rules. Future files that retain the known
structure can therefore import, including raw/compressed figures, movie clips,
full projects, ZIP entries and independently versioned embedded figures. The
original version/build and source SHA-256 remain intact. Import notes identify
best-effort decoding, and `_styk.sticknodes.layoutGuesses` records each untested
profile and the assumption used. Inserted assets preserve these notes too.

An unfamiliar version number alone does not reject a file. The attempt can still
fail if its records no longer fit the reader: exact end-of-file consumption,
valid references, finite numbers, checksums and resource budgets are still
required. Even a structurally valid guess may have different visual or behavioral
semantics, so review the imported result. This is not universal compatibility.

Stored figure geometry, per-pose styles, ordering, sprites, delays, available
tween settings, source FPS and clip cursors are converted. Source IDs become
native editable handles. Basic movement, pose edits, duplication, deletion,
Set Origin, undo/redo and editing inside clips use native editor operations.
Custom shape metadata follows physical handles when topology changes.

Import notes explicitly identify remaining differences:

- Smart stretch, floaty motion, locks/connectors and other native solvers retain
  their stored poses; their procedural dynamics are not recreated.
- Filters become editable effects (see Filters below). Their sizes and blending
  are close to Stick Nodes' rather than pixel-exact.
- Sprite corner distortion is retained as metadata; rendering uses the affine
  sprite transform, including separate X/Y scale, flips and pivot.
- Text is editable using bundled Noto Sans outlines. Font metrics may differ;
  missing glyphs use `?`, with original text retained in metadata.
- Audio names are preserved as external references. Audio files are not supplied
  by the project container and must be added separately.
- Camera wobble becomes a Handheld camera move (see Filters below). Camera
  tracking bindings and repeat-loop control flow are retained but not simulated.
- Attachments with matching joint positions become native joins. Offset joins
  retain stored poses and source join metadata, with a note to reattach them for
  new authored attachment motion.
- Embedded legacy bitmap backgrounds are retained. Native background fitting
  can differ from the original fit settings, which remain in metadata.

The converted document carries source profile, filename, SHA-256, project
settings and warnings under `_styk.sticknodes`. Inserted standalone assets carry
the same provenance under `_styk.sticknodesImport`. Keep the original source
file when exact native behavior or future reconversion matters.

## Filters and camera wobble

`src/sticknodes/filters.mjs` turns the filters each instance (figure, movieclip or
sprite) records per pose into its figure effect stack, in this order:

| Stick Nodes filter | Effect | Mapping |
| --- | --- | --- |
| Saturation, Hue shift, Invert | Color grading | Saturation as is; Hue shift is a fraction of a turn, wrapped to −180…180°; Invert on is 100% |
| Tint colour and amount | Tint | Mix is the amount |
| Pixelation | Pixelate | Cell size; 0 and 1 are off (older files store 0) |
| Blur, Motion blur and angle | Blur | Radius is 16 px per unit of blur; Motion blur is Directional along the angle unless omnidirectional |
| Outline thickness, colour, alpha | Outline | Outside, width in px |
| Glow amount, colour, intensity | Glow | Outer, 24 px radius per unit of glow |
| Drop shadow alpha, colour, distance, angle, blur | Shadow | The angle points at the light (135° casts down and right); 8 px softness per unit of blur |

Opacity keeps its existing per-object transparency. A child that uses its parent's
filters takes the parent's settings. All poses of one instance carry the same effects
with stable `sn-<type>` IDs, so they tween between poses; a pose without a filter gets
that effect at zero strength with the colour of the nearest pose that uses it, so fades
never shift colour. The user's own effects on the instance stay after the converted ones.

Camera wobble on main-timeline frames becomes one Handheld camera move per run of frames
with the same wobble (`sticknodes-wobble-N`): XY intensity moves the camera in pixels,
rotation intensity rolls it in degrees, and scale wobble (which stores no intensity of its
own) zooms by the XY intensity / 250. Speed is halved into Hz, so Stick Nodes' default of
3 sways at 1.5 Hz. Handheld's smooth noise is used instead of Wobble's sine, which falls
on its zero crossings at every frame of low-frame-rate projects and would stand still.

Conversion happens on import and marks `_styk.sticknodes.filters`. Projects imported and
saved before it existed are converted once when opened (`editor-load.mjs`); effects and
camera moves edited or removed afterwards stay as the user left them.

## Authoring Stick Nodes shapes

Imported Triangle, Trapezoid, Ellipse and Polygon parts can also be made in Build.
Choose one in a part's Shape menu. The part keeps its circle-fill primitive and
stores the same `_sticknodes` shape the importer writes, so it renders, saves and
undoes through the existing path. Choosing any other shape removes that shape again.
The Stick Nodes filled circle (legacy type 4) and the circle's outline, hollow and
half-arc options are not offered.
Imported filled circles draw as solid circles as wide as a plain circle
(length plus width); older files store no side count for them, so they are never
drawn as polygons.

| Shape | Options in the inspector | Stored as |
| --- | --- | --- |
| Triangle | Triangle tip (Centered, Left edge, Right edge), Flip | `right_triangle_direction` (-1, 0, 1), `triangle_upside_down` |
| Trapezoid | Start thickness, End thickness, Round start, Round end | `trapezoid_thickness_start/_end` with a negative `trapezoid_top_thickness_ratio`, `trapezoid_is_rounded_start/_end` |
| Ellipse | Half ellipse, Flip (half only) | `half_arc`, `triangle_upside_down` |
| Polygon | Sides, 3 to 256 | `num_polygon_vertices` |
| Round line, square line, Trapezoid | Curve (px, negative bends the other way), Circular arc | `sagitta`, `curve_circulization` |

A Triangle is as wide as the part's Width at its start and tapers to a point at its
end. A Trapezoid replaces the Width field with Start and End thickness (Stick Nodes'
explicit-width mode); editing one end of an imported trapezoid that used a ratio
converts both ends to explicit widths and keeps its other imported fields. Round
start and Round end add a round cap as wide as that end. The straight sides run
tangent to the caps, so a round end stays flush with the body at any thickness
(this also applies to imported rounded trapezoids).

A curved round or square line stores its curve in a `rounded-segment` or `segment`
shape that follows the cap style. A line with no curve and no other option has no
shape and is an ordinary line, and changing a curved line to any other shape drops
the curve. A trapezoid's Start and End thickness and its Round start and Round end
belong to the frame, as a joint's width does (StykNowdz): they change the frame on
show, or every frame chosen on the timeline when the edit applies to a range. Each
frame keeps them in the object's `_sticknodesShapes`, under the part's handle, as an
entry marked `styk_frame` that holds only those five fields
(`trapezoid_top_thickness_ratio`, both widths and both rounded ends); it draws over
the part's own trapezoid, so the curve and every other option stay the part's, and
it is ignored once the part is no longer a Trapezoid. An entry equal to the part's
own widths and ends is removed. Explicit widths tween between keys; rounded ends
change at a key. Every other setting here belongs to the figure definition and is
not animated. A shape that varies between poses in an imported project is stored per
object without that mark and replaces the definition's, so editing the definition
does not change those poses; editing its widths edits it where it is. PIV/STK export
still rejects these shapes.

The engine owns these rules. `convertSegment`, `setShapeOptions` and
`setTrapezoidRounding` are commands of `styk-edit` (`src/builder/shapes.rs`); each
change is one undo step. The drawing, filled circles and flush round ends included,
is `styk-eval`'s (`src/sticknodes.rs`). `src/sticknodes/geometry.mjs` keeps the
interface's reading of a shape: which options a part has and the values its fields
show. Sides, Curve and the trapezoid widths apply when you finish typing or let go of
a drag, as one step. The trapezoid's widths and rounded ends are a figure-range edit
(`Request::Shape` in `src/range.rs`, planned by `builder::shapes::plan_frame`), so the
chosen frames change together as one undo step. `frameShape` in
`src/sticknodes/geometry.mjs` and `sticknodes::effective` in `styk-eval` read a frame's
entry the same way.

## Integration and resource behavior

`src/import-worker.mjs` routes the four extensions into
`src/sticknodes/adapter.mjs`. It uses the existing ImportClient request protocol,
progress reporting, cancellation and acknowledged document chunks. Decoding
runs in a worker; definitions, PNG assets and clip timelines are shared. Shape
metadata contains active fields only, and per-pose overrides are sparse.

The adapter returns the existing `{kind, document, warnings, timings}` contract:
`stkz` for figure insertion, `stykmov` for movie-clip insertion, `styk` for project loading, and
`sticknodes-archive` for archive selection. Native file dialogs, drag/drop,
desktop file opening, recent files and packaged extension associations are wired.
Packaged resources already include `src/**/*`, so no new runtime dependency or
network service is required for Stick Nodes decoding.

Decoder limits include 256 MiB project input, 512 MiB expanded project payload,
20,000 assets, 100,000 frames, one million instances, five million poses and
64 million pixels per image. ZIPs have a separate 64 MiB expanded budget.
The application file-open boundary additionally limits non-native files to
128 MiB. These are rejection ceilings, not a promise that documents near the limits fit
comfortably in memory. Native editor validation imposes additional constraints.
Very large imports and native save/reopen still take time and substantial memory.
`timings.document_bytes` is a transport-size estimate, not a measured JSON size.

## Verification evidence

The initial integration regression suite passed **1,256/1,256 tests**, including
11 new integration tests. The syntax check passed for all 576 JavaScript files.

The private corpus audit converted **626/626 real files**: 547 figures, 74 movie
clips and 5 full projects. Every result passed recursive native document
validation and geometry checks for all root and direct clip keys. An independent
source-layout comparison checked **259,624 joints**, with a maximum discrepancy
of **0.006736 pixels**. This is geometry evidence, not a native pixel-perfect
render comparison or a guarantee for unseen files.

Browser checks invoked the production file-import API with real File objects,
used the actual import/export workers and native backend codec, and verified
figure edits, undo/redo, clip editing, timeline playback, ZIP entry selection,
SVG export, `.styk` save/reopen and imported clip `.stykmov` export/reopen. The full-project screenshot and clip controls
were inspected. The operating-system file picker and a freshly packaged Electron
installer were not exercised in this run; their filters and dispatch paths were
checked in code and relevant existing tests.

The largest tested project opened with **1,503 native definitions, including 116
movie clips**, and saved/reopened as a **35,166,594-byte `.styk`** with all those
definitions and clips retained. Imports measured approximately 30–48 seconds
in earlier browser runs; one run overlapped the corpus audit. The sparse metadata
optimization reduced transport from 1,176 to 701 chunks. This is a reduction in
transferred document data, not a controlled claim about overall import speed.
The final optimized run without a concurrent test suite took **39.36 seconds**
(33.83 seconds decoding and 2.32 seconds chunk transfer; 705 chunks). A 50 ms
browser timer continued throughout, with a maximum observed delay of 427 ms.
This is a single-machine responsiveness observation, not a frame-rate guarantee.

Reproducible integration checks ship in `tests/sticknodes-import.test.mjs` and
`tests/sticknodes-synthetic.json`. They cover conversion, rejection/cancellation,
transport, native normalization, clips, sprites/text, shape rendering, SVG,
topology edits and legacy backgrounds. The synthetic fixtures exercise format
branches and do not replace real-file evidence.

The best-effort extension adds tests for unfamiliar version/build headers in raw
and compressed figures, full projects and movie clips, plus unknown embedded
figure versions inside known projects. Those tests check retained provenance and
unchanged geometry for compatible bodies, and rejection of genuinely malformed
counts, references, node types, truncated data and unexplained trailing bytes.
The future-version cases are synthetic relabelings, not native future exports.
After this change, all **1,262 application tests** passed, including the 15
integration tests, and the **626-file real corpus** passed the conversion and
geometry audit again with the same maximum joint discrepancy.

Run from this application directory:

```powershell
node --test tests/sticknodes-import.test.mjs tests/movieclips.test.mjs
node --test tests/*.test.mjs
node scripts/check.mjs
```

The private corpus audit and browser harnesses remain in the separate
`sticknodes-project-lab` workspace. Original application binaries, decompiled
sources and downloaded creative assets are not shipped in this integration.
The decoder's upstream MIT notices are in
`src/sticknodes/decoder/THIRD_PARTY_NOTICES.md`.
