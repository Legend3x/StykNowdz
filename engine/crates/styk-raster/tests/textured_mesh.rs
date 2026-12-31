//! A 3D Nowdz model's textures on the stage (StykNowdz): a textured mesh's faces show their picture, a texel under half
//! opacity is cut out, and a picture the frame does not hold shows the faces' own colours.

use std::path::Path;

use styk_eval::assets::{self, Assets, Picture};
use styk_eval::{drawlist, geometry};
use styk_raster::{Edges, Images, ViewParams};

const SIZE: [u32; 2] = [240, 135];

/// A 2×2 picture of one colour, as a PNG data URL.
fn picture(rgba: [u8; 4]) -> String {
    let mut png = Vec::new();
    let image = image::RgbaImage::from_pixel(2, 2, image::Rgba(rgba));
    image.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
    format!("data:image/png;base64,{}", base64(&png))
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            out.push(if k <= chunk.len() { ABC[(n >> (18 - 6 * k) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

/// The weighted mesh fixture (12 vertices, 20 triangles), with every triangle showing `texture` when one is given.
fn frame(texture: Option<[u8; 4]>, hold_pictures: bool) -> (Vec<u8>, styk_draw::DrawList) {
    frame_with_face(texture, None, hold_pictures)
}

/// [`frame`], the mesh also carrying a 2D face (`spatialMesh.face` JSON, on texture slot 0).
fn frame_with_face(texture: Option<[u8; 4]>, face: Option<&str>, hold_pictures: bool) -> (Vec<u8>, styk_draw::DrawList) {
    frame_of(texture, face, false, hold_pictures, None)
}

/// [`frame`] with an overlay texture (StykNowdz `overlay: true`): the picture over the faces' colours.
fn frame_overlay(texture: [u8; 4]) -> (Vec<u8>, styk_draw::DrawList) {
    frame_of(Some(texture), None, true, true, None)
}

fn frame_of(texture: Option<[u8; 4]>, face: Option<&str>, overlay: bool, hold_pictures: bool, light: Option<[f32; 4]>) -> (Vec<u8>, styk_draw::DrawList) {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures/picking-construction/spatial-weighted.json");
    let mut text = std::fs::read_to_string(file).unwrap();
    if let Some(rgba) = texture {
        let uvs = vec!["0.25"; 20 * 6].join(",");
        let index = vec!["0"; 20].join(",");
        let face = face.map_or(String::new(), |face| format!("\"face\":{face},"));
        let overlay = if overlay { ",\"overlay\":true" } else { "" };
        let fields = format!("\"spatialMesh\":{{\"textures\":[{{\"src\":\"{}\",\"width\":2,\"height\":2{overlay}}}],\"uvs\":[{uvs}],\"textureIndex\":[{index}],{face}", picture(rgba));
        assert_eq!(text.matches("\"spatialMesh\":{").count(), 1);
        text = text.replace("\"spatialMesh\":{", &fields);
    }
    let prepared = styk_eval::prepare(styk_eval::open_bytes(text.as_bytes(), "json", "textured").unwrap());
    let assets = Assets::build(&prepared.doc);
    let evaluated = prepared.evaluate(0.0);
    let scene = geometry::build(&prepared.doc, &evaluated);
    let mut list = drawlist::encode(&prepared.doc, &assets, &scene);
    // The light of an aura on every textured face (styk-draw `wash`), as its effect puts it there.
    if let Some(light) = light {
        let row = list.paints.len() as u32;
        list.paints.push(light);
        for p in list.prims.iter_mut().filter(|p| styk_draw::texture_row(p).is_some()) {
            p.kind |= styk_draw::F_TINT;
            p.paint = row;
        }
    }
    let mut images = Images::default();
    if hold_pictures {
        for index in 0..prepared.doc.images.len() {
            for image in assets::decode_picture(&prepared.doc, &assets, Picture::Image(index)).unwrap() {
                images.add(&assets, &image);
            }
        }
    }
    let zoom = SIZE[1] as f64 / prepared.doc.canvas[1] as f64;
    let view = ViewParams {
        matrix: [zoom, 0.0, 0.0, zoom, 0.0, 0.0],
        artboard: [0.0, 0.0, SIZE[0] as f64, SIZE[1] as f64],
        clip_to_artboard: false,
        clear: [0.0; 4],
        zoom,
        pan: [0.0; 2],
        stretch: 1.0,
        camera_view: false,
        camera_limit: 2048.0,
    };
    (styk_raster::render(&list, &images, &view, SIZE, Edges::Crisp).straight(), list)
}

fn pixels(frame: &[u8]) -> impl Iterator<Item = [u8; 4]> + '_ {
    frame.chunks(4).map(|p| [p[0], p[1], p[2], p[3]])
}

/// The fixture's face colours (its `spatialMesh.colors`), opaque.
const FACE_COLOURS: [[u8; 3]; 5] = [[214, 92, 64], [64, 132, 214], [92, 184, 108], [226, 188, 72], [140, 104, 196]];

fn is_face(p: [u8; 4]) -> bool {
    p[3] == 255 && FACE_COLOURS.contains(&[p[0], p[1], p[2]])
}

const MAGENTA: [u8; 4] = [255, 0, 255, 255];

#[test]
fn a_textured_mesh_shows_its_picture_where_it_showed_its_colours() {
    let (plain, plain_list) = frame(None, true);
    assert!(plain_list.prims.iter().all(|p| p.kind & styk_draw::F_TEXTURE == 0), "no texture, no textured faces");
    let faces = pixels(&plain).filter(|&p| is_face(p)).count();
    assert!(faces > 100, "the mesh is on the stage ({faces} pixels in its colours)");
    assert_eq!(pixels(&plain).filter(|&p| p == MAGENTA).count(), 0);

    let (textured, list) = frame(Some(MAGENTA), true);
    assert!(list.prims.iter().any(|p| p.kind & styk_draw::F_TEXTURE != 0), "the visible faces are textured");
    assert_eq!(Images::places(&list).len(), 1, "the frame samples the texture's picture");
    // Each pixel in a face's colour now shows the picture; the rest of the stage is as it was.
    for (i, (before, after)) in pixels(&plain).zip(pixels(&textured)).enumerate() {
        if is_face(before) {
            assert_eq!(after, MAGENTA, "pixel {i}");
        }
    }
    assert!(pixels(&textured).all(|p| !is_face(p)), "no face keeps its colour");
}

#[test]
fn a_texel_under_half_opacity_is_cut_out() {
    let (plain, _) = frame(None, true);
    let (cut, _) = frame(Some([255, 0, 255, 100]), true);
    assert!(pixels(&cut).all(|p| !is_face(p) && p != MAGENTA), "the faces are cut out");
    // Where the faces were, the stage behind shows: mostly the project's background, as in the frame's corner.
    let background = pixels(&plain).next().unwrap();
    let (was_face, shows_background) = pixels(&plain).zip(pixels(&cut)).filter(|&(before, _)| is_face(before)).fold((0, 0), |(n, b), (_, after)| (n + 1, b + usize::from(after == background)));
    assert!(was_face > 100 && shows_background * 2 > was_face, "the stage shows through ({shows_background} of {was_face})");
    let (kept, _) = frame(Some([255, 0, 255, 200]), true);
    assert!(pixels(&kept).filter(|&p| p == MAGENTA).count() > 100, "a texel at least half opaque draws, and opaque");
}

/// In the light of an aura a textured face shows its picture's own light and dark in the aura's colour.
#[test]
fn an_aura_washes_the_picture_of_a_textured_face() {
    let (green, blue) = ([40, 200, 80, 255], [0.2, 0.4, 1.0, 0.75]);
    let (before, _) = frame_of(Some(green), None, false, true, None);
    let (after, _) = frame_of(Some(green), None, false, true, Some(blue));
    let washed = styk_draw::wash([40.0 / 255.0, 200.0 / 255.0, 80.0 / 255.0], blue).map(|v| (v * 255.0).round() as i32);
    let mut faces = 0;
    for (b, a) in pixels(&before).zip(pixels(&after)) {
        if b == green {
            faces += 1;
            assert!((0..3).all(|k| (i32::from(a[k]) - washed[k]).abs() <= 1), "{a:?} for {washed:?}");
        }
    }
    assert!(faces > 100, "the mesh is on the stage");
}

#[test]
fn a_picture_the_frame_does_not_hold_shows_the_faces_colours() {
    let (plain, _) = frame(None, true);
    let (waiting, _) = frame(Some(MAGENTA), false);
    assert_eq!(plain, waiting);
}

#[test]
fn a_2d_face_draws_its_drawings_over_the_head_and_hides_an_extra_at_rest() {
    // One feature over the whole texture: a mouth always shows its state's drawing; an extra is hidden until it fades in.
    let green = [0, 200, 0, 255];
    let feature = |kind: &str| format!("{{\"texture\":0,\"features\":[{{\"id\":\"f\",\"kind\":\"{kind}\",\"x\":0.5,\"y\":0.5,\"w\":1,\"h\":1,\"angle\":0,\"states\":[{{\"name\":\"A\",\"over\":\"{}\"}}]}}]}}", picture(green));
    let (plain, _) = frame(Some(MAGENTA), true);
    let painted = pixels(&plain).filter(|&p| p == MAGENTA).count();
    let (mouth, list) = frame_with_face(Some(MAGENTA), Some(&feature("mouth")), true);
    let decals = list.prims.iter().filter(|p| styk_draw::texture_row(p).is_some_and(|row| list.paints[row + 2][3] == 1.0)).count();
    assert!(decals > 0, "the head's faces carry the drawing as decals");
    assert_eq!(Images::places(&list).len(), 2, "the texture and the drawing");
    assert_eq!(pixels(&mouth).filter(|&p| p == green).count(), painted, "the drawing covers every pixel the texture did");
    let (extra, _) = frame_with_face(Some(MAGENTA), Some(&feature("extra")), true);
    assert_eq!(extra, plain, "an extra at rest is hidden");
    // While the drawing is not in, the head shows its texture.
    let (waiting, _) = frame_with_face(Some(MAGENTA), Some(&feature("mouth")), false);
    let (waiting_plain, _) = frame(Some(MAGENTA), false);
    assert_eq!(waiting, waiting_plain);
}

/// A 2×2 picture whose left column is `left` and right column `right`, as a PNG data URL.
fn picture_columns(left: [u8; 4], right: [u8; 4]) -> String {
    let mut png = Vec::new();
    let image = image::RgbaImage::from_fn(2, 2, |x, _| image::Rgba(if x == 0 { left } else { right }));
    image.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
    format!("data:image/png;base64,{}", base64(&png))
}

#[test]
fn a_layer_eye_shows_its_iris_cut_to_the_whites_where_the_texture_is() {
    // StykNowdz face from layers: pictures the texture's size. Every face of the fixture shows texture point (0.25,
    // 0.25), so the whole head shows one point of each layer: the left column of a two-column picture.
    let (white, blue, clear) = ([255, 255, 255, 255], [0, 0, 255, 255], [0, 0, 0, 0]);
    let eye = |x: f64, w: f64, whites: &str, iris: &str| format!(
        "{{\"texture\":0,\"features\":[{{\"id\":\"eyeL\",\"kind\":\"eye\",\"layer\":true,\"x\":{x},\"y\":0.5,\"w\":{w},\"h\":1,\"angle\":0,\"states\":[{{\"name\":\"Open\",\"under\":\"{whites}\"}}],\"pupil\":{{\"src\":\"{iris}\",\"size\":1,\"range\":[0.3,0.3]}}}}]}}");
    let (plain, _) = frame(Some(MAGENTA), true);
    let painted = pixels(&plain).filter(|&p| p == MAGENTA).count();
    let shown = |face: &str, colour: [u8; 4]| pixels(&frame_with_face(Some(MAGENTA), Some(face), true).0).filter(|&p| p == colour).count();
    // The whole texture: the iris over the whites.
    assert_eq!(shown(&eye(0.5, 1.0, &picture(white), &picture(blue)), blue), painted, "the iris shows over the whites");
    // Clear whites: the iris is cut away, and the texture shows.
    assert_eq!(shown(&eye(0.5, 1.0, &picture(clear), &picture(blue)), MAGENTA), painted, "no whites, no iris");
    // A box over u 0..1/3: the point is at three quarters of the box, but still the left column of every layer. The
    // whites there are opaque (their right column is clear), so the iris shows: the whites are read where the texture is.
    let whites = picture_columns(white, clear);
    assert_eq!(shown(&eye(1.0 / 6.0, 1.0 / 3.0, &whites, &picture(blue)), blue), painted, "the whites are read where the texture is");
    // A box over u 0.5..1 leaves the point out: the texture shows.
    assert_eq!(shown(&eye(0.75, 0.5, &picture(white), &picture(blue)), MAGENTA), painted, "outside its box an eye shows nothing");
}

#[test]
fn an_overlay_texture_shows_over_the_faces_colours_by_its_opacity() {
    let (plain, _) = frame(None, true);
    // Clear: the faces show their own colours, exactly as without a texture (nothing is cut out).
    let (clear, list) = frame_overlay([0, 0, 0, 0]);
    assert!(list.prims.iter().any(|p| styk_draw::texture_row(p).is_some_and(|row| list.paints[row + 2][3] == 2.0)), "the faces are overlay-textured (mode 2)");
    assert_eq!(clear, plain, "a clear overlay leaves the model as it was");
    // Opaque: the picture covers the faces, as an ordinary texture does.
    let (opaque, _) = frame_overlay(MAGENTA);
    let (textured, _) = frame(Some(MAGENTA), true);
    assert_eq!(opaque, textured);
    // Faint (under half opacity, which an ordinary texture cuts out): a mix of the face's colour and the picture.
    let (faint, _) = frame_overlay([255, 0, 255, 100]);
    let mixed = pixels(&plain).zip(pixels(&faint)).filter(|&(before, _)| is_face(before)).filter(|&(before, after)| {
        let expect = |c: usize, ink: f32| (before[c] as f32 * (1.0 - 100.0 / 255.0) + ink * 100.0 / 255.0).round();
        after[3] == 255 && [0, 1, 2].iter().all(|&c| (after[c] as f32 - expect(c, [255.0, 0.0, 255.0][c])).abs() <= 2.0)
    });
    let faces = pixels(&plain).filter(|&p| is_face(p)).count();
    assert!(mixed.count() * 10 >= faces * 9, "nearly every face pixel is the colour with the picture over it");
}
