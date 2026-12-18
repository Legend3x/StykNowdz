//! Billowing surfaces (StykNowdz, docs/BLENDER-LITE.md "Billow"): parts of a 3D Nowdz model marked to billow, such as
//! hair made of clouds, churn slowly on the stage, as if they were soft and alive. Each vertex is moved before skinning
//! by a smooth field of waves that drifts with time, so the surface bulges and rolls in lumps while it follows its bones;
//! nothing of it is stored, and a frame is the same however it is reached (it depends only on its time).
use styk_math::sin;

/// How far a vertex at bind-space `point` moves at `time` (seconds), for its `[amount, lump, speed]`: at most `amount`
/// along each axis (figure units), in lumps about `lump` across, churning at `speed` (radians a second).
pub fn offset([amount, lump, speed]: [f64; 3], point: [f64; 3], time: f64) -> [f64; 3] {
    if !(amount > 0.0) || !(lump > 0.0) || !time.is_finite() {
        return [0.0; 3];
    }
    let k = std::f64::consts::TAU / lump;
    let (x, y, z, t) = (point[0] * k, point[1] * k, point[2] * k, time * speed);
    // Two waves an axis, each across the other two axes, out of step with each other: no axis or direction repeats.
    let wave = |a: f64, b: f64, c: f64, phase: f64, faster: f64| 0.6 * sin(a + 0.7 * b + t + phase) + 0.4 * sin(1.7 * b - 0.9 * c + faster * t + phase * 1.9);
    [amount * wave(y, z, x, 0.0, 1.3), amount * wave(z, x, y, 2.1, 1.4), amount * wave(x, y, z, 4.2, 1.2)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_surface_churns_by_at_most_its_amount_and_smoothly() {
        let billow = [4.0, 50.0, 2.0];
        let mut moved = false;
        for step in 0..200 {
            let time = step as f64 / 24.0;
            let here = offset(billow, [10.0, 20.0, 5.0], time);
            assert!(here.iter().all(|v| v.abs() <= 4.0 + 1e-12), "{here:?}");
            let next = offset(billow, [10.0, 20.0, 5.0], time + 1.0 / 24.0);
            assert!(here.iter().zip(next).all(|(a, b)| (a - b).abs() < 4.0 * 0.6), "a frame later it has moved only a little");
            moved |= here != offset(billow, [10.0, 20.0, 5.0], 0.0);
            // Nearby points move nearly together: lumps, not noise.
            let near = offset(billow, [11.0, 20.0, 5.0], time);
            assert!(here.iter().zip(near).all(|(a, b)| (a - b).abs() < 1.0));
        }
        assert!(moved, "it moves with time");
    }

    #[test]
    fn nothing_billows_without_an_amount_and_the_same_time_gives_the_same_shape() {
        assert_eq!(offset([0.0, 50.0, 2.0], [1.0, 2.0, 3.0], 3.0), [0.0; 3]);
        assert_eq!(offset([4.0, 0.0, 2.0], [1.0, 2.0, 3.0], 3.0), [0.0; 3]);
        assert_eq!(offset([4.0, 50.0, 2.0], [1.0, 2.0, 3.0], f64::NAN), [0.0; 3]);
        assert_eq!(offset([4.0, 50.0, 2.0], [1.0, 2.0, 3.0], 3.0), offset([4.0, 50.0, 2.0], [1.0, 2.0, 3.0], 3.0));
    }
}
