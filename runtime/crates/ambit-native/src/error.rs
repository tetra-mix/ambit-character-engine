use ambit_core::model::{ErrorKind, ModelError};
use ambit_render::GpuError;

/** The numbers are those of ambit_renderer.h. */
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Status {
    Invalid = 1,
    /** The generation is not the one on show. */
    Stale = 2,
    Unsupported = 3,
    /** The motion cannot start now. */
    Blocked = 4,
    Gpu = 5,
    /** The system has no buffer to draw to right now. */
    NoTarget = 6,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Error {
    pub status: Status,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(status: Status, message: impl Into<String>) -> Self {
        Self { status, message: message.into() }
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(Status::Invalid, message)
    }
    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(Status::Unsupported, message)
    }
    pub fn gpu(message: impl Into<String>) -> Self {
        Self::new(Status::Gpu, message)
    }
    /** Says where it happened. */
    pub fn at(self, place: impl std::fmt::Display) -> Self {
        Self { message: format!("{place}: {}", self.message), ..self }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}

impl From<ModelError> for Error {
    fn from(e: ModelError) -> Self {
        let status = if e.kind == ErrorKind::Unsupported { Status::Unsupported } else { Status::Invalid };
        Self::new(status, e.message)
    }
}

impl From<GpuError> for Error {
    fn from(e: GpuError) -> Self {
        Self::gpu(e.0)
    }
}
