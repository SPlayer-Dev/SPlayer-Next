use std::time::Duration;

use anyhow::{ensure, Result};
use ffmpeg_audio::{
    AudioError, AudioReader, HttpCancelHandle, ResampleOptions, Resampler, SeekMode,
};

use super::reader::open_source;
use super::vocal_balance::MODEL_RATE;
use super::InputFailure;
use crate::error::AudioResultExt;

/// 顺序复用播放输入协议和重采样器的独立模型读头
pub(crate) struct VocalReader {
    reader: AudioReader,
    converter: Resampler,
    input_failure: InputFailure,
    pending: usize,
    skip: u64,
    eof: bool,
}

impl VocalReader {
    /// 从与连续解码共用相位的实际帧边界预卷，再按模型帧裁到目标位置
    /// @param source - 与播放会话一致的本地路径或 HTTP 地址
    /// @param start - 目标在 44100 Hz 时间轴上的绝对帧号
    /// @param cancel - 该读头独享的网络中断句柄
    /// @returns 可以连续读取双声道浮点 PCM 的分析读头
    pub fn open(source: &str, start: u64, cancel: &HttpCancelHandle) -> Result<Self> {
        ensure!(!cancel.is_cancelled(), "分离读取已取消");
        let (reader, _, input_failure) = open_source(source, cancel.clone())?;
        let seconds = (start / u64::from(MODEL_RATE)).saturating_sub(1);
        let mut state = Self::from_reader(reader, input_failure, start)?;
        if seconds == 0 {
            return Ok(state);
        }
        let origin = super::reader::file_origin_before_seek(&mut state.reader)?;
        let rate = u64::try_from(state.reader.source_info().sample_rate)?;
        if let Some(origin) = origin {
            if state
                .reader
                .seek(origin + Duration::from_secs(seconds), SeekMode::Accurate)
                .is_ok()
            {
                while let Some(frame) = state.reader.receive_frame()? {
                    ensure!(!cancel.is_cancelled(), "分离读取已取消");
                    let Some(time) = frame.pts() else { break };
                    let index =
                        (time.saturating_sub(origin).as_secs_f64() * rate as f64).round() as u64;
                    let numerator = u128::from(index) * u128::from(MODEL_RATE);
                    let output_frame = (numerator / u128::from(rate)) as u64;
                    if output_frame.saturating_add(u64::from(MODEL_RATE / 10)) >= start {
                        break;
                    }
                    // 从同一有理重采样周期开始，预卷吸收压缩预测和滤波历史
                    if numerator.is_multiple_of(u128::from(rate)) {
                        state.converter.process::<f32>(Some(&frame))?;
                        state.skip = start - output_frame;
                        return Ok(state);
                    }
                }
            }
            if let Some(kind) = state.input_failure.lock().take() {
                return Err(anyhow::anyhow!("定位分离音源失败")).with_audio_kind(kind);
            }
        }
        // 无可靠时间戳或没有相同相位的分包边界时，仅在后台从头计帧
        drop(state);
        ensure!(!cancel.is_cancelled(), "分离读取已取消");
        let (reader, _, input_failure) = open_source(source, cancel.clone())?;
        Self::from_reader(reader, input_failure, start)
    }

    /// 让模型输入始终使用双声道浮点采样，并保留跨块裁剪进度
    /// @param reader - 已定位到预卷起点的解码器
    /// @param input_failure - 输入层记录的 HTTP 或本地读取错误
    /// @param skip - 需丢弃的前导模型帧数
    /// @returns 可从有效帧开始读取的解码状态
    fn from_reader(reader: AudioReader, input_failure: InputFailure, skip: u64) -> Result<Self> {
        let converter = reader.build_resampler(
            ResampleOptions::new()
                .sample_rate(MODEL_RATE as i32)
                .channels(2)
                .format::<f32>(),
        )?;
        Ok(Self {
            reader,
            converter,
            input_failure,
            pending: 0,
            skip,
            eof: false,
        })
    }

    /// 从上一块后继续读出所需帧数，文件结尾排空滤波尾音
    /// @param frames - 期望的双声道帧数
    /// @param cancel - 可中断本地预卷与网络输入的句柄
    /// @returns 交错样本，尾段可以短于请求，之后返回空数组
    pub fn read(&mut self, frames: usize, cancel: &HttpCancelHandle) -> Result<Vec<f32>> {
        let mut output = Vec::with_capacity(frames * 2);
        while output.len() < frames * 2 {
            ensure!(!cancel.is_cancelled(), "分离读取已取消");
            let pcm = self.converter.output_as::<f32>();
            let discard = self.skip.min(((pcm.len() - self.pending) / 2) as u64);
            self.skip -= discard;
            self.pending += discard as usize * 2;
            let count = (pcm.len() - self.pending).min(frames * 2 - output.len());
            output.extend_from_slice(&pcm[self.pending..self.pending + count]);
            self.pending += count;
            if output.len() == frames * 2 || self.eof {
                break;
            }
            match self.reader.receive_frame() {
                Ok(Some(frame)) => self.converter.process::<f32>(Some(&frame))?,
                result => {
                    if let Some(kind) = self.input_failure.lock().take() {
                        return Err(anyhow::anyhow!("读取分离音源失败")).with_audio_kind(kind);
                    }
                    match result {
                        Ok(None) | Err(AudioError::Eof) => {
                            self.eof = true;
                            self.converter.process::<f32>(None)?
                        }
                        Err(error) => return Err(error.into()),
                        Ok(Some(_)) => unreachable!(),
                    }
                }
            };
            self.pending = 0;
        }
        ensure!(
            output.iter().all(|sample| sample.is_finite()),
            "分离音源含无效采样"
        );
        Ok(output)
    }
}

#[cfg(test)]
#[path = "tests/vocal_reader.rs"]
mod tests;
