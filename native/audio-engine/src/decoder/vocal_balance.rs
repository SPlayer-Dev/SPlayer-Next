use std::collections::VecDeque;
use std::ops::Range;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::OnceLock;

use parking_lot::Mutex;

use super::buffer::AudioChunk;
use super::vocal_resample::{VocalResampler, WING};

pub(crate) const MODEL_RATE: u32 = 44_100;
pub(crate) const MAX_SEGMENT_FRAMES: usize = MODEL_RATE as usize * 16;
const MAX_SEGMENTS: usize = 4;
const RAMP_SECONDS: f64 = 0.025;

pub(crate) struct VocalSegment {
    pub start: i64,
    pub file_origin: Option<f64>,
    pub vocals: Vec<f32>,
    pub reference: Vec<f32>,
}

impl VocalSegment {
    /// 获取分片末端的开区间帧号
    /// @returns 相对源文件起点的模型帧号
    fn end(&self) -> i64 {
        self.start + (self.vocals.len() / 2) as i64
    }

    /// 读取一帧人声与原曲，末端不足滤波半径时延拓最后一帧
    /// @param index - 分片内的相对帧号
    /// @returns 依次为人声和原曲的左右采样
    pub(super) fn frame(&self, index: usize) -> [f32; 4] {
        let i = index.min(self.vocals.len() / 2 - 1) * 2;
        [
            self.vocals[i],
            self.vocals[i + 1],
            self.reference[i],
            self.reference[i + 1],
        ]
    }
}

#[derive(Default)]
struct Segments {
    queue: VecDeque<VocalSegment>,
    seek_base: f64,
    mixing: bool,
    primary_mix: f32,
    history: [[f32; 4]; WING],
    history_end: Option<i64>,
}

#[derive(Default)]
pub(crate) struct VocalBalance {
    target: AtomicU32,
    decoded_at: OnceLock<f64>,
    file_origin: OnceLock<f64>,
    rendered_frames: AtomicU64,
    segments: Mutex<Segments>,
    resampler: OnceLock<VocalResampler>,
}

impl VocalBalance {
    /// 取得按文件原点校正后的当前解码起点
    /// @param seek_base - 未提供时间戳时使用的定位秒数
    /// @returns 零号输出帧在源文件上的时间
    pub fn source_origin(&self, seek_base: f64) -> f64 {
        match (self.decoded_at.get(), self.file_origin.get()) {
            (Some(pts), Some(origin)) if seek_base > 0.0 => (pts - origin).max(0.0),
            _ => seek_base,
        }
    }

    /// 在首次分片送入 DSP 前准备设备采样率对应的插值表
    /// @param rate - 输出设备采样率
    pub fn prepare(&self, rate: u32) {
        self.resampler.get_or_init(|| VocalResampler::new(rate));
    }

    /// 记录首个解码帧的实际时间戳，避免粗定位或容器预卷导致错位
    /// @param seconds - 解码器首帧在音源时间轴上的秒数
    pub fn set_origin(&self, seconds: f64) {
        let _ = self.decoded_at.set(seconds);
    }

    /// 更新目标偏向，音频线程按设备采样率平滑过渡
    /// @param value - 负值偏向伴奏，正值偏向人声
    pub fn set_target(&self, value: f32) {
        if f32::from_bits(self.target.load(Ordering::Relaxed)) == value {
            return;
        }
        self.target.store(value.to_bits(), Ordering::Relaxed);
        if value == 0.0 {
            let mut state = self.segments.lock();
            if !state.mixing {
                state.queue.clear();
            }
        }
    }

    /// 暂停期间无法完成淡出，仅保留恢复播放时所需的当前分片
    pub fn release_paused_lookahead(&self) {
        let mut state = self.segments.lock();
        let keep = usize::from(state.mixing);
        state.queue.truncate(keep);
    }

    /// 获取已完成混音的源时长，后到分片不能再改变其输出
    /// @param rate - 设备采样率
    /// @returns 相对本次解码起点的秒数
    pub fn rendered_position(&self, rate: u32) -> f64 {
        self.rendered_frames.load(Ordering::Relaxed) as f64 / f64::from(rate)
    }

    /// 安装同一音源上的连续有效区，快速重新启用时沿用已排队的相同分片
    /// @param segment - 以文件绝对帧号标记的双声道人声和原曲参考
    /// @param seek_base - 未提供时间戳的格式所用的解码起点秒数
    /// @param position - 播放中的渲染位置或暂停时的听者位置，单位为秒
    /// @returns 分片被接收时为真
    pub fn push(&self, segment: VocalSegment, seek_base: f64, position: f64) -> bool {
        if let Some(origin) = segment.file_origin {
            let _ = self.file_origin.set(origin);
        }
        let origin = self.source_origin(seek_base);
        let end = segment.end();
        // 暂停时 DSP 已填满输出缓冲，按听者位置接受跨过缓冲边界的分片
        if end as f64 <= (origin + position) * f64::from(MODEL_RATE) {
            return false;
        }
        let mut state = self.segments.lock();
        state.seek_base = seek_base;
        // 队列按时间排列且互不重叠，只需检查第一个尚未结束的分片
        let index = state
            .queue
            .partition_point(|item| item.end() <= segment.start);
        if let Some(item) = state.queue.get(index).filter(|item| item.start < end) {
            return item.start == segment.start && item.end() == end;
        }
        if state.queue.len() == MAX_SEGMENTS {
            return false;
        }
        state.queue.insert(index, segment);
        true
    }

    /// 在公共均衡和变速处理前按源帧混音，并将同一增益应用到 AutoMix 的包络输入
    /// @param chunk - 已应用当前响度增益的播放块与可选 AutoMix 声部
    /// @param source_samples - 此块之前已处理的交错源样本数
    /// @param rate - 播放设备的采样率
    /// @param channels - 播放输出声道数
    /// @param balance - 跨块延续的实际人声偏向
    /// @param auto_mix_range - 当前 AutoMix 立体声窗口内可复用的未淡化人声帧范围
    /// @returns 本块是否需要分离混音的峰值保护
    pub fn mix(
        &self,
        chunk: &mut AudioChunk,
        source_samples: u64,
        rate: u32,
        channels: u16,
        balance: &mut f32,
        auto_mix_range: Option<Range<f64>>,
    ) -> bool {
        let target = f32::from_bits(self.target.load(Ordering::Relaxed));
        if target == 0.0 && *balance == 0.0 {
            return false;
        }
        let offset = source_samples / u64::from(channels);
        let channels = usize::from(channels);
        let end_frame = offset + (chunk.player_samples.len() / channels) as u64;
        self.rendered_frames.store(end_frame, Ordering::Relaxed);
        let ratio = f64::from(MODEL_RATE) / f64::from(rate);
        let step = (1.0 / (RAMP_SECONDS * f64::from(rate))) as f32;
        let mut state = self.segments.lock();
        let base = self.source_origin(state.seek_base) * f64::from(MODEL_RATE);
        let block_end = base + end_frame as f64 * ratio;
        if auto_mix_range.is_none()
            && state
                .queue
                .front()
                .is_none_or(|segment| segment.start as f64 >= block_end)
        {
            *balance = 0.0;
            state.mixing = false;
            if f32::from_bits(self.target.load(Ordering::Relaxed)) == 0.0 {
                state.queue.clear();
            }
            return false;
        }
        let ramp = RAMP_SECONDS * f64::from(MODEL_RATE);
        let mut changed = false;
        for (frame, output) in chunk.player_samples.chunks_exact_mut(channels).enumerate() {
            let position = base + (offset + frame as u64) as f64 * ratio;
            let index = position.floor() as i64;
            while let Some(past) = state.queue.pop_front_if(|item| item.end() <= index) {
                let end = past.vocals.len() / 2;
                state.history = std::array::from_fn(|i| past.frame((end + i).saturating_sub(WING)));
                state.history_end = Some(past.end());
            }
            let relative = position - base;
            let fallback = auto_mix_range.as_ref().map_or(0.0, |range| {
                ((relative - range.start).min(range.end - relative) / ramp).clamp(0.0, 1.0) as f32
            });
            let segment = state.queue.front().filter(|item| item.start <= index);
            let next =
                segment.and_then(|item| state.queue.get(1).filter(|s| s.start == item.end()));
            let coverage = segment.map_or(0.0, |item| {
                if next.is_some() {
                    1.0
                } else {
                    ((item.end() as f64 - position - 1.0) / ramp).clamp(0.0, 1.0) as f32
                }
            });
            let primary_mix = if segment.is_none() {
                0.0
            } else if fallback > 0.0 {
                state.primary_mix + (coverage - state.primary_mix).clamp(-step, step)
            } else if auto_mix_range.is_some() && *balance != 0.0 {
                // 迟到的分片可借声部窗口末端的淡出余量完成交接
                (state.primary_mix + step).min(1.0)
            } else {
                1.0
            };
            let desired = target * coverage.max(fallback);
            *balance += (desired - *balance).clamp(-step, step);
            if *balance == 0.0 || segment.is_none() && fallback == 0.0 {
                state.primary_mix = primary_mix;
                continue;
            }
            changed = true;
            let wet = balance.abs();
            let primary = segment.map_or([0.0; 4], |item| {
                let previous = (state.history_end == Some(item.start)).then_some(&state.history);
                self.resampler
                    .get_or_init(|| VocalResampler::new(rate))
                    .sample(item, previous, next, position)
                    .map(|value| value * chunk.normalization_gain)
            });
            for (channel, original) in output.iter_mut().enumerate() {
                let i = frame * channels + channel;
                let (primary_voice, reference) = match channels {
                    1 => (
                        (primary[0] + primary[1]) * 0.5,
                        (primary[2] + primary[3]) * 0.5,
                    ),
                    _ if channel < 2 => (primary[channel], primary[2 + channel]),
                    _ => (0.0, 0.0),
                };
                let fallback_voice = chunk.stem_samples.as_ref().map_or(0.0, |stems| stems[2][i]);
                let voice = primary_voice * primary_mix + fallback_voice * (1.0 - primary_mix);
                let full = reference * primary_mix + *original * (1.0 - primary_mix);
                let solo = if *balance > 0.0 { voice } else { full - voice };
                *original = *original * (1.0 - wet) + solo * wet;
                if let Some(stems) = &mut chunk.stem_samples {
                    if *balance > 0.0 {
                        stems[0][i] *= 1.0 - wet;
                        stems[1][i] *= 1.0 - wet;
                        stems[2][i] = stems[2][i] * (1.0 - wet) + voice * wet;
                    } else {
                        stems[2][i] *= 1.0 - wet;
                    }
                }
            }
            state.primary_mix = primary_mix;
        }
        state.mixing = *balance != 0.0;
        if *balance == 0.0 && f32::from_bits(self.target.load(Ordering::Relaxed)) == 0.0 {
            state.queue.clear();
        }
        changed
    }
}
