use super::*;
use crate::decoder::vocal_balance::{VocalSegment, MAX_SEGMENT_FRAMES};

/// 提供给主进程分离任务的绝对源时间和实际播放音源
#[napi(object)]
pub struct JsVocalBalancePosition {
    pub generation: f64,
    pub position: f64,
    pub source: String,
}

#[napi]
impl AudioPlayer {
    /// 清除当前模型的前瞻分片，播放中只保留原声过渡所需的短尾
    #[napi]
    pub fn reset_vocal_segments(&self) {
        self.inner.lock().reset_vocal_segments();
    }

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
        if !generation.is_finite()
            || generation < 0.0
            || generation.fract() != 0.0
            || !(0.0..=9_007_199_254_740_991.0).contains(&start_frame)
            || start_frame.fract() != 0.0
            || samples.is_empty()
            || samples.len() > MAX_SEGMENT_FRAMES * 2
            || !samples.len().is_multiple_of(2)
            || samples.iter().any(|sample| !sample.is_finite())
            || reference.len() != samples.len()
            || reference.iter().any(|sample| !sample.is_finite())
        {
            return false;
        }
        let segment = VocalSegment {
            start: start_frame as i64,
            vocals: samples.to_vec(),
            reference: reference.to_vec(),
        };
        self.inner
            .lock()
            .push_vocal_segment(generation as u64, segment)
    }
}
