//! 当前平台不提供原生音频采集

use std::sync::{atomic::AtomicBool, Arc};

use super::backend::{BackendError, CaptureBackend, CaptureConfig};

pub fn platform_supported() -> bool {
    false
}

pub fn open_backend(
    _config: &CaptureConfig,
    _cancelled: Arc<AtomicBool>,
) -> Result<Arc<dyn CaptureBackend>, BackendError> {
    Err(BackendError::Unsupported)
}
