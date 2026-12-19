use super::*;

/// 生成能区分左右声道和原曲的人声
/// @param start - 文件中的绝对起点
/// @param frames - 分片帧数
/// @returns 固定声部的双声道分片
fn segment(start: i64, frames: usize) -> VocalSegment {
    VocalSegment {
        start,
        vocals: [0.25, -0.125].repeat(frames),
        reference: vec![0.375; frames * 2],
    }
}

/// 构建已应用二倍响度增益的播放块
/// @param frames - 本块设备帧数
/// @param channels - 声道数
/// @returns 原曲及同步的自动混音声部
fn chunk(frames: usize, channels: usize) -> AudioChunk {
    let count = frames * channels;
    AudioChunk {
        normalization_gain: 2.0,
        stem_samples: Some(Box::new([
            vec![0.1; count],
            vec![0.2; count],
            vec![0.4; count],
        ])),
        player_samples: vec![0.75; count],
        fft_samples: Vec::new(),
        source_sample_count: count as u64,
    }
}

/// 检查音源绝对定位、相邻分片的连续性及两个端点的 AutoMix 包络
#[test]
fn both_extremes_stay_aligned_across_segments() {
    let session = VocalBalance::default();
    let start = i64::from(MODEL_RATE) * 18;
    session.set_origin(18.0);
    assert!(session.push(segment(start, 4096), 17.0, 0.0));
    assert!(session.push(segment(start + 4096, 4096), 17.0, 0.0));
    for target in [-1.0, 1.0] {
        session.set_target(target);
        let mut block = chunk(4096, 2);
        let mut current = 0.0;
        assert!(session.mix(&mut block, 0, MODEL_RATE, 2, &mut current, None));
        assert_ne!(block.player_samples[0], 0.75);
        assert!((block.player_samples[0] - 0.75).abs() < 0.001);
        assert_eq!(current, target);
        let expected = if target > 0.0 {
            [0.5, -0.25]
        } else {
            [0.25, 1.0]
        };
        assert!(block.player_samples[2500..]
            .as_chunks::<2>()
            .0
            .iter()
            .all(|frame| *frame == expected));
        let stems = block.stem_samples.unwrap();
        if target > 0.0 {
            assert_eq!(
                [stems[0][8191], stems[1][8191], stems[2][8191]],
                [0.0, 0.0, -0.25]
            );
        } else {
            assert_eq!(
                [stems[0][8191], stems[1][8191], stems[2][8191]],
                [0.1, 0.2, 0.0]
            );
        }
    }
    let mut second = chunk(60, 2);
    let mut current = 1.0;
    session.mix(&mut second, 4096, MODEL_RATE, 2, &mut current, None);
    assert_eq!(second.player_samples[0], 0.5);
}

/// 检查真实中点、缺片回原声以及多声道伴奏投射
#[test]
fn surround_center_is_dry_and_missing_stems_fade_out() {
    let session = VocalBalance::default();
    let mut data = segment(0, 4410);
    data.reference = [0.5, -0.25].repeat(4410);
    assert!(session.push(data, 0.0, 0.0));
    let mut block = chunk(480, 6);
    let mut current = 0.0;
    assert!(!session.mix(&mut block, 0, 48_000, 6, &mut current, None));
    assert!(block.player_samples.iter().all(|sample| *sample == 0.75));
    session.set_target(-1.0);
    let mut block = chunk(5200, 6);
    assert!(session.mix(&mut block, 0, 48_000, 6, &mut current, None));
    assert!(block.player_samples[6 * 2000..6 * 2001]
        .iter()
        .zip([0.5, -0.25, 0.0, 0.0, 0.0, 0.0])
        .all(|(actual, expected)| (actual - expected).abs() < 1.0e-6));
    let last = &block.player_samples[6 * 4800..];
    assert!(last.iter().all(|sample| *sample == 0.75));
    let largest_step = block
        .player_samples
        .as_chunks::<6>()
        .0
        .iter()
        .map(|frame| frame[2])
        .collect::<Vec<_>>();
    assert!(largest_step
        .windows(2)
        .all(|pair| (pair[0] - pair[1]).abs() < 0.001));
    assert!(session.segments.lock().queue.is_empty());
}

/// 检查重复、过期与超前分片的内存上限
#[test]
fn segment_capacity_and_expiration_are_enforced() {
    let session = VocalBalance::default();
    for index in 0..MAX_SEGMENTS {
        assert!(session.push(segment(index as i64 * 1000, 1000), 0.0, 0.0));
    }
    assert!(!session.push(segment(4000, 1000), 0.0, 0.0));
    assert!(session.push(segment(0, 1000), 0.0, 0.0));
    session.set_target(1.0);
    session.mix(&mut chunk(1100, 2), 0, MODEL_RATE, 2, &mut 0.0, None);
    assert!(!session.push(segment(0, 1000), 0.0, 1100.0 / f64::from(MODEL_RATE)));
    assert!(session.push(segment(4000, 1000), 0.0, 0.0));
}

/// 验证过渡窗口在缺少全曲分片时使用已有声部，离开窗口后恢复原曲
#[test]
fn automix_fallback_serves_both_solo_endpoints() {
    for target in [-1.0, 1.0] {
        let session = VocalBalance::default();
        session.set_target(target);
        let mut block = chunk(6000, 2);
        let mut current = 0.0;
        session.mix(
            &mut block,
            0,
            MODEL_RATE,
            2,
            &mut current,
            Some(0.0..4000.0),
        );
        let expected = if target > 0.0 { 0.4 } else { 0.75 - 0.4 };
        assert_eq!(block.player_samples[4000], expected);
        assert_eq!(block.player_samples[11999], 0.75);
        let stems = block.stem_samples.unwrap();
        let voice = if target > 0.0 { 0.4 } else { 0.0 };
        assert_eq!(stems[2][4000], voice);
    }
}

/// 分离分片在 AutoMix 有效区最后半个淡化周期才到达时仍应连续交接
#[test]
fn late_segment_finishes_blending_past_automix_range() {
    let session = VocalBalance::default();
    session.set_target(1.0);
    assert!(session.push(segment(9450, 5000), 0.0, 0.0));
    let mut block = chunk(11_450, 2);
    let range = Some(0.0..10_000.0);
    session.mix(&mut block, 0, MODEL_RATE, 2, &mut 0.0, range);
    assert!(block
        .player_samples
        .as_chunks::<2>()
        .0
        .windows(2)
        .all(|pair| (pair[0][1] - pair[1][1]).abs() < 0.002));
    assert_eq!(block.player_samples.last(), Some(&-0.25));
}

/// 检查在分片边界前暂停时，仍能安装听者所处的分片与紧接的下一段
#[test]
fn paused_output_can_accept_a_segment_already_seen_by_dsp() {
    let session = VocalBalance::default();
    session.set_target(1.0);
    let mut current = 0.0;
    session.mix(&mut chunk(1400, 2), 0, MODEL_RATE, 2, &mut current, None);
    let rendered = session.rendered_position(MODEL_RATE);
    assert!(!session.push(segment(0, 1000), 0.0, rendered));
    let paused = 980.0 / f64::from(MODEL_RATE);
    assert!(session.push(segment(0, 1000), 0.0, paused));
    assert!(session.push(segment(1000, 5900), 0.0, paused));
    let mut block = chunk(2000, 2);
    session.mix(&mut block, 1400, MODEL_RATE, 2, &mut current, None);
    assert_eq!(block.player_samples[2500], 0.5);
}

/// 检查拖回中点时平滑恢复原曲，暂停中再次启用允许重复送入同一段
#[test]
fn returning_to_center_and_reenabling_preserves_continuity() {
    let session = VocalBalance::default();
    session.push(segment(0, 8000), 0.0, 0.0);
    session.set_target(1.0);
    let mut current = 0.0;
    session.mix(&mut chunk(2000, 2), 0, MODEL_RATE, 2, &mut current, None);
    session.set_target(0.0);
    let mut block = chunk(2000, 2);
    session.mix(&mut block, 2000, MODEL_RATE, 2, &mut current, None);
    assert!((block.player_samples[0] - 0.5).abs() < 0.001);
    assert_eq!(block.player_samples[2210], 0.75);
    assert!(session.segments.lock().queue.is_empty());
    session.set_target(-1.0);
    assert!(session.push(segment(0, 8000), 0.0, 0.0));
    assert!(session.push(segment(0, 8000), 0.0, 0.0));
    let mut block = chunk(2000, 2);
    session.mix(&mut block, 4000, MODEL_RATE, 2, &mut current, None);
    assert!((block.player_samples[0] - 0.75).abs() < 0.001);
    assert_eq!(block.player_samples[2210], 0.25);
}

/// 窗口末尾快速经过中点时，已就绪的后继分片仍能连续消音
#[test]
fn crossing_center_at_a_ready_boundary_keeps_the_next_segment() {
    let session = VocalBalance::default();
    session.set_target(-1.0);
    assert!(session.push(segment(0, 4800), 0.0, 0.0));
    assert!(session.push(segment(4800, 4800), 0.0, 0.0));
    let mut current = 0.0;
    session.mix(&mut chunk(4500, 2), 0, MODEL_RATE, 2, &mut current, None);
    session.set_target(0.0);
    session.set_target(-1.0);
    let mut after = chunk(3000, 2);
    session.mix(&mut after, 4500, MODEL_RATE, 2, &mut current, None);
    assert!(after
        .player_samples
        .as_chunks::<2>()
        .0
        .iter()
        .all(|frame| *frame == [0.25, 1.0]));
}
