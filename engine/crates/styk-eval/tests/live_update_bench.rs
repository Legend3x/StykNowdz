use std::time::Instant;
use styk_eval::drawlist::{encode_composed_remembering, EncodeMemory, Overrides};
use styk_eval::geometry::{build_remembering, BuildMemory};
#[test]
fn stage_speed() {
    let t = Instant::now();
    let doc = styk_eval::open(std::path::Path::new(&std::env::var("STYK_WORLD").unwrap())).unwrap();
    let p = styk_eval::prepare(doc);
    let assets = styk_eval::assets::Assets::build(&p.doc);
    println!("SPEED open {:.0} ms", t.elapsed().as_secs_f64() * 1e3);
    let (mut built, mut encoded) = (BuildMemory::default(), EncodeMemory::default());
    let overrides = Overrides::default();
    let steps: usize = std::env::var("STEPS").ok().and_then(|s| s.parse().ok()).unwrap_or(4);
    for k in 0..steps {
        let tick = 3.0 + k as f64;
        let t0 = Instant::now();
        let frame = p.evaluate(tick);
        let t1 = Instant::now();
        let scene = build_remembering(&p.doc, &frame, &mut built);
        let t2 = Instant::now();
        let list = encode_composed_remembering(&p.doc, &assets, &scene, &overrides, &[], None, &mut encoded);
        let t3 = Instant::now();
        let ms = |a: Instant, b: Instant| (b - a).as_secs_f64() * 1e3;
        let faces: Vec<usize> = scene.meshes.iter().map(|m| m.materials.len()).collect();
        println!("SPEED tick {tick}: evaluate {:.1}, build {:.1}, encode {:.1} ms; items {}, prims {}, faces {faces:?}, casting {:?}", ms(t0, t1), ms(t1, t2), ms(t2, t3), scene.items.len(), list.prims.len(), scene.meshes.iter().map(|m| m.shares.as_ref().map(|s| s.casting.len())).collect::<Vec<_>>());
    }
    let frame = p.evaluate(3.0);
    for object in frame.objects.iter().skip(1).take(2) {
        let t = Instant::now();
        for _ in 0..5 { std::hint::black_box(styk_eval::layout::posed_mesh(&p.doc, &frame, object.uid)); }
        println!("SPEED layout pose of {}: {:.1} ms", object.uid, t.elapsed().as_secs_f64() * 1e3 / 5.0);
    }
}
