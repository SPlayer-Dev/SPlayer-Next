use super::*;
use crate::player::crossfade::{TransitionDsp, TransitionKind};
use crate::player::preload::PreparedPlayback;

/// 建立独立的下一曲队列和音效状态，无需启动输出设备或解码线程
fn prepared_track(player: &InnerPlayer) -> PreparedPlayback {
    let config = player.preload_config();
    let (rate, channels) = (config.sample_rate, config.channels);
    PreparedPlayback {
        id: "next".into(),
        source: "album.flac".into(),
        start_position: 2.0,
        keep_vocal_balance: false,
        config,
        metadata: Default::default(),
        shared: Shared::new(rate, channels),
        decoder: None,
        cancel: None,
        equalizer: Arc::new(Mutex::new(Equalizer::new(rate, channels))),
        tempo: Arc::new(Mutex::new(StretchProcessor::new(channels, rate))),
    }
}

/// 验证交接期间双路同步音效，停止后释放备用资源
#[test]
fn transition_updates_both_dsp_slots_and_releases_them_on_stop() {
    let mut player = InnerPlayer::new().unwrap();
    player.transition_dsp = Some(TransitionDsp::new(
        &prepared_track(&player),
        TransitionKind::Crossfade,
    ));
    player.set_speed(1.5);
    player.set_pitch(2);
    player.set_pitch_sync(false);
    player.set_equalizer_enabled(true);
    player.set_preamp_gain(-3.0);
    player.set_equalizer_bands(&[2.0; EQ_BAND_COUNT]);
    player.set_normalization_enabled(true);
    let next = player.transition_dsp.as_ref().unwrap();
    assert_eq!(next.tempo.lock().speed(), player.speed());
    assert_eq!(next.tempo.lock().pitch(), player.pitch());
    assert_eq!(next.tempo.lock().pitch_sync(), player.pitch_sync());
    assert!(next.equalizer.lock().enabled());
    assert_eq!(next.equalizer.lock().preamp_db(), -3.0);
    assert_eq!(next.equalizer.lock().band_gains_db(), [2.0; EQ_BAND_COUNT]);
    assert!(next.shared.is_normalization_enabled());
    player.stop();
    assert!(player.transition_dsp.is_none());
}

/// 跳过 CUE 起点之前的分片，验证交接沿用预载数据且取消后拒收迟到分片
#[test]
fn prepared_vocals_follow_only_the_matching_transition() {
    use crate::decoder::vocal_balance::VocalSegment;

    let mut player = InnerPlayer::new().unwrap();
    player.preload.id = Some("next".into());
    player.preload.ready = Some(prepared_track(&player));
    let segment = |start| VocalSegment {
        start,
        vocals: vec![0.1; 4],
        reference: vec![0.25; 4],
    };
    player.set_vocal_balance(1.0);
    assert!(!player.push_prepared_vocal_segment("next", segment(88_200)));
    player.set_prepared_vocal_balance("next", true);
    assert!(player.push_prepared_vocal_segment("next", segment(88_198)));
    assert!(player.push_prepared_vocal_segment("next", segment(88_200)));
    let ready = player.take_prepared(Some("next"), "album.flac").unwrap();
    player.transition_dsp = Some(TransitionDsp::new(&ready, TransitionKind::Gapless));
    assert!(!player.push_prepared_vocal_segment("old", segment(88_202)));
    // 预载分片跨交接继续占用原区间，归零后该区间才可重新投递
    assert!(!player.push_prepared_vocal_segment("next", segment(88_201)));
    assert!(player.push_prepared_vocal_segment("next", segment(88_202)));
    player.set_vocal_balance(0.0);
    assert!(!player.push_prepared_vocal_segment("next", segment(88_201)));
    player.set_vocal_balance(-1.0);
    assert!(player.push_prepared_vocal_segment("next", segment(88_201)));
    player.cancel_prepared("next");
    player.set_vocal_balance(1.0);
    assert!(!player.push_prepared_vocal_segment("next", segment(88_203)));
    player.finish_cancelled_transition();
    assert!(!player.push_prepared_vocal_segment("next", segment(88_203)));
}

#[test]
fn prepared_dsp_inherits_changes_made_during_output_open() {
    let mut player = InnerPlayer::new().unwrap();
    let equalizer = Arc::new(Mutex::new(Equalizer::new(48_000, 2)));
    let tempo = Arc::new(Mutex::new(StretchProcessor::new(2, 48_000)));
    player.set_equalizer_enabled(true);
    player.set_equalizer_bands(&[2.0; EQ_BAND_COUNT]);
    player.set_preamp_gain(-3.0);
    player.set_speed(1.25);
    player.set_pitch(2);
    player.set_pitch_sync(true);
    player.replace_dsp(Arc::clone(&equalizer), Arc::clone(&tempo));
    assert!(equalizer.lock().enabled());
    assert_eq!(equalizer.lock().band_gains_db(), [2.0; EQ_BAND_COUNT]);
    assert_eq!(equalizer.lock().preamp_db(), -3.0);
    assert_eq!(tempo.lock().speed(), 1.25);
    assert_eq!(tempo.lock().pitch(), 2);
    assert!(tempo.lock().pitch_sync());
}

#[test]
fn stop_cancels_pending_preload_without_a_device() {
    let mut player = InnerPlayer::new().unwrap();
    let cancelled = Arc::new(AtomicBool::new(false));
    player.preload.id = Some("pending".into());
    player.preload.cancelled = Some(Arc::clone(&cancelled));
    player.stop();
    assert!(cancelled.load(Ordering::Acquire));
    assert!(player.preload.id.is_none());
}

/// 迟到取消不影响当前代次，当前代次取消后立即释放有限声部
#[test]
fn cancelling_prepared_releases_installed_stems_for_that_generation() {
    let mut player = InnerPlayer::new().unwrap();
    let shared = Shared::new(44_100, 2);
    let path =
        std::env::temp_dir().join(format!("splayer-cancel-stems-{}.bin", std::process::id()));
    std::fs::write(&path, vec![0_u8; 88_200 * 24]).unwrap();
    let result = crate::decoder::stems::StemWindow::load(&path.to_string_lossy(), 0.0, 88_200);
    std::fs::remove_file(path).unwrap();
    let window = result.unwrap();
    let weak = Arc::downgrade(&window);
    shared.set_stems(Some(window));
    player.shared = Some(shared);
    let cancelled = Arc::new(AtomicBool::new(false));
    player.preload.id = Some("current".into());
    player.preload.cancelled = Some(Arc::clone(&cancelled));
    player.cancel_prepared("old");
    assert!(weak.upgrade().is_some());
    assert!(!cancelled.load(Ordering::Acquire));
    player.cancel_prepared("current");
    assert!(weak.upgrade().is_none());
    assert!(cancelled.load(Ordering::Acquire));
}

/// 在途交接只接受所属代次的取消，并释放当前曲的有限声部
#[test]
fn cancelling_armed_transition_releases_installed_stems_for_that_generation() {
    let mut player = InnerPlayer::new().unwrap();
    let shared = Shared::new(44_100, 2);
    let path = std::env::temp_dir().join(format!(
        "splayer-cancel-armed-stems-{}.bin",
        std::process::id()
    ));
    std::fs::write(&path, vec![0_u8; 88_200 * 24]).unwrap();
    let result = crate::decoder::stems::StemWindow::load(&path.to_string_lossy(), 0.0, 88_200);
    std::fs::remove_file(path).unwrap();
    let window = result.unwrap();
    let weak = Arc::downgrade(&window);
    shared.set_stems(Some(window));
    player.shared = Some(shared);
    player.transition_dsp = Some(TransitionDsp::new(
        &prepared_track(&player),
        TransitionKind::Gapless,
    ));
    player.cancel_prepared("old");
    assert!(weak.upgrade().is_some());
    player.cancel_prepared("next");
    assert!(weak.upgrade().is_none());
}
