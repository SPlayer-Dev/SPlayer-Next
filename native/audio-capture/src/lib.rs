//! audio-capture：系统声音 / 麦克风采集原生模块
//! 采集在工作线程中进行，PCM 与音量事件经 ThreadsafeFunction 回传主进程

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;

use napi::bindgen_prelude::{Buffer, Function};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::Result;
use napi_derive::napi;

mod backend;
#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(
    not(any(target_os = "windows", target_os = "linux", target_os = "macos")),
    path = "unsupported.rs"
)]
mod platform;

use backend::{CaptureBackend, CaptureConfig, CaptureSink, CaptureSource};

#[napi(object)]
pub struct JsCaptureConfig {
    /// 采集来源："system"（系统声音）| "microphone"
    pub source: String,
    /// 最大采集时长（毫秒）
    pub duration_ms: u32,
}

#[napi(object)]
pub struct JsCaptureEvent {
    /// "level" | "done" | "error"
    pub event_type: String,
    /// 8 kHz 单声道 f32 LE 原始字节（仅 done 事件，cancelled 时为 None）
    pub data: Option<Buffer>,
    /// 当前音量 RMS（level 事件）
    pub level: Option<f64>,
    /// 错误消息（error 事件）
    pub error: Option<String>,
    /// 错误码："unsupported" | "no-device" | "permission-denied" | "capture-failed"
    pub error_code: Option<String>,
}

struct AudioCaptureSessionInner {
    cancelled: Arc<AtomicBool>,
    backend: Arc<Mutex<Option<Arc<dyn CaptureBackend>>>>,
}

/// 一次采集会话
#[napi]
pub struct AudioCaptureSession {
    inner: Arc<AudioCaptureSessionInner>,
}

#[napi]
impl AudioCaptureSession {
    #[napi(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self {
            inner: Arc::new(AudioCaptureSessionInner {
                cancelled: Arc::new(AtomicBool::new(false)),
                backend: Arc::new(Mutex::new(None)),
            }),
        }
    }

    /// 当前平台是否支持本机采集
    #[napi]
    pub fn is_supported(&self) -> bool {
        platform::platform_supported()
    }

    /// 开始采集
    #[napi(ts_args_type = "config: JsCaptureConfig, callback: (event: JsCaptureEvent) => void")]
    pub fn start(
        &self,
        config: JsCaptureConfig,
        callback: Function<JsCaptureEvent, ()>,
    ) -> Result<()> {
        let source = match config.source.as_str() {
            "system" => CaptureSource::System,
            "microphone" => CaptureSource::Microphone,
            other => return Err(napi::Error::from_reason(format!("未知采集来源: {other}"))),
        };
        if !platform::platform_supported() {
            return Err(napi::Error::from_reason("当前平台不支持本机采集"));
        }
        let cfg = CaptureConfig {
            source,
            duration_ms: config.duration_ms.clamp(3_000, 12_000),
        };
        let tsfn = callback.build_threadsafe_function().build()?;
        let emitter: backend::CaptureEmitter = Arc::new(move |event: JsCaptureEvent| {
            tsfn.call(event, ThreadsafeFunctionCallMode::NonBlocking);
        });

        let cancelled = Arc::clone(&self.inner.cancelled);
        let backend = Arc::clone(&self.inner.backend);
        thread::spawn(move || {
            let mut sink = CaptureSink::new(emitter, backend::TARGET_SAMPLE_RATE, cfg.duration_ms);
            #[cfg(target_os = "windows")]
            let _com = match platform::init_com() {
                Ok(guard) => guard,
                Err(e) => {
                    sink.emit_error(e);
                    return;
                }
            };
            match platform::open_backend(&cfg, Arc::clone(&cancelled)) {
                Ok(b) => {
                    if cancelled.load(Ordering::Acquire) {
                        b.cancel();
                    }
                    *backend.lock().unwrap() = Some(Arc::clone(&b));
                    match b.run(&mut sink) {
                        Ok(()) => sink.emit_done(b.is_cancelled()),
                        Err(e) => sink.emit_error(e),
                    }
                    backend.lock().unwrap().take();
                }
                Err(e) => sink.emit_error(e),
            }
        });
        Ok(())
    }

    /// 取消采集（可安全重复调用）
    #[napi]
    pub fn cancel(&self) {
        self.inner.cancelled.store(true, Ordering::Release);
        if let Some(b) = self.inner.backend.lock().unwrap().as_ref() {
            b.cancel();
        }
    }
}
