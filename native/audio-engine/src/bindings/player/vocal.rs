use super::*;
use crate::decoder::vocal_balance::{MAX_SEGMENT_FRAMES, VocalSegment};

/// 提供给主进程分离任务的绝对源时间和实际播放音源
#[napi(object)]
pub struct JsVocalBalancePosition {
    pub generation: f64,
    pub position: f64,
    pub source: String,
}

#[napi]
impl AudioPlayer {
    /// 平滑调整人声与伴奏的比例，中点保留原始音频
    /// @param balance - 范围为负一至正一，正值偏向人声
    #[napi]
    pub fn set_vocal_balance(&self, balance: f64) -> Result<()> {
        if !balance.is_finite() {
            return Err(Error::from_reason("无效的人声偏向"));
        }
        self.inner
            .lock()
            .set_vocal_balance(balance.clamp(-1.0, 1.0) as f32);
        Ok(())
    }

    /// 读取同一代次下的实际音源和当前位置，供主进程调度前瞻分离
    /// @returns 已提交的播放会话，尚未就绪时为空
    #[napi]
    pub fn get_vocal_balance_position(&self) -> Option<JsVocalBalancePosition> {
        let player = self.inner.lock();
        let (generation, position, source) = player.vocal_balance_position()?;
        Some(JsVocalBalancePosition {
            generation: generation as f64,
            position,
            source: source.to_owned(),
        })
    }

    /// 设置下一曲是否沿用当前偏向，不改变正在播放的歌曲
    /// @param id - 备用槽位标识
    /// @param keep - 是否沿用当前偏向
    #[napi]
    pub fn set_prepared_vocal_balance(&self, id: String, keep: bool) {
        self.inner.lock().set_prepared_vocal_balance(&id, keep);
    }

    /// 校验并复制同一时间轴的人声与原曲，拒收过期会话
    /// @param destination - 当前播放代次或预载槽位标识
    /// @param startFrame - 从源文件起点计数的 44100 Hz 帧号
    /// @param samples - 交错双声道人声
    /// @param reference - 与人声同相位的原曲
    /// @param fileOrigin - 分离读头校准的时间原点（秒）
    /// @returns 当前会话是否接收分片，预读时表示是否继续投递
    #[napi]
    pub fn push_vocal_segment(
        &self,
        destination: Either<f64, String>,
        start_frame: f64,
        samples: Float32Array,
        reference: Float32Array,
        file_origin: Option<f64>,
    ) -> bool {
        if !(0.0..=9_007_199_254_740_991.0).contains(&start_frame)
            || start_frame.fract() != 0.0
            || samples.is_empty()
            || samples.len() > MAX_SEGMENT_FRAMES * 2
            || !samples.len().is_multiple_of(2)
            || reference.len() != samples.len()
            || file_origin.is_some_and(|time| !time.is_finite() || time < 0.0)
            || samples
                .iter()
                .chain(reference.iter())
                .any(|sample| !sample.is_finite())
        {
            return false;
        }
        let segment = VocalSegment {
            start: start_frame as i64,
            file_origin,
            vocals: samples.to_vec(),
            reference: reference.to_vec(),
        };
        let mut player = self.inner.lock();
        match destination {
            Either::A(generation) if generation >= 0.0 && generation.fract() == 0.0 => {
                player.push_vocal_segment(generation as u64, segment)
            }
            Either::B(id) => player.push_prepared_vocal_segment(&id, segment),
            _ => false,
        }
    }
}
