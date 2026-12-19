use super::input::{AudioInput, ObservedInput};
use super::*;

/// 以首两帧的实际样本数建立稳定原点，涵盖编解码器首包额外裁剪
/// @param reader - 尚未定位的音源读头，调用后应执行 seek
/// @returns 文件零号 PCM 帧对应的容器时间，缺少时间戳时为空
pub(super) fn file_origin_before_seek(reader: &mut AudioReader) -> Result<Option<Duration>> {
    let rate = f64::from(reader.source_info().sample_rate);
    ensure!(rate > 0.0, "音源没有有效采样率");
    let Some(first) = reader.receive_frame()? else {
        return Ok(None);
    };
    let start = first.pts();
    let length = Duration::from_secs_f64(first.samples() as f64 / rate);
    Ok(reader
        .receive_frame()?
        .and_then(|frame| frame.pts())
        .map(|pts| pts.saturating_sub(length))
        .or(start))
}

impl FileOrigin {
    /// 首次定位前尝试读取文件原点，缺少时间戳时不再从中途探测
    /// @param reader - 即将执行定位的播放读头
    pub(super) fn probe(&mut self, reader: &mut AudioReader) {
        if matches!(self, Self::Unread) {
            *self = match file_origin_before_seek(reader) {
                Ok(Some(start)) => Self::Known(start),
                _ => Self::Unavailable,
            };
        }
    }
}

impl DecoderData {
    /// 保留源时间原点后定位，并清空播放与频谱重采样器的旧数据
    /// @param position_secs - 文件内的目标秒数
    /// @returns 定位或读取失败时的错误
    pub fn seek(&mut self, position_secs: f64) -> Result<()> {
        if let Some(handle) = &self.cancel_handle {
            handle.reset();
        }
        self.file_origin.probe(&mut self.reader);
        seek_reader(&mut self.reader, &self.input_failure, position_secs)?;
        let _ = self.player_resampler.flush();
        let _ = self.fft_resampler.flush();
        Ok(())
    }

    /// 获取网络中断句柄，恢复解码时绑定到新的共享状态
    pub fn cancel_handle(&self) -> Option<HttpCancelHandle> {
        self.cancel_handle.clone()
    }

    /// 输出设备格式变化后重建播放重采样器；FFT 分支仍保持固定双声道分析格式
    pub fn reconfigure_player_output(&mut self, sample_rate: u32, channels: u16) -> Result<()> {
        self.player_resampler = build_player_resampler(&self.reader, sample_rate, channels)?;
        Ok(())
    }
}

/// 格式无法精确定位时尝试粗略定位，输入故障交由调用方按原因处理
pub(super) fn seek_reader(
    reader: &mut AudioReader,
    failure: &Mutex<Option<AudioErrorKind>>,
    position: f64,
) -> Result<()> {
    let target = Duration::try_from_secs_f64(position)?;
    failure.lock().take();
    let first = reader.seek(target, SeekMode::Accurate);
    if first.is_ok() {
        return Ok(());
    }
    if let Some(kind) = failure.lock().take() {
        return first.map_err(Into::into).with_audio_kind(kind);
    }
    let second = reader.seek(target, SeekMode::Coarse);
    let kind = failure
        .lock()
        .take()
        .unwrap_or(AudioErrorKind::DecodeFailed);
    second.map_err(Into::into).with_audio_kind(kind)
}

/// 网络音频代理策略，由主进程按应用代理设置同步，不读取系统代理
pub(crate) static HTTP_PROXY: RwLock<HttpProxy> = RwLock::new(HttpProxy::Direct);

/// 根据 source 协议打开音频：http(s) 走延迟 Range 源，其他走本地 File
///
pub(super) fn open_source(
    source: &str,
    cancel_handle: HttpCancelHandle,
) -> Result<(AudioReader, Option<HttpCancelHandle>, InputFailure)> {
    let failure = Arc::new(Mutex::new(None));
    let remote = source.starts_with("http://") || source.starts_with("https://");
    let (reader, cancel) = if remote {
        let proxy = HTTP_PROXY.read().clone();
        let http = HttpAudioSource::new_with_proxy(source, &cancel_handle, &proxy)?;
        let input = ObservedInput {
            inner: http,
            failure: Arc::clone(&failure),
            remote,
        };
        let reader = AudioReader::new(AudioInput::new(input)?);
        (reader, Some(cancel_handle))
    } else {
        let file = File::open(source).with_context(|| format!("打开本地文件失败: {source}"))?;
        let input = ObservedInput {
            inner: file,
            failure: Arc::clone(&failure),
            remote,
        };
        let reader = AudioReader::new(AudioInput::new(input)?);
        (reader, None)
    };

    let reader = reader.context("打开音频失败").or_else(|error| {
        let kind = failure
            .lock()
            .take()
            .unwrap_or(AudioErrorKind::DecodeFailed);
        Err(error).with_audio_kind(kind)
    })?;
    Ok((reader, cancel, failure))
}

fn build_player_resampler(
    reader: &AudioReader,
    target_rate: u32,
    target_channels: u16,
) -> Result<Resampler> {
    let player_opts = ResampleOptions::new()
        .sample_rate(target_rate as i32)
        .channels(i32::from(target_channels))
        .format::<f32>();
    reader
        .build_resampler(player_opts)
        .with_context(|| "构建播放重采样器失败")
}

pub(super) fn build_resamplers(
    reader: &AudioReader,
    target_rate: u32,
    target_channels: u16,
) -> Result<(Resampler, Resampler)> {
    let player_resampler = build_player_resampler(reader, target_rate, target_channels)?;

    let fft_opts = ResampleOptions::new()
        .sample_rate(FFT_TARGET_SAMPLE_RATE as i32)
        .channels(i32::from(FFT_CHANNELS))
        .format::<f32>();
    let fft_resampler = reader
        .build_resampler(fft_opts)
        .with_context(|| "构建 FFT 重采样器失败")?;

    Ok((player_resampler, fft_resampler))
}

/// 核心解码循环：每帧解码一次，使用复用缓冲分发到播放与 FFT 重采样器
/// @param data - 当前解码器和重采样器
/// @param shared - 音频缓冲与响度参数
pub(super) fn run_decoding_loop(data: &mut DecoderData, shared: &Shared) {
    // 响度归一化：有 ReplayGain 标签时用固定增益，否则用实时分析
    let has_replay_gain = (shared.normalization_gain() - 1.0).abs() > f32::EPSILON;
    let mut loudness = LoudnessAnalyzer::new(shared.sample_rate(), shared.channels());
    loudness.set_has_replay_gain(has_replay_gain);

    // 用于日志诊断：记录是否曾成功解码过帧
    let mut had_success = false;
    let capture_origin = matches!(data.file_origin, FileOrigin::Unread);
    let rate = f64::from(data.reader.source_info().sample_rate);
    let mut head_frames = 0;
    let mut head_samples = 0;

    loop {
        // 背压：缓冲区满时阻塞等待消费
        if !shared.wait_for_space() {
            return;
        }

        let frame_result = data.reader.receive_frame();
        if !matches!(frame_result, Ok(Some(_))) {
            if shared.is_stopping() {
                return;
            }
            if let Some(kind) = data.input_failure.lock().take() {
                shared.mark_decode_failure(kind);
                return;
            }
        }
        match frame_result {
            Ok(Some(frame)) => {
                if head_frames < 2 {
                    if matches!(data.file_origin, FileOrigin::Unread) {
                        data.file_origin = FileOrigin::Unavailable;
                    }
                    if let Some(position) = frame.pts() {
                        let start = position
                            .saturating_sub(Duration::from_secs_f64(head_samples as f64 / rate));
                        if capture_origin {
                            data.file_origin = FileOrigin::Known(start);
                        }
                        if let FileOrigin::Known(origin) = data.file_origin {
                            shared
                                .vocal_balance
                                .set_origin(start.saturating_sub(origin).as_secs_f64());
                        }
                    }
                    head_samples += frame.samples();
                    head_frames += 1;
                }
                // 1-to-N: 同一帧顺序喂两个重采样器
                if data.player_resampler.process::<f32>(Some(&frame)).is_err() {
                    debug!("player resampler 处理失败，结束解码");
                    shared.mark_decode_failed();
                    return;
                }
                let mut player_samples = shared.take_player_buffer();
                player_samples.extend_from_slice(data.player_resampler.output_as::<f32>());

                if data.fft_resampler.process::<f32>(Some(&frame)).is_err() {
                    debug!("fft resampler 处理失败，结束解码");
                    shared.recycle_player_buffer(player_samples);
                    shared.mark_decode_failed();
                    return;
                }
                let mut fft_samples = shared.take_fft_buffer();
                fft_samples.extend_from_slice(data.fft_resampler.output_as::<f32>());

                // 重采样可能还在攒样本，本轮没出数据就跳过
                if player_samples.is_empty() && fft_samples.is_empty() {
                    shared.recycle_player_buffer(player_samples);
                    shared.recycle_fft_buffer(fft_samples);
                    continue;
                }
                had_success = true;

                let mut normalization_gain = 1.0;

                if shared.is_normalization_enabled() && !player_samples.is_empty() {
                    let gain = if has_replay_gain {
                        shared.normalization_gain()
                    } else {
                        loudness.process(&player_samples)
                    };
                    normalization_gain = gain;
                    if (gain - 1.0).abs() > f32::EPSILON {
                        for s in &mut player_samples {
                            *s *= gain;
                        }
                    }
                }

                shared.push(AudioChunk {
                    normalization_gain,
                    stem_samples: None,
                    source_sample_count: player_samples.len() as u64,
                    player_samples,
                    fft_samples,
                });
            }
            Ok(None) | Err(AudioError::Eof) => {
                // EOF flush：把两个重采样器内部残留挤出来，否则最后几十毫秒丢
                let _ = data.player_resampler.process::<f32>(None);
                let _ = data.fft_resampler.process::<f32>(None);
                let mut player_samples = shared.take_player_buffer();
                player_samples.extend_from_slice(data.player_resampler.output_as::<f32>());
                let mut fft_samples = shared.take_fft_buffer();
                fft_samples.extend_from_slice(data.fft_resampler.output_as::<f32>());
                if !player_samples.is_empty() || !fft_samples.is_empty() {
                    shared.push(AudioChunk {
                        normalization_gain: 1.0,
                        stem_samples: None,
                        source_sample_count: player_samples.len() as u64,
                        player_samples,
                        fft_samples,
                    });
                } else {
                    shared.recycle_player_buffer(player_samples);
                    shared.recycle_fft_buffer(fft_samples);
                }
                return;
            }
            Err(e) => {
                // 本地 File 的 io::Error 可能经 ffmpeg_audio read 回调映射为 AVERROR(EIO)
                let io_failure = match &e {
                    AudioError::Io(_) => true,
                    AudioError::FFmpeg(code, _) => *code == AVERROR_EIO,
                    _ => false,
                };
                // 统一标记 decode_failed：包括 IO 错误和 FFmpeg 数据错误
                // 长时间暂停后 HTTP 流断开重连、URL 过期等场景下 FFmpeg 会报
                // INVALIDDATA（非 EIO），但本质仍是数据源故障，需要标记以触发
                // SourceError 让 JS 重新解析播放地址
                // 尾部坏帧（FLAC ID3v1 / VBR 末帧）容忍由 position timer 的 3s
                // 阈值保障：mark_decode_failed 后若 position 接近末尾仍发 Ended
                shared.mark_decode_failed();
                debug!(error = %e, had_success, io_failure, "解码线程异常结束");
                return;
            }
        }
    }
}

#[cfg(test)]
#[path = "tests/reader.rs"]
mod tests;
