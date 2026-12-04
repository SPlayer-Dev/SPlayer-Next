use super::*;

/// async seek 阶段 2 的输出
enum SeekOutcome {
    /// 提交完成或被新的播放操作取代，资源已经在阻塞线程处理
    Committed(Result<bool>),
    /// seek 失败，需要 fallback 到完整 load
    Fallback,
    Failed {
        error: anyhow::Error,
    },
}

#[napi]
impl AudioPlayer {
    /// 跳转到指定播放位置（秒）
    ///
    /// 解码与提交均在阻塞线程执行，避免过期网络解码器在异步上下文释放。
    /// seek 失败时回退到完整加载。
    #[napi]
    pub async fn seek(&self, position: f64) -> Result<()> {
        let take = {
            let mut player = self.inner.lock();
            player.take_for_async_seek()
        };
        // 无解码线程：空闲 / 已停止 / 正在异步加载（句柄被 load 取走）
        // 此时 seek 无意义，且绝不能走回退重载——current_source 仍指向旧曲，
        // 重载会顶掉在途的新歌加载、复活旧曲
        let Some(take) = take else {
            return Err(Error::from_reason(LOAD_SUPERSEDED_REASON));
        };

        let SeekTake {
            old_threads,
            normalization_enabled,
            normalization_gain,
            current_source,
            was_playing,
            original_sample_rate: _,
            original_bits: _,
            output,
            fft,
            token,
            equalizer,
            tempo,
        } = take;

        let inner = Arc::clone(&self.inner);
        let outcome: SeekOutcome = tokio::task::spawn_blocking(move || {
            let decoder_data = old_threads.join_aux().and_then(|h| h.join().ok());
            let mut decoder_data = match decoder_data {
                Some(d) => d,
                None => return SeekOutcome::Fallback,
            };
            if let Err(error) = decoder_data.seek(position) {
                return if matches!(
                    crate::error::AudioErrorKind::classify(&error),
                    crate::error::AudioErrorKind::DecodeFailed
                ) {
                    SeekOutcome::Fallback
                } else {
                    SeekOutcome::Failed { error }
                };
            }
            let previous_format = (output.sample_rate(), output.channels());
            let (output, shared, playback) = match PlaybackHandle::prepare(output, fft) {
                Ok(prepared) => prepared,
                Err(error) => return SeekOutcome::Failed { error },
            };
            let output_sample_rate = output.sample_rate();
            let output_channels = output.channels();
            if previous_format != (output_sample_rate, output_channels)
                && decoder_data
                    .reconfigure_player_output(output_sample_rate, output_channels)
                    .is_err()
            {
                return SeekOutcome::Fallback;
            }
            shared.set_normalization_enabled(normalization_enabled);
            shared.set_normalization_gain(normalization_gain);
            equalizer
                .lock()
                .set_output_format(output_sample_rate, output_channels);
            equalizer.lock().reset_state();
            tempo
                .lock()
                .set_output_format(output_sample_rate, output_channels);
            tempo.lock().reset();
            let handle =
                match decoder::resume_decode(decoder_data, Arc::clone(&shared), equalizer, tempo) {
                    Ok(handle) => handle,
                    Err(err) => {
                        warn!(error = %err, "seek 后启动解码线程失败，回退到重新加载");
                        return SeekOutcome::Fallback;
                    }
                };
            SeekOutcome::Committed(
                inner
                    .lock()
                    .commit_seeked(token, position, shared, handle, output, playback)
                    .into_napi(),
            )
        })
        .await
        .map_err(|e| Error::from_reason(format!("seek task join error: {e}")))?;

        match outcome {
            SeekOutcome::Committed(result) => {
                let committed = result?;
                if !committed {
                    info!(position, "seek 已被更新的 load/seek/stop 取代，丢弃结果");
                    return Err(Error::from_reason(LOAD_SUPERSEDED_REASON));
                }
                Ok(())
            }
            SeekOutcome::Failed { error } => {
                let mut player = self.inner.lock();
                if !player.is_load_token_current(token) {
                    return Err(Error::from_reason(LOAD_SUPERSEDED_REASON));
                }
                player.enter_paused_for_recovery();
                Err(error).into_napi()
            }
            SeekOutcome::Fallback => {
                if let Some(src) = current_source {
                    let resume = was_playing && self.inner.lock().state() == PlayerState::Playing;
                    self.load_at(src, resume, None, Some(position), Some(token))
                        .await?;
                    Ok(())
                } else {
                    Err(Error::from_reason("seek 失败且无 current_source"))
                }
            }
        }
    }
}
