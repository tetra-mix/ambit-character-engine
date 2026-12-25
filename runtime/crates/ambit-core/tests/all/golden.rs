use super::scenario::trace;

/**
 * What the C++ version gave for the minute of `scenario`, before it was rewritten in Rust. Of the
 * values there is every 20th frame.
 */
/** Where the framing is among the values. C++ took the box around an accessory for it, and that is larger. */
const FRAMING: std::ops::Range<usize> = 20..22;
const GOLDEN: &str = include_str!("../golden/minute.txt");

#[test]
fn a_minute_gives_the_same_pictures_events_and_releases_as_before() {
    let got = trace(1);
    let mut frame = 0usize;
    let mut wanted = GOLDEN.lines();
    for line in got {
        frame += usize::from(line.starts_with('v'));
        if line.starts_with(['v', 'a']) && !(frame - 1).is_multiple_of(20) {
            continue;
        }
        let want = wanted.next().expect("more happens than before");
        let (kind, values) = line.split_at(1);
        let (want_kind, want_values) = want.split_at(1);
        assert_eq!(kind, want_kind, "frame {frame}: {line}\n{want}");
        if kind != "v" {
            assert_eq!(values, want_values, "frame {frame}");
            continue;
        }
        let read = |s: &str| s.split_whitespace().map(|v| v.parse::<f32>().unwrap()).collect::<Vec<_>>();
        let (a, b) = (read(values), read(want_values));
        assert_eq!(a.len(), b.len(), "frame {frame}");
        for (i, (a, b)) in a.iter().zip(&b).enumerate() {
            let less = if FRAMING.contains(&i) { 0.15 * b.max(1.0) } else { 1e-4 };
            assert!(a - b < 1e-4 && b - a < less, "frame {frame}, value {i}: {a} against {b}");
        }
    }
    assert_eq!(wanted.next(), None, "less happens than before");
}

#[test]
fn another_seed_gives_another_minute() {
    assert_ne!(trace(1), trace(2));
}
