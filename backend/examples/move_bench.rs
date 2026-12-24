//! Simulasi bot gerak untuk mengukur jalur panas Hub (tanpa socket/media).
//! Jalankan: cargo run --release --example move_bench --manifest-path backend/Cargo.toml
use gather_rust::{
    avatar::Avatar,
    db::Db,
    hub::{Hub, JoinInfo},
    protocol::{ClientMsg, ServerMsg},
    world::WorldDef,
};
use std::{
    hint::black_box,
    time::{Duration, Instant},
};
fn main() {
    let n: i64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(100);
    let rounds: u32 = std::env::args()
        .nth(2)
        .and_then(|s| s.parse().ok())
        .unwrap_or(120);
    let dir = std::env::temp_dir().join(format!("huddlespace-move-bench-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db = Db::open(&dir).unwrap();
    for i in 1..=n {
        db.create_user(&format!("bot{i}"), &format!("Bot {i}"), "h", "{}")
            .unwrap();
    }
    let mut hub = Hub::new(WorldDef::embedded(), db).unwrap();
    let mut now = Instant::now();
    for i in 1..=n {
        hub.join(
            JoinInfo {
                id: i,
                name: format!("Bot {i}"),
                avatar: Avatar::default(),
                is_admin: i == 1,
                photo: None,
                body_avatar: None,
                model_avatar: None,
            },
            now,
        );
    }
    let start: Vec<(f64, f64)> = (1..=n).map(|i| hub.position(i).unwrap()).collect();
    let mut messages = 0usize;
    let mut move_messages = 0usize;
    let mut serialized_bytes = 0usize;
    let t0 = Instant::now();
    for round in 0..rounds {
        now += Duration::from_millis(83);
        let dx = if round % 2 == 0 { 0.2 } else { 0.0 };
        for i in 1..=n {
            let (x, z) = start[(i - 1) as usize];
            let out = hub.handle(
                i,
                ClientMsg::Move {
                    x: x + dx,
                    z,
                    ry: 0.0,
                    moving: true,
                    running: false,
                },
                now,
            );
            messages += out.len();
            move_messages += out
                .iter()
                .filter(|(_, m)| matches!(m, ServerMsg::Move { .. }))
                .count();
            // Serialisasi per penerima seperti dispatch lama; sesudah optimasi
            // dispatch sungguhan meng-cache pesan identik berurutan.
            for (_, m) in &out {
                serialized_bytes += serde_json::to_string(m).unwrap().len();
            }
            black_box(out);
        }
    }
    let elapsed = t0.elapsed();
    println!(
        "bot={n} rounds={rounds} gerak={} pesan_keluar={messages} pesan_move={move_messages} byte_serialisasi_per_penerima={serialized_bytes} waktu_ms={:.1} gerak_per_detik={:.0}",
        n as u32 * rounds,
        elapsed.as_secs_f64() * 1000.0,
        (n as f64 * rounds as f64) / elapsed.as_secs_f64()
    );
    let _ = std::fs::remove_dir_all(&dir);
}
