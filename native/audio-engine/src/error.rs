//! NAPI 边界错误分类。
//!
//! 在 FFmpeg 将输入错误压成 EIO 前保留传输层原因。

use std::io::ErrorKind;

use ffmpeg_audio::AudioError;
use ffmpeg_audio::error::HttpError;
use thiserror::Error;

/// 原生层内部使用的稳定错误类别
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AudioErrorKind {
    NetworkUnreachable,
    NetworkTimeout,
    HttpStatus(u16),
    RangeUnavailable,
    SourceReadFailed,
    SourceNotFound,
    DecodeFailed,
    Device,
    Cancelled,
    Other,
}

/// 附加在 anyhow 错误链中的显式业务分类
#[derive(Error, Debug)]
#[error("audio error kind: {kind:?}")]
struct AudioErrorContext {
    kind: AudioErrorKind,
}

/// 为 anyhow 结果附加稳定业务分类
pub trait AudioResultExt<T> {
    fn with_audio_kind(self, kind: AudioErrorKind) -> anyhow::Result<T>;
}

impl<T> AudioResultExt<T> for anyhow::Result<T> {
    fn with_audio_kind(self, kind: AudioErrorKind) -> anyhow::Result<T> {
        self.map_err(|error| error.context(AudioErrorContext { kind }))
    }
}

impl AudioErrorKind {
    /// 为 NAPI 错误附加稳定标签，保留底层错误链供日志诊断
    pub fn napi_reason(self, message: impl std::fmt::Display) -> String {
        match self {
            Self::HttpStatus(status) => format!("[HttpStatus:{status}] {message}"),
            kind => format!("[{kind:?}] {message}"),
        }
    }

    /// 从显式标记或错误源类型取得稳定分类
    pub fn classify(error: &anyhow::Error) -> Self {
        error
            .downcast_ref::<AudioErrorContext>()
            .map(|context| context.kind)
            .or_else(|| error.chain().find_map(Self::classify_source))
            .unwrap_or(Self::Other)
    }

    fn classify_source(source: &(dyn std::error::Error + 'static)) -> Option<AudioErrorKind> {
        if let Some(context) = source.downcast_ref::<AudioErrorContext>() {
            return Some(context.kind);
        }
        if let Some(error) = source.downcast_ref::<std::io::Error>() {
            return AudioErrorKind::from_io(error);
        }
        if let Some(error) = source.downcast_ref::<AudioError>() {
            return Some(Self::classify_audio_error(error));
        }
        if source.downcast_ref::<cpal::Error>().is_some() {
            return Some(AudioErrorKind::Device);
        }
        None
    }

    fn classify_audio_error(error: &AudioError) -> AudioErrorKind {
        match error {
            AudioError::Http(HttpError::Status(status)) => AudioErrorKind::HttpStatus(*status),
            AudioError::Http(HttpError::Cancelled) => AudioErrorKind::Cancelled,
            AudioError::Http(HttpError::Timeout) => AudioErrorKind::NetworkTimeout,
            AudioError::Http(HttpError::Transport(_)) => AudioErrorKind::NetworkUnreachable,
            AudioError::Http(HttpError::UnsupportedRange | HttpError::InvalidContentRange(_)) => {
                AudioErrorKind::RangeUnavailable
            }
            AudioError::FFmpeg(_, _) | AudioError::FormatMismatch | AudioError::InvalidData(_) => {
                AudioErrorKind::DecodeFailed
            }
            AudioError::Io(error) => {
                AudioErrorKind::from_io(error).unwrap_or(AudioErrorKind::SourceReadFailed)
            }
            AudioError::Eof
            | AudioError::Eagain
            | AudioError::InvalidParameter(_)
            | AudioError::AllocationFailed(_) => AudioErrorKind::Other,
        }
    }

    /// 在当前 ffmpeg_audio 的 Read/Seek 边界识别仍可得到的 HTTP 和 IO 失败
    fn from_io(error: &std::io::Error) -> Option<Self> {
        match error.kind() {
            ErrorKind::NotFound => return Some(Self::SourceNotFound),
            ErrorKind::Interrupted => return Some(Self::Cancelled),
            ErrorKind::TimedOut => return Some(Self::NetworkTimeout),
            ErrorKind::ConnectionRefused
            | ErrorKind::ConnectionReset
            | ErrorKind::ConnectionAborted
            | ErrorKind::NotConnected
            | ErrorKind::AddrNotAvailable => return Some(Self::NetworkUnreachable),
            ErrorKind::BrokenPipe => return Some(Self::DecodeFailed),
            _ => {}
        }
        // 当前锁定的 ffmpeg_audio 把 HttpError 转成 std::io::Error 时只保留了文案
        let text = error.to_string();
        if let Some(status) = text
            .strip_prefix("HTTP error: HTTP error status: ")
            .and_then(|status| status.parse().ok())
        {
            return Some(Self::HttpStatus(status));
        }
        if text == "HTTP error: Server does not support Range requests"
            || text.starts_with("HTTP error: Invalid Content-Range:")
        {
            return Some(Self::RangeUnavailable);
        }
        if text == "HTTP reconnect timeout" {
            return Some(Self::NetworkTimeout);
        }
        if text.starts_with("HTTP error: Transport error:") {
            return Some(Self::NetworkUnreachable);
        }
        None
    }

    /// 按实际输入类型为无法细分的 IO 失败保留恢复范围
    pub fn input_error(error: &std::io::Error, remote: bool) -> Self {
        Self::from_io(error).unwrap_or(if remote {
            Self::NetworkUnreachable
        } else {
            Self::SourceReadFailed
        })
    }
}

#[cfg(test)]
#[path = "tests/error.rs"]
mod tests;
