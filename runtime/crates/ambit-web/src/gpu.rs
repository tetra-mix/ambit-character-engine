use ambit_core::view::View;
use ambit_render::{Mesh, Renderer};
use js_sys::Function;
use wasm_bindgen::prelude::*;
use web_sys::HtmlCanvasElement;

/** The device of one canvas, and what is drawn with it. */
#[wasm_bindgen]
pub struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    /** The config is not in use yet. */
    stale: bool,
    pub(crate) renderer: Renderer,
}

/** A page has one thread. */
struct OneThread<T>(T);
unsafe impl<T> Send for OneThread<T> {}
unsafe impl<T> Sync for OneThread<T> {}

impl OneThread<Function> {
    fn call(&self) {
        let _ = self.0.call0(&JsValue::NULL);
    }
}

fn failed(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl Gpu {
    /** `lost` is called when WebGPU loses the device. WebGL2 tells the canvas instead. */
    pub async fn create(canvas: HtmlCanvasElement, lost: Function) -> Result<Gpu, JsError> {
        let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
        let webgl = cfg!(feature = "webgl");
        descriptor.backends = if webgl { wgpu::Backends::GL } else { wgpu::Backends::BROWSER_WEBGPU };
        let instance = wgpu::Instance::new(descriptor);
        let target = wgpu::SurfaceTarget::Canvas(canvas);
        // The canvas keeps the kind of its first context forever, so WebGPU only takes it once there is a device.
        // WebGL2 has no device without a canvas.
        let mut target = Some(target);
        let mut surface = None;
        if webgl {
            surface = target.take().map(|t| instance.create_surface(t)).transpose().map_err(failed)?;
        }
        let options = wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::LowPower,
            compatible_surface: surface.as_ref(),
            ..Default::default()
        };
        let adapter = instance.request_adapter(&options).await.map_err(failed)?;
        let has = adapter.limits();
        let required_limits = wgpu::Limits {
            max_buffer_size: has.max_buffer_size,
            ..wgpu::Limits::downlevel_webgl2_defaults().using_resolution(has)
        };
        let descriptor = wgpu::DeviceDescriptor { required_limits, ..Default::default() };
        let (device, queue) = adapter.request_device(&descriptor).await.map_err(failed)?;
        let surface = match (surface, target) {
            (Some(surface), _) => surface,
            (None, Some(target)) => instance.create_surface(target).map_err(failed)?,
            (None, None) => unreachable!(),
        };
        let can = surface.get_capabilities(&adapter);
        let format =
            can.formats.iter().copied().find(|f| *f == f.remove_srgb_suffix()).ok_or_else(|| failed("no usable format"))?;
        let premultiplied = wgpu::CompositeAlphaMode::PreMultiplied;
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            color_space: wgpu::SurfaceColorSpace::Srgb,
            width: 0,
            height: 0,
            present_mode: wgpu::PresentMode::Fifo,
            desired_maximum_frame_latency: 2,
            alpha_mode: if can.alpha_modes.contains(&premultiplied) { premultiplied } else { can.alpha_modes[0] },
            view_formats: Vec::new(),
        };
        let lost = OneThread(lost);
        device.set_device_lost_callback(move |_, _| lost.call());
        let renderer = Renderer::new(device.clone(), queue.clone(), format);
        renderer.check().map_err(failed)?;
        Ok(Self { device, queue, surface, config, stale: true, renderer })
    }
}

impl Gpu {
    /** False when the browser has nothing to draw to right now. */
    pub(crate) fn draw(&mut self, (width, height): (u32, u32), views: &[View<&Mesh>]) -> Result<bool, String> {
        let most = self.device.limits().max_texture_dimension_2d;
        let (width, height) = (width.min(most), height.min(most));
        if self.stale || (self.config.width, self.config.height) != (width, height) {
            (self.config.width, self.config.height) = (width, height);
            self.surface.configure(&self.device, &self.config);
            self.stale = false;
        }
        use wgpu::CurrentSurfaceTexture as Next;
        let texture = match self.surface.get_current_texture() {
            Next::Success(t) | Next::Suboptimal(t) => t,
            _ => {
                self.stale = true;
                return Ok(false);
            }
        };
        let view = texture.texture.create_view(&Default::default());
        self.renderer.draw(&view, (width, height), views).map_err(|e| e.0)?;
        self.queue.present(texture);
        Ok(true)
    }
}

impl Drop for Gpu {
    /** Frees the memory now, and not when the page collects its garbage. */
    fn drop(&mut self) {
        self.device.destroy();
    }
}
