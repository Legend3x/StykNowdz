//! Lightning, and what every aura shares, whatever its style (docs/engine/vfx.md, "Flame sheets" and "Around a 3D model"): its mood, how
//! it starts, where it comes from, its lightning and little flames, the colour it throws on the figure and the scene it
//! dims; and that around a 3D model it is behind the model and in front of what is behind that.

use std::sync::Arc;

use styk_eval::drawlist::{encode_with, DrawList, Overrides, Prim, F_DEPTH, F_TEXTURE, F_TINT, K_BOX, K_CAPSULE, K_COMPOSITE, K_FLAME, K_TRI};
use styk_draw::wash;
use styk_eval::eval::Prepared;
use styk_eval::vfx::generated::flame::{growth, sheet, Part, Sheet, Startup};
use styk_eval::vfx::generated::batch::row;
use styk_eval::vfx::generated::layers::{Placement, ARC};
use styk_eval::vfx::generated::stage::{Clip, Figure, Motion, Stage, HIP};
use styk_eval::vfx::generated::particle;
use styk_eval::vfx::generated::{self, Batch, Evaluate};
use styk_eval::vfx::registry::AuraStyle;

use super::generators::{batch_at, live};

const BLAZE: usize = 8;
const MAGIC: usize = 9;
const VEIL: usize = 10;

fn aura(style: usize) -> Clip {
    Clip::new(Some(1), "aura").set("style", &style.to_string())
}

fn stage(clip: Clip) -> Prepared {
    Stage::new(120.0).clip(clip).prepare()
}

/// The flame of `batch` that is `part`, with where its draw is placed.
fn flame(batch: &Batch, part: Part) -> Option<(Placement, Sheet)> {
    batch.draws.iter().find(|d| batch.spec(d).flame.is_some_and(|f| f.part == part)).and_then(|d| Some((d.placement, sheet(batch, d)?)))
}

/// How far up a flame's strokes reach, and how far to its sides.
fn reach(sheet: &Sheet) -> (f64, f64) {
    let points = || sheet.strokes.iter().flat_map(|s| [[s.line[0], s.line[1]], [s.line[2], s.line[3]]]);
    (HIP[1] - points().fold(f64::MAX, |m, p| m.min(p[1])), points().fold(0.0, |m: f64, p| m.max((p[0] - HIP[0]).abs())))
}

/// Blaze, Magic and Veil are one flame around the figure, mostly behind it, the same however the frame is reached; the
/// Veil hugs the body the others tower over.
#[test]
fn a_flame_stands_behind_the_figure_and_is_the_same_drawn_again() {
    let mut heights = Vec::new();
    for style in [BLAZE, MAGIC, VEIL] {
        let prepared = stage(aura(style));
        let batch = batch_at(&prepared, 60.0).expect("it burns");
        let (placement, sheet) = flame(&batch, Part::Main).unwrap_or_else(|| panic!("style {style} has a flame"));
        assert_eq!(placement, Placement::Behind);
        assert!(sheet.strokes.len() > 20 && sheet.opacity > 0.5);
        let (up, aside) = reach(&sheet);
        assert!(aside > 30.0 && aside < 260.0, "style {style} reaches {aside} aside");
        heights.push(up);
        let _ = batch_at(&prepared, 20.0);
        assert_eq!(flame(&batch_at(&prepared, 60.0).unwrap(), Part::Main), Some((placement, sheet)), "style {style}");
    }
    assert!(heights[0] > 200.0 && heights[1] > 200.0, "a flame towers over the head: {heights:?}");
    assert!(heights[2] > 98.0 && heights[2] < heights[0] && heights[2] < heights[1], "the veil hugs the body: {heights:?}");
}

/// A calm aura is low and a berserk one wild, for every style: a flame's height, a particle style's speed and number.
#[test]
fn every_style_shows_how_mad_the_figure_is() {
    // The most over a few drawings: a wild flame is never the same twice.
    let most = |clip: &dyn Fn() -> Clip, measure: &dyn Fn(&Batch) -> f64| (0..8).map(|k| measure(&batch_at(&stage(clip()), 60.0 + k as f64 * 3.0).unwrap())).fold(0.0, f64::max);
    for style in 0..AuraStyle::ALL.len() {
        let of = |mood: &str| {
            let clip = || aura(style).set("mood", mood);
            most(&clip, &|batch| match flame(batch, Part::Main) {
                Some((_, sheet)) => reach(&sheet).0 + reach(&sheet).1,
                None => batch.draws.iter().map(|d| (batch.spec(d).speed_max + 0.01) * (1.0 + batch.spec(d).rate) + batch.spec(d).arc_reach).sum(),
            })
        };
        let (calm, angry, berserk) = (of("0"), of("1"), of("2"));
        assert!(calm < angry && angry < berserk, "style {style}: {calm} calm, {angry} angry, {berserk} berserk");
    }
}

/// An aura that builds up starts small and ends full; one already running, or told to have no start-up, is full from its
/// first frames; and an aura made before auras had a start-up builds as it did.
#[test]
fn an_aura_starts_as_it_is_told() {
    for startup in [Startup::Rise, Startup::Burst, Startup::Sputter] {
        assert!(growth(startup, 6.0).0 * growth(startup, 6.0).1 < 0.4, "{startup:?} starts small");
        assert_eq!(growth(startup, 200.0), (1.0, 1.0), "{startup:?} ends full");
    }
    assert!(growth(Startup::Burst, 53.0).0 > 1.05, "a burst overshoots");
    for style in [BLAZE, MAGIC, VEIL] {
        let tall = |startup: &str, tick: f64| flame(&batch_at(&stage(aura(style).set("startup", startup).timed(10.0, Some(110.0))), tick).unwrap(), Part::Main).map_or(0.0, |(_, sheet)| reach(&sheet).0);
        assert!(tall("3", 20.0) < 0.8 * tall("3", 100.0), "style {style} builds: {} then {}", tall("3", 20.0), tall("3", 100.0));
        assert!(tall("1", 20.0) > 0.8 * tall("1", 100.0), "style {style} without a start-up is full at once");
    }
    // A particle style: the same particles without the setting, fewer and smaller with it.
    let at = |clip: Clip| live(&batch_at(&stage(clip.timed(10.0, Some(110.0))), 26.0).unwrap()).iter().map(|(_, _, p)| p.size).sum::<f64>();
    assert!(at(aura(0).set("startup", "2")) < 0.6 * at(aura(0)));
    assert!(batch_at(&stage(aura(0).timed(10.0, Some(110.0))), 26.0).unwrap().specs.iter().all(|s| s.growth.is_none()));
}

/// Lightning, little flames, the sky and a dimmed scene are settings of every style, and off unless asked for.
#[test]
fn every_style_has_the_same_settings() {
    for style in 0..AuraStyle::ALL.len() {
        let batch = |sets: &[(&str, &str)]| batch_at(&stage(sets.iter().fold(aura(style), |clip, (name, value)| clip.set(name, value))), 60.0).unwrap();
        let bolts = |b: &Batch| b.draws.iter().filter(|d| b.spec(d).shape == ARC).count();
        let (plain, sparks) = (batch(&[]), batch(&[("electricity", "1")]));
        assert_eq!(bolts(&sparks), bolts(&plain) + 2, "style {style}: bolts behind and in front");
        // On a hand too, where there is no outline to strike from.
        let hand = |tick: f64| batch_at(&stage(aura(style).set("electricity", "1").on_node(Some(8))), tick).unwrap();
        assert!((0..6).any(|k| { let b = hand(40.0 + 3.0 * k as f64); b.draws.iter().any(|d| b.spec(d).shape == ARC && !particle::arcs(&b, d).is_empty()) }), "style {style}: lightning on a hand");
        let minis = |b: &Batch| [Part::MiniBehind, Part::MiniFront].iter().filter(|p| flame(b, **p).is_some()).count();
        assert_eq!((minis(&plain), minis(&batch(&[("mini", "1")]))), (0, 2), "style {style}: little flames");
        assert!(plain.tints.is_empty() && flame(&plain, Part::Dark).is_none());
        let lit = batch(&[("tint", "0.5"), ("darken", "0.4")]);
        assert_eq!(lit.tints.len(), 1, "style {style}: its colour on the figure");
        assert!((lit.tints[0].amount - 0.5).abs() < 0.05 && lit.tints[0].uid == 1);
        let (placement, dark) = flame(&lit, Part::Dark).unwrap_or_else(|| panic!("style {style} dims the scene"));
        assert!(placement == Placement::Behind && (dark.opacity - 0.4).abs() < 0.05);
        let tops = |b: &Batch| match flame(b, Part::Main) {
            Some((_, sheet)) => reach(&sheet).0,
            None => live(b).iter().map(|(_, _, p)| HIP[1] - p.y).fold(0.0, f64::max),
        };
        // Lightning strikes about the body, whatever the sky; ice and light sink or hang.
        if ![1, 4].contains(&style) {
            let (own, sky) = (tops(&plain), tops(&batch(&[("sky", "1")])));
            assert!(sky > HIP[1] && sky > 1.5 * own, "style {style} reaches {sky} with the sky on, {own} without");
        }
    }
}

/// An aura on a hand burns at the hand, smaller than one on the body, whatever its style.
#[test]
fn an_aura_can_come_from_one_part() {
    for style in 0..AuraStyle::ALL.len() {
        let hand = styk_eval::vfx::generated::stage::joint(HIP, &styk_eval::vfx::generated::stage::pose(HIP, 0.0, 0.0).1, 8);
        let batch = batch_at(&stage(aura(style).on_node(Some(8))), 60.0).unwrap();
        for (_, _, p) in live(&batch) {
            assert!((p.x - hand[0]).abs() < 130.0, "style {style}: a particle at {} beside a hand at {}", p.x, hand[0]);
        }
        if let Some((_, sheet)) = flame(&batch, Part::Main) {
            let (middle, count) = sheet.strokes.iter().fold((0.0, 0.0), |(sum, n), s| (sum + s.line[0], n + 1.0));
            assert!((middle / count - hand[0]).abs() < 25.0, "style {style}: its flame stands over the hand");
            assert!(sheet.unit < 0.5 * flame(&batch_at(&stage(aura(style)), 60.0).unwrap(), Part::Main).unwrap().1.unit);
        }
    }
}

/// The flame lies along the way the figure came: running to the right, its tip trails to the left of its foot.
#[test]
fn a_flame_follows_the_figures_path() {
    let tip = |motion: Motion| {
        let mut stage = Stage::new(60.0).clip(aura(BLAZE).set("startup", "1"));
        stage.figures = vec![Figure { uid: 1, hip: HIP, motion }];
        let prepared = stage.prepare();
        let batch = batch_at(&prepared, 40.0).unwrap();
        let now = batch.draws[0].point[0];
        let sheet = flame(&batch, Part::Main).unwrap().1;
        let top = sheet.strokes.iter().filter(|s| s.height[1] > 0.8 * sheet.height).map(|s| s.line[2] - now).collect::<Vec<_>>();
        top.iter().sum::<f64>() / top.len() as f64
    };
    assert!(tip(Motion::Still).abs() < 15.0, "straight up over a figure that stands still: {}", tip(Motion::Still));
    assert!(tip(Motion::Run) < -40.0, "behind one that runs to the right: {}", tip(Motion::Run));
}

/// The three lightnings: a blow bursts from its point at once and is over, black bolts in the light of their colour; dread
/// reaches far past the figure and lasts; volt stays by the body.
#[test]
fn lightning_strikes_as_its_style_does() {
    let strike = |style: &str, sets: &[(&str, &str)], tick: f64| {
        let clip = sets.iter().fold(Clip::new(Some(1), "lightning").set("style", style).timed(10.0, Some(60.0)), |clip, (name, value)| clip.set(name, value));
        batch_at(&stage(clip), tick)
    };
    let bolts = |batch: &Batch| batch.draws.iter().filter(|d| batch.spec(d).shape == ARC).flat_map(|d| particle::arcs(batch, d)).collect::<Vec<_>>();
    // How far its bolts end from the middle of the figure, on average, over a few strikes.
    let far = |style: &str| {
        let ends: Vec<f64> = (0..8).flat_map(|k| bolts(&strike(style, &[], 20.0 + 5.0 * k as f64).unwrap())).filter(|p| p.end).map(|p| (p.p1[0] - HIP[0]).hypot(p.p1[1] - HIP[1])).collect();
        ends.iter().sum::<f64>() / ends.len() as f64
    };
    assert!(far("1") > 1.6 * far("2"), "dread reaches {} out, volt {}", far("1"), far("2"));
    let blow = strike("0", &[("darken", "0.8"), ("tint", "0.5"), ("impact", "0")], 11.0).unwrap();
    assert!(bolts(&blow).len() > 60, "it bursts at once");
    assert!(flame(&blow, Part::Flash).is_some_and(|(_, dark)| (dark.opacity - 0.8).abs() < 0.01), "everything goes dark on its first frame");
    assert!(blow.tints[0].amount > 0.45);
    for d in blow.draws.iter().filter(|d| blow.spec(d).shape == ARC) {
        let spec = blow.spec(d);
        assert!(spec.arc_light.is_some() && spec.arc_rough == 1.0, "dark bolts in a light of their own, uneven along them");
    }
    let after = strike("0", &[("darken", "0.8"), ("tint", "0.5")], 58.0);
    assert!(after.is_none_or(|b| bolts(&b).is_empty() && b.tints.is_empty()), "over long before its clip is");
    for style in ["1", "2"] {
        assert!((0..4).any(|k| !bolts(&strike(style, &[], 60.0 + k as f64 * 3.0).unwrap()).is_empty()), "style {style} lasts");
    }
    // On a hand, and on the scene, it strikes from there.
    let hand = stage(Clip::new(Some(1), "lightning").set("style", "2").on_node(Some(8)));
    assert!((0..6).any(|k| !bolts(&batch_at(&hand, 30.0 + 3.0 * k as f64).unwrap()).is_empty()));
    let scene = stage(Clip::new(None, "lightning").set("style", "0").set("x", "0.25").set("y", "0.5").timed(10.0, Some(24.0)));
    let batch = batch_at(&scene, 11.0).unwrap();
    let from = 0.25 * f64::from(scene.doc.canvas[0]);
    assert!(bolts(&batch).iter().filter(|p| p.start).any(|p| (p.p0[0] - from).abs() < 1.0), "from its place on the stage, {from}: {:?}", bolts(&batch).first());
}

/// Volt lights its figure nearly white in any colour, by the same amount; Pale tint gives the other lightnings the same.
#[test]
fn a_pale_tint_is_volts_in_every_colour() {
    let tint = |style: &str, color: u32, pale: &str| batch_at(&stage(Clip::new(Some(1), "lightning").set("style", style).set("color", &color.to_string()).set("tint", "0.75").set("pale", pale).set("impact", "0").timed(10.0, Some(60.0))), 13.0).unwrap().tints[0].color;
    for color in [0x5a7cff, 0xff2020, 0x20e050, 0xffffff] {
        let own = [16, 8, 0].map(|shift| f64::from(color >> shift & 255) / 255.0);
        let volt = tint("2", color, "0");
        assert!(volt.iter().zip(own).all(|(v, c)| (v - (c + (1.0 - c) * 0.55)).abs() < 1e-9), "{color:x}: {volt:?}");
        for style in ["0", "1"] {
            assert_eq!(tint(style, color, "1"), volt, "style {style}, pale");
            assert!(tint(style, color, "0").iter().zip(own).all(|(t, c)| (t - c).abs() < 1e-9), "style {style}, in its own colour");
        }
    }
}

/// A great bolt swells at some corners and runs thin between them, comes to a point at both ends, and strikes only now and
/// then: some moments have several times as much of it as others.
#[test]
fn a_great_bolt_is_uneven_and_comes_and_goes() {
    let prepared = stage(Clip::new(Some(1), "lightning").set("style", "2").timed(0.0, Some(120.0)));
    let (mut widest, mut thinnest, mut least, mut most) = (0.0f64, f64::MAX, usize::MAX, 0);
    for tick in (20..110).step_by(3) {
        let batch = batch_at(&prepared, f64::from(tick)).unwrap();
        let great = batch.draws.iter().filter(|d| batch.spec(d).shape == ARC).max_by(|a, b| batch.spec(a).size0.total_cmp(&batch.spec(b).size0)).unwrap();
        let pieces = particle::arcs(&batch, great);
        let full = batch.spec(great).size0 * f64::from(batch.row(great, 0)[row::SCALE]);
        (least, most) = (least.min(pieces.len()), most.max(pieces.len()));
        // The first eight pieces are the first bolt; its forks and the other bolts follow.
        if let Some(main) = pieces.get(..8) {
            let middle = &main[3..5];
            assert!(main[0].r0 < 0.5 * full && main[7].r1 < 0.5 * full, "{} and {} at its ends, {full} across", main[0].r0, main[7].r1);
            widest = middle.iter().map(|p| p.r0).fold(widest, f64::max);
            thinnest = middle.iter().map(|p| p.r0).fold(thinnest, f64::min);
        }
    }
    assert!(widest > 2.5 * thinnest, "from {thinnest} to {widest} across");
    assert!(most > 3 * least, "from {least} to {most} pieces at once");
}

/// The first four frames of a blow are ink: black and white alone, then the negative, over the figure and what is behind it,
/// the blow's colour only along the edges; after them the scene has its colours back. Off, or in a lightning without them,
/// the scene is never in ink.
#[test]
fn a_blow_begins_with_impact_frames() {
    let blow = |impact: &str| stage(Clip::new(Some(1), "lightning").set("style", "0").set("impact", impact).timed(10.0, Some(30.0)));
    let (on, off) = (blow("1"), blow("0"));
    let ink = |tick: f64| batch_at(&on, tick).and_then(|b| b.ink).map(|i| i.negative);
    assert_eq!([10.0, 11.0, 12.0, 13.0, 14.0, 20.0].map(ink), [Some(false), Some(false), Some(true), Some(true), None, None]);
    assert!([10.0, 12.0].iter().all(|&t| batch_at(&off, t).unwrap().ink.is_none()));
    let paper = |list: &DrawList| list.prims.iter().find(|p| p.kind & 255 == styk_draw::K_FILL_VIEW).map(|p| p.color & 0xff).unwrap();
    assert_eq!([10.0, 12.0, 20.0].map(|t| paper(&list(&on, t))), [255, 4, 255], "the white stage is paper, then its negative");
    let limbs = |tick: f64| list(&on, tick).prims.iter().filter(|p| p.kind & 255 == styk_draw::K_CAPSULE).map(|p| p.color & 0xff_ffff).collect::<Vec<_>>();
    assert!(!limbs(10.0).is_empty() && limbs(10.0).iter().all(|&c| c == 0x040404), "the dark figure is ink: {:x?}", limbs(10.0));
    assert!(limbs(12.0).iter().all(|&c| c == 0xff_ffff), "and white in the negative: {:x?}", limbs(12.0));
}

fn list(prepared: &Prepared, tick: f64) -> DrawList {
    let frame = prepared.evaluate(tick);
    let scene = styk_eval::geometry::build(&prepared.doc, &frame);
    let assets = styk_eval::assets::Assets::build(&prepared.doc);
    let batch = generated::build(prepared, &frame, &scene, Some(tick), Some(&Evaluate), 1.0);
    encode_with(&prepared.doc, &assets, &scene, &Overrides { generators: batch.as_ref(), ..Default::default() })
}

/// The colour an aura throws on a figure keeps the figure's light and dark; the scene behind the figure is dimmed, the
/// figure is not.
#[test]
fn the_aura_colours_the_figure_and_dims_what_is_behind_it() {
    let red = [1.0, 0.1, 0.1, 1.0];
    let (black, white) = (wash([0.0; 3], red), wash([1.0; 3], red));
    assert!(black[0] < 0.2 && white[1] > 0.6 && white[0] >= white[1], "dark stays dark and light light: {black:?} {white:?}");
    assert_eq!(wash([0.2, 0.4, 0.6], [1.0, 0.0, 0.0, 0.0]), [0.2, 0.4, 0.6]);
    let limbs = |l: &DrawList| l.prims.iter().filter(|p| p.kind & 255 == K_CAPSULE).map(|p| p.color).collect::<Vec<_>>();
    let clip = || aura(BLAZE).set("color", "0xff2020").set("startup", "1").set("electricity", "0").set("dust", "0");
    let (plain, lit) = (list(&stage(clip()), 60.0), list(&stage(clip().set("tint", "1").set("darken", "0.5")), 60.0));
    let (plain_limbs, lit_limbs) = (limbs(&plain), limbs(&lit));
    assert_eq!(plain_limbs.len(), lit_limbs.len());
    assert!(plain_limbs.iter().zip(&lit_limbs).all(|(a, b)| a != b && (b & 255) >= (b >> 8 & 255) && a >> 24 == b >> 24), "every limb turns to the aura's red");
    let dark = lit.prims.iter().position(|p| p.kind & 255 == K_BOX).expect("the scene is dimmed");
    let limb = lit.prims.iter().position(|p| p.kind & 255 == K_CAPSULE).unwrap();
    assert!(dark < limb && lit.prims[dark].a[0] < -5000.0 && lit.prims[dark].a[2] > 5000.0, "over all of the view, behind the figure");
}

/// Two 3D Nowdz models on one layer share one depth. An aura around the nearer is drawn after the farther and before the
/// nearer; around the farther, what of the nearer model covers it is drawn over the aura again. Every model keeps its depth.
#[test]
fn an_aura_burns_between_the_3d_models_of_a_layer() {
    use styk_eval::spatial::MeshPlan;
    let face = |p: &Prim| p.kind & 255 == K_TRI && p.kind & F_DEPTH != 0;
    let mut doc = super::spatial::open("mesh-instances");
    doc = super::spatial::with_figures(doc, &|figure| {
        if let Some(mesh) = figure.mesh.as_mut() {
            let mesh: &mut MeshPlan = Arc::make_mut(mesh);
            mesh.scene = true;
        }
    });
    let prepared = styk_eval::prepare(doc);
    let mut frame = prepared.evaluate(0.0);
    let root = frame.objects[0].root;
    {
        let second = Arc::make_mut(&mut frame.objects[1]);
        (second.root, second.depth, second.scale) = (root, 2.0, 1.0);
    }
    let scene = styk_eval::geometry::build(&prepared.doc, &frame);
    let assets = styk_eval::assets::Assets::build(&prepared.doc);
    let uids = [frame.objects[0].uid, frame.objects[1].uid];
    let whole = encode_with(&prepared.doc, &assets, &scene, &Overrides::default());
    let total = whole.prims.iter().filter(|p| face(p)).count();
    // What the frame draws in its order: the faces of each model's own raster (their number), and 0 for the flames.
    let order = |list: &DrawList| -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        for p in list.prims.iter().filter(|p| p.group == 0) {
            if p.kind & 255 == K_COMPOSITE {
                out.push(list.prims.iter().filter(|q| q.group == p.b[0].to_bits() && face(q)).count());
            } else if p.kind & 255 == K_FLAME && out.last() != Some(&0) {
                out.push(0);
            }
        }
        out
    };
    for (around, uid) in uids.into_iter().enumerate() {
        // The same aura, put around either model: a stick figure's, its draws moved to the model.
        let burning = stage(aura(BLAZE).set("layer", "1").set("tint", "0.6"));
        let mut batch = batch_at(&burning, 60.0).unwrap();
        for draw in &mut batch.draws {
            draw.uid = Some(uid);
        }
        batch.tints[0].uid = uid;
        let list = encode_with(&prepared.doc, &assets, &scene, &Overrides { generators: Some(&batch), ..Default::default() });
        let drawn = order(&list);
        assert!(drawn.len() == 3 && drawn[1] == 0 && drawn[0] > 0 && drawn[2] > 0, "the other model, the flame, then the model it is around ({around}): {drawn:?}");
        if around == 0 {
            assert_eq!(drawn[0] + drawn[2], total, "around the nearer: the farther behind the flame, the nearer over it");
        } else {
            assert!(drawn[0] + drawn[2] > total, "around the farther: the nearer is drawn over the flame again");
        }
        // Depths in the one measure, so what is drawn over the flame hides what it hid.
        assert!(list.prims.iter().filter(|p| face(p)).all(|p| [p.b[2], p.b[3], p.c[0]].iter().all(|d| (-1e-6..=1.000001).contains(d))));
        let coloured = list.prims.iter().filter(|p| face(p)).filter(|p| if p.kind & F_TEXTURE != 0 { p.kind & F_TINT != 0 } else { !whole.prims.iter().any(|w| face(w) && w.color == p.color) }).count();
        assert!(coloured > 0 && coloured < drawn[0] + drawn[2], "its colour is on its own model alone");
    }
}
