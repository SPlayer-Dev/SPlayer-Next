use super::*;

/// 生成带有时变频率与独立左右声道的四秒波形
/// @returns 48 kHz 测试 WAV 的完整字节
fn stereo_wave() -> Vec<u8> {
    let rate = 48_000_u32;
    let size = rate * 4 * 4;
    let mut bytes = Vec::with_capacity(44 + size as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(size + 36).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&2_u16.to_le_bytes());
    bytes.extend_from_slice(&rate.to_le_bytes());
    bytes.extend_from_slice(&(rate * 4).to_le_bytes());
    bytes.extend_from_slice(&4_u16.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&size.to_le_bytes());
    for i in 0..rate * 4 {
        let time = f64::from(i) / f64::from(rate);
        let angle = (300.0 + time * 250.0) * time * std::f64::consts::TAU;
        bytes.extend_from_slice(&((angle.sin() * 20_000.0) as i16).to_le_bytes());
        bytes.extend_from_slice(&((angle.cos() * 10_000.0) as i16).to_le_bytes());
    }
    bytes
}

/// 验证网络和本地读头跨请求、精确定位、尾段及取消的样本一致性
#[test]
fn remote_seek_matches_continuous_local_decode() {
    let wav = stereo_wave();
    let path =
        std::env::temp_dir().join(format!("splayer-vocal-reader-{}.wav", std::process::id()));
    std::fs::write(&path, &wav).unwrap();
    let cancel = HttpCancelHandle::new();
    let mut local = VocalReader::open(path.to_str().unwrap(), 0, &cancel).unwrap();
    let full = local.read(200_000, &cancel).unwrap();
    assert_eq!(full.len(), MODEL_RATE as usize * 4 * 2);
    assert!(local.read(10, &cancel).unwrap().is_empty());
    drop(local);
    std::fs::remove_file(path).unwrap();

    let server = httpmock::MockServer::start();
    server.mock(|when, then| {
        when.path("/song");
        then.respond_with(move |request| {
            let headers = request.headers();
            let range = headers
                .get("range")
                .unwrap()
                .to_str()
                .unwrap()
                .strip_prefix("bytes=")
                .unwrap();
            let (start, end) = range.split_once('-').unwrap();
            let start = start.parse::<usize>().unwrap();
            let end = end
                .parse::<usize>()
                .unwrap_or(wav.len() - 1)
                .min(wav.len() - 1);
            httpmock::HttpMockResponse::builder()
                .status(206)
                .header(
                    "content-range",
                    format!("bytes {start}-{end}/{}", wav.len()),
                )
                .body(wav[start..=end].to_vec())
                .build()
        });
    });
    let offset = MODEL_RATE as usize * 3 + 351;
    let mut remote = VocalReader::open(&server.url("/song"), offset as u64, &cancel).unwrap();
    assert_eq!(
        remote.read(1003, &cancel).unwrap(),
        full[2 * offset..2 * (offset + 1003)]
    );
    assert_eq!(
        remote.read(50_000, &cancel).unwrap(),
        full[2 * (offset + 1003)..]
    );
    assert!(remote.read(200, &cancel).unwrap().is_empty());
    cancel.cancel();
    assert!(remote.read(200, &cancel).is_err());
}

/// 用 48 kHz 粉红噪声编码的有损样本验证跳播读头与真实播放 PCM 的亚采样对齐
#[test]
fn compressed_seek_preserves_continuous_model_and_playback_phase() {
    use crate::decoder::buffer::AudioChunk;
    use crate::decoder::vocal_balance::{VocalBalance, VocalSegment};
    for ext in ["mp3", "m4a", "ogg"] {
        let path = format!("{}/tests/fixtures/seek.{ext}", env!("CARGO_MANIFEST_DIR"));
        let cancel = HttpCancelHandle::new();
        let mut all = VocalReader::open(&path, 0, &cancel).unwrap();
        let full = all.read(MODEL_RATE as usize * 6, &cancel).unwrap();
        let start = 180_003;
        let mut seek = VocalReader::open(&path, start, &cancel).unwrap();
        let samples = seek.read(40_000, &cancel).unwrap();
        let normalized_error = |actual: &[f32], expected: &[f32]| {
            let difference: f64 = actual
                .iter()
                .zip(expected)
                .map(|(a, b)| f64::from(*a - *b).powi(2))
                .sum();
            (difference
                / expected
                    .iter()
                    .map(|value| f64::from(*value).powi(2))
                    .sum::<f64>())
            .sqrt()
        };
        assert!(
            normalized_error(&samples, &full[2 * start as usize..][..samples.len()]) < 0.002,
            "{ext} 分离跳播相位"
        );

        let (mut playback, _, _) = open_source(&path, cancel.clone()).unwrap();
        let origin = super::super::reader::file_origin_before_seek(&mut playback)
            .unwrap()
            .unwrap();
        playback
            .seek(Duration::from_secs_f64(4.16379), SeekMode::Accurate)
            .unwrap();
        let rate = f64::from(playback.source_info().sample_rate);
        let mut converter = playback
            .build_resampler(
                ResampleOptions::new()
                    .sample_rate(MODEL_RATE as i32)
                    .channels(2)
                    .format::<f32>(),
            )
            .unwrap();
        let session = VocalBalance::default();
        session.set_target(1.0);
        assert!(session.push(
            VocalSegment {
                start: start as i64,
                reference: samples.clone(),
                vocals: samples,
            },
            4.16379,
            0.0,
        ));
        let mut head_samples = 0;
        let mut dry = Vec::new();
        for i in 0..24 {
            let frame = playback.receive_frame().unwrap().unwrap();
            if i < 2 {
                let anchor = frame
                    .pts()
                    .unwrap()
                    .saturating_sub(Duration::from_secs_f64(head_samples as f64 / rate));
                session.set_origin(anchor.saturating_sub(origin).as_secs_f64());
                head_samples += frame.samples();
            }
            converter.process::<f32>(Some(&frame)).unwrap();
            dry.extend_from_slice(converter.output_as::<f32>());
        }
        let mut block = AudioChunk {
            normalization_gain: 1.0,
            stem_samples: None,
            player_samples: dry.clone(),
            fft_samples: Vec::new(),
            source_sample_count: dry.len() as u64,
        };
        assert!(session.mix(&mut block, 0, MODEL_RATE, 2, &mut 0.0, None));
        // 跳入低码率 MP3 时解码器要重新填充位储存器，使用预卷后的真实波形比较
        let warm = (MODEL_RATE as usize / 4) * 2;
        let error = normalized_error(&block.player_samples[warm..], &dry[warm..]);
        assert!(error < 0.02, "{ext} 分离与实际播放相位误差 {error}");
    }
}

/// AAC 感知噪声替换依赖解码历史，用宽带相关峰验证其时间位置
#[test]
fn aac_noise_substitution_keeps_the_same_frame_index() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/seek-pns.m4a");
    let cancel = HttpCancelHandle::new();
    let mut local = VocalReader::open(path, 0, &cancel).unwrap();
    let full = local.read(190_000, &cancel).unwrap();
    let start = 180_003;
    let mut seek = VocalReader::open(path, start, &cancel).unwrap();
    let prediction = seek.read(2000, &cancel).unwrap();
    let best = (-1024..=1024).min_by_key(|offset| {
        let reference = &full[(start as i64 + offset) as usize * 2..];
        prediction
            .iter()
            .zip(reference)
            .step_by(4)
            .map(|(a, b)| f64::from(*a - *b).powi(2))
            .sum::<f64>()
            .to_bits()
    });
    assert_eq!(best, Some(0));
}
