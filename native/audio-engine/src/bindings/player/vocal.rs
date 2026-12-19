use super::*;
use crate::decoder::vocal_balance::{VocalSegment, MAX_SEGMENT_FRAMES};

/// 提供给主进程分离任务的绝对源时间和实际播放音源
#[napi(object)]
pub struct JsVocalBalancePosition {
    pub generation: f64,
    pub position: f64,
    pub source: String,
}

/// 校验并复制音频参考和人声，避免原生队列持有 JS 数组
/// @param start_frame - 音源的绝对模型帧号
/// @param samples - 双声道交错人声
/// @param reference - 同一时间区间的原曲
/// @returns 长度、时间及采样均有效的分片
fn vocal_segment(start_frame: f64, samples: &[f32], reference: &[f32]) -> Option<VocalSegment> {
    if !(0.0..=9_007_199_254_740_991.0).contains(&start_frame)
        || start_frame.fract() != 0.0
        || samples.is_empty()
        || samples.len() > MAX_SEGMENT_FRAMES * 2
        || !samples.len().is_multiple_of(2)
        || reference.len() != samples.len()
        || samples
            .iter()
            .chain(reference)
            .any(|sample| !sample.is_finite())
    {
        return None;
    }
    Some(VocalSegment {
        start: start_frame as i64,
        vocals: samples.to_vec(),
        reference: reference.to_vec(),
    })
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

    /// 将分离后的连续有效区投递到当前播放会话
    /// @param generation - 开始分析该音源时的播放代次
    /// @param startFrame - 从源文件起点计数的 44100 Hz 帧号
    /// @param samples - 44100 Hz 双声道交错人声
    /// @param reference - 与声部处于同一重采样相位的立体声原曲
    /// @returns 当前会话接收该片段时为真
    #[napi]
    pub fn push_vocal_segment(
        &self,
        generation: f64,
        start_frame: f64,
        samples: Float32Array,
        reference: Float32Array,
    ) -> bool {
        if !generation.is_finite() || generation < 0.0 || generation.fract() != 0.0 {
            return false;
        }
        vocal_segment(start_frame, &samples, &reference).is_some_and(|segment| {
            self.inner
                .lock()
                .push_vocal_segment(generation as u64, segment)
        })
    }

    /// 设置下一曲是否沿用当前偏向，不改变正在播放的歌曲
    /// @param id - 备用槽位标识
    /// @param keep - 是否沿用当前偏向
    #[napi]
    pub fn set_prepared_vocal_balance(&self, id: String, keep: bool) {
        self.inner.lock().set_prepared_vocal_balance(&id, keep);
    }

    /// 将已准备的下一曲人声分片投递到对应的备用槽位
    /// @param id - 备用槽位标识
    /// @param startFrame - 从音源起点计数的 44100 Hz 帧号
    /// @param samples - 双声道交错人声
    /// @param reference - 同一时间区间的原曲
    /// @returns 槽位仍应继续预读时为真，已渲染的片段会跳过
    #[napi]
    pub fn push_prepared_vocal_segment(
        &self,
        id: String,
        start_frame: f64,
        samples: Float32Array,
        reference: Float32Array,
    ) -> bool {
        vocal_segment(start_frame, &samples, &reference)
            .is_some_and(|segment| self.inner.lock().push_prepared_vocal_segment(&id, segment))
    }
}
