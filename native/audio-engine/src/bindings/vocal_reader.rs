use std::sync::Arc;

use anyhow::{ensure, Result as AudioResult};
use ffmpeg_audio::HttpCancelHandle;
use napi::bindgen_prelude::{Float32Array, Result};
use napi_derive::napi;
use parking_lot::Mutex;

use super::IntoNapiResult;
use crate::decoder::vocal_balance::MAX_SEGMENT_FRAMES;
use crate::decoder::vocal_reader::VocalReader;

/// 可在打开远端音源期间取消的独立分离读头
#[napi]
pub struct VocalAnalysisReader {
    source: Arc<str>,
    start: u64,
    cancel: HttpCancelHandle,
    state: Arc<Mutex<Option<VocalReader>>>,
}

#[napi]
impl VocalAnalysisReader {
    /// 建立惰性读头，第一次读取才打开文件或发送网络请求
    /// @param source - 由主进程解析后的本地文件路径或实际 HTTP 地址
    /// @param startFrame - 从音源起点计数的 44100 Hz 帧号
    /// @returns 用于连续预读的可取消会话
    #[napi(constructor)]
    pub fn new(source: String, start_frame: f64) -> Result<Self> {
        if !(0.0..=9_007_199_254_740_991.0).contains(&start_frame) || start_frame.fract() != 0.0 {
            return Err(napi::Error::from_reason("无效的分析起点"));
        }
        Ok(Self {
            source: Arc::from(source),
            start: start_frame as u64,
            cancel: HttpCancelHandle::new(),
            state: Default::default(),
        })
    }

    /// 在后台解码连续的有效帧，不占用播放解码器或主进程线程
    /// @param frameCount - 请求读取的双声道帧数
    /// @returns 44100 Hz 交错双声道浮点样本，到达末尾后为空
    #[napi]
    pub async fn read(&self, frame_count: u32) -> Result<Float32Array> {
        let frames = frame_count as usize;
        if !(1..=MAX_SEGMENT_FRAMES).contains(&frames) {
            return Err(napi::Error::from_reason("无效的分析帧数"));
        }
        let (state, source, start, cancel) = (
            Arc::clone(&self.state),
            Arc::clone(&self.source),
            self.start,
            self.cancel.clone(),
        );
        tokio::task::spawn_blocking(move || -> AudioResult<Vec<f32>> {
            let mut state = state
                .try_lock()
                .ok_or_else(|| anyhow::anyhow!("已有分离读取正在进行"))?;
            ensure!(!cancel.is_cancelled(), "分离读取已取消");
            let reader = match &mut *state {
                Some(reader) => reader,
                None => state.insert(VocalReader::open(&source, start, &cancel)?),
            };
            let output = reader.read(frames, &cancel);
            if output.is_err() {
                state.take();
            }
            output
        })
        .await
        .map_err(|error| napi::Error::from_reason(error.to_string()))?
        .map(Float32Array::new)
        .into_napi()
    }

    /// 读取独立读头已解析的文件时间原点，不等待后台解码
    /// @returns 首个有效采样的容器时间（秒），缺少时间戳时为空
    #[napi(getter)]
    pub fn file_origin(&self) -> Option<f64> {
        self.state.try_lock()?.as_ref()?.file_origin()
    }

    /// 立即中断在途网络请求并释放空闲解码器
    #[napi]
    pub fn cancel(&self) {
        self.cancel.cancel();
        if let Some(mut state) = self.state.try_lock() {
            state.take();
        }
    }
}
