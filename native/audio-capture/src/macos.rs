//! 系统声音通过私有 Core Audio tap 采集，麦克风使用系统默认输入

use std::ptr::NonNull;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::thread;
use std::time::{Duration, Instant};

use coreaudio::audio_unit::{
    audio_format::LinearPcmFlags,
    macos_helpers::{audio_unit_from_device_id_uninitialized, get_default_device_id},
    render_callback::{data::Interleaved, Args},
    Element, SampleFormat, Scope, StreamFormat,
};
use libloading::Library;
use objc2::{rc::autoreleasepool, AnyThread};
use objc2_core_audio::{
    kAudioDevicePermissionsError as DEVICE_PERMISSIONS, kAudioHardwareBadDeviceError as BAD_DEVICE,
    AudioHardwareCreateAggregateDevice, AudioHardwareDestroyAggregateDevice, AudioObjectID,
    CATapDescription,
};
use objc2_core_foundation::CFDictionary;
use objc2_foundation::{ns_string, NSArray, NSDictionary, NSNumber, NSObject, NSString, NSUUID};
use ringbuf::{traits::*, HeapRb};

use super::backend::{BackendError, CaptureBackend, CaptureConfig, CaptureSink, CaptureSource};

/// 检测系统采集能力，探测本身不会触发授权
pub fn platform_supported() -> bool {
    objc2::available!(macos = 14.2)
}

type CreateTap = unsafe extern "C-unwind" fn(Option<&CATapDescription>, *mut AudioObjectID) -> i32;
type DestroyTap = unsafe extern "C-unwind" fn(AudioObjectID) -> i32;

struct SystemTap {
    tap: AudioObjectID,
    device: AudioObjectID,
    destroy: DestroyTap,
    _framework: Library,
}

impl SystemTap {
    /// 将全系统输出混为单声道，作为仅本进程可见的输入设备
    fn open() -> Result<Self, BackendError> {
        // 运行时取符号，避免旧版 macOS 在加载原生模块时因缺少 tap API 而失败
        unsafe {
            let core_audio =
                Library::new("/System/Library/Frameworks/CoreAudio.framework/CoreAudio")
                    .map_err(|_| BackendError::Unsupported)?;
            let create = *core_audio
                .get::<CreateTap>(b"AudioHardwareCreateProcessTap\0")
                .map_err(|_| BackendError::Unsupported)?;
            let destroy = *core_audio
                .get::<DestroyTap>(b"AudioHardwareDestroyProcessTap\0")
                .map_err(|_| BackendError::Unsupported)?;
            let description = CATapDescription::initMonoGlobalTapButExcludeProcesses(
                CATapDescription::alloc(),
                &NSArray::new(),
            );
            description.setPrivate(true);
            description.setName(ns_string!("SPlayer Music Recognition"));
            let mut tap = 0;
            coreaudio::Error::from_os_status(create(Some(&description), &mut tap))?;
            let mut result = Self {
                tap,
                device: 0,
                destroy,
                _framework: core_audio,
            };
            let uid = description.UUID().UUIDString();
            let sub_tap = NSDictionary::from_slices(&[ns_string!("uid")], &[&*uid]);
            let taps = NSArray::from_slice(&[&*sub_tap]);
            let enabled = NSNumber::new_bool(true);
            let device_uid = NSUUID::UUID().UUIDString();
            let properties = NSDictionary::<NSString, NSObject>::from_slices(
                &[
                    ns_string!("name"),
                    ns_string!("uid"),
                    ns_string!("private"),
                    ns_string!("tapautostart"),
                    ns_string!("taps"),
                ],
                &[
                    ns_string!("SPlayer Music Recognition"),
                    &device_uid,
                    &enabled,
                    &enabled,
                    &taps,
                ],
            );
            let properties: &CFDictionary<NSString, NSObject> = (*properties).as_ref();
            coreaudio::Error::from_os_status(AudioHardwareCreateAggregateDevice(
                properties.as_opaque(),
                NonNull::from(&mut result.device),
            ))?;
            Ok(result)
        }
    }
}

impl Drop for SystemTap {
    /// 先关闭聚合设备，再释放其引用的 tap
    fn drop(&mut self) {
        unsafe {
            if self.device != 0 {
                AudioHardwareDestroyAggregateDevice(self.device);
            }
            (self.destroy)(self.tap);
        }
    }
}

impl From<coreaudio::Error> for BackendError {
    /// 保留 Core Audio 的权限和设备错误，便于界面给出对应提示
    fn from(error: coreaudio::Error) -> Self {
        use coreaudio::error::{AudioError, AudioUnitError};
        match error {
            coreaudio::Error::Unknown(DEVICE_PERMISSIONS)
            | coreaudio::Error::AudioUnit(AudioUnitError::Unauthorized)
            | coreaudio::Error::Audio(AudioError::FilePermission) => Self::PermissionDenied,
            coreaudio::Error::Unknown(BAD_DEVICE) => Self::NoDevice,
            _ => Self::CaptureFailed(error.to_string()),
        }
    }
}

struct MacCapture {
    config: CaptureConfig,
    cancelled: Arc<AtomicBool>,
    worker: thread::Thread,
}

impl CaptureBackend for MacCapture {
    /// 在工作线程打开设备、消费实时回调的数据并推送音量
    fn run(&self, sink: &mut CaptureSink) -> Result<(), BackendError> {
        if self.is_cancelled() {
            return Ok(());
        }
        let microphone = self.config.source == CaptureSource::Microphone;
        let default = get_default_device_id(microphone)
            .filter(|&id| id != 0)
            .ok_or(BackendError::NoDevice)?;
        let tap = if microphone {
            None
        } else {
            Some(autoreleasepool(|_| SystemTap::open())?)
        };
        let device = tap.as_ref().map_or(default, |tap| tap.device);
        let mut unit = audio_unit_from_device_id_uninitialized(device, true)?;
        let rate = unit
            .stream_format(Scope::Input, Element::Input)?
            .sample_rate;
        if !rate.is_finite() || rate < f64::from(super::backend::TARGET_SAMPLE_RATE) {
            return Err(BackendError::CaptureFailed(format!(
                "不支持的设备采样率: {rate}"
            )));
        }
        let format = StreamFormat {
            sample_rate: rate,
            sample_format: SampleFormat::F32,
            flags: LinearPcmFlags::IS_FLOAT | LinearPcmFlags::IS_PACKED,
            channels: 1,
        };
        unit.set_stream_format(format, Scope::Output, Element::Input)?;
        sink.set_sample_rate(rate as u32);
        // 实时回调只向预分配的缓冲区写入，音量计算和 JS 通知都留在工作线程
        let (mut writer, mut reader) = HeapRb::<f32>::new(rate as usize).split();
        let overflow = Arc::new(AtomicBool::new(false));
        let overrun = Arc::clone(&overflow);
        let worker = self.worker.clone();
        unit.set_input_callback(move |args: Args<Interleaved<f32>>| {
            let samples = args.data.buffer;
            if writer.push_slice(samples) < samples.len() {
                overrun.store(true, Ordering::Release);
            }
            worker.unpark();
            Ok(())
        })?;
        unit.initialize()?;
        unit.start()?;
        let mut chunk = [0.0; 2048];
        let deadline =
            Instant::now() + Duration::from_millis(u64::from(self.config.duration_ms) + 1000);
        while !self.is_cancelled() && !sink.ready() {
            if overflow.load(Ordering::Acquire) {
                return Err(BackendError::CaptureFailed("音频采集缓冲区溢出".into()));
            }
            let count = reader.pop_slice(&mut chunk);
            if count > 0 {
                sink.push_mono(&chunk[..count]);
            } else if let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
                thread::park_timeout(remaining);
            } else {
                return Err(BackendError::CaptureFailed(
                    "音频设备未提供足够的采集数据".into(),
                ));
            }
        }
        Ok(())
    }

    /// 唤醒采集线程，即使设备停止回调也可以立即结束
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.worker.unpark();
    }

    /// 读取当前会话的取消状态
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
}

/// 在采集线程创建会话，设备和回调只在实际录音期间持有
pub fn open_backend(
    config: &CaptureConfig,
    cancelled: Arc<AtomicBool>,
) -> Result<Arc<dyn CaptureBackend>, BackendError> {
    Ok(Arc::new(MacCapture {
        config: config.clone(),
        cancelled,
        worker: thread::current(),
    }))
}
