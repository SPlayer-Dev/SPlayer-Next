use super::*;
use std::io::Cursor;

/// 生成给解码器和 HTTP Range 用例使用的单声道 WAV
fn mono_wav(frames: u32) -> Vec<u8> {
    let sample_rate = 48_000_u32;
    let data_size = frames * 2;
    let mut bytes = Vec::with_capacity(44 + data_size as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_size).to_le_bytes());
    bytes.extend_from_slice(b"WAVE");
    bytes.extend_from_slice(b"fmt ");
    bytes.extend_from_slice(&16_u32.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&1_u16.to_le_bytes());
    bytes.extend_from_slice(&sample_rate.to_le_bytes());
    bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    bytes.extend_from_slice(&2_u16.to_le_bytes());
    bytes.extend_from_slice(&16_u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_size.to_le_bytes());
    bytes.resize(44 + data_size as usize, 0);
    bytes
}

#[test]
fn playback_and_fft_resamplers_use_independent_channel_counts() {
    let mut reader = AudioReader::new(Cursor::new(mono_wav(1024))).unwrap();
    assert_eq!(reader.source_info().channels, 1);
    let (mut player_resampler, mut fft_resampler) = build_resamplers(&reader, 48_000, 6).unwrap();
    let frame = reader.receive_frame().unwrap().unwrap();

    player_resampler.process::<f32>(Some(&frame)).unwrap();
    fft_resampler.process::<f32>(Some(&frame)).unwrap();

    let player_samples = player_resampler.output_as::<f32>();
    let fft_samples = fft_resampler.output_as::<f32>();
    assert!(!player_samples.is_empty());
    assert!(!fft_samples.is_empty());
    assert_eq!(player_samples.len() % 6, 0);
    assert_eq!(fft_samples.len() % usize::from(FFT_CHANNELS), 0);
}

/// 文件头缺失时间戳时，中途恢复出的有效时间戳不能重新定义文件零点
#[test]
fn missing_file_origin_keeps_seek_base_after_later_timestamps() {
    let mut reader = AudioReader::new(Cursor::new(mono_wav(48_000))).unwrap();
    reader
        .seek(Duration::from_millis(200), SeekMode::Accurate)
        .unwrap();
    let (player_resampler, fft_resampler) = build_resamplers(&reader, 48_000, 2).unwrap();
    let mut data = DecoderData {
        reader,
        file_origin: FileOrigin::Unavailable,
        player_resampler,
        fft_resampler,
        cancel_handle: None,
        input_failure: Arc::new(Mutex::new(None)),
    };
    data.seek(0.5).unwrap();
    let shared = Shared::new(48_000, 2);
    run_decode_safely(&shared, || run_decoding_loop(&mut data, &shared));
    assert!(!shared.is_decode_failed());
    assert!(shared.pop_decoded().is_some());
    assert!(matches!(data.file_origin, FileOrigin::Unavailable));
    assert_eq!(shared.vocal_balance.source_origin(0.5), 0.5);
}

#[test]
fn range_denial_survives_ffmpeg_seek() {
    use crate::error::AudioErrorKind;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    let refused = Arc::new(AtomicBool::new(false));
    let reject_requests = Arc::clone(&refused);
    let denied = Arc::new(AtomicUsize::new(0));
    let rejected_count = Arc::clone(&denied);
    let server = httpmock::MockServer::start();
    let bytes = mono_wav(480_000);
    server.mock(|when, then| {
        when.path("/audio.wav");
        then.respond_with(move |request| {
            if reject_requests.load(Ordering::Relaxed) {
                rejected_count.fetch_add(1, Ordering::Relaxed);
                return httpmock::HttpMockResponse::builder().status(403).build();
            }
            let headers = request.headers();
            let range = headers.get("range").unwrap().to_str().unwrap();
            let start: usize = range
                .strip_prefix("bytes=")
                .unwrap()
                .split('-')
                .next()
                .unwrap()
                .parse()
                .unwrap();
            httpmock::HttpMockResponse::builder()
                .status(206)
                .header(
                    "content-range",
                    format!("bytes {start}-{}/{}", bytes.len() - 1, bytes.len()),
                )
                .body(bytes[start..].to_vec())
                .build()
        });
    });
    let (mut reader, _, failure) =
        open_source(&server.url("/audio.wav"), HttpCancelHandle::new()).unwrap();
    refused.store(true, Ordering::Relaxed);
    let error = seek_reader(&mut reader, &failure, 8.0).unwrap_err();
    assert_eq!(denied.load(Ordering::Relaxed), 1);
    assert!(matches!(
        AudioErrorKind::classify(&error),
        AudioErrorKind::HttpStatus(403)
    ));
}
