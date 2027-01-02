//! The GPU device and what a picture is drawn to. The app owns the window around it.

use std::rc::Rc;

use ambit_core::model::ModelData;
use ambit_core::view::View;
use ambit_render::{Mesh, Renderer};
use pollster::block_on;

use crate::error::{Error, Result, Status};
use crate::scene::MeshStore;

pub const MAX_SIZE: i32 = 8192;

enum Target {
    /** Without a window. The size is that of the texture, which is made with the first picture. */
    Offscreen(Option<wgpu::Texture>),
    /** With the size it is set up for. */
    Window(wgpu::Surface<'static>, wgpu::PresentMode, (u32, u32)),
}

pub struct Surface {
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    target: Target,
    size: (u32, u32),
}

fn instance(is_for_window: bool) -> wgpu::Instance {
    let mut d = wgpu::InstanceDescriptor::new_without_display_handle();
    // On Windows only Direct3D shows a window with transparency, and wgpu would take Vulkan first where there is a driver.
    // On Linux only Vulkan does: with OpenGL wgpu makes every window opaque.
    let usual = match is_for_window {
        _ if cfg!(windows) => wgpu::Backends::DX12,
        true if cfg!(target_os = "linux") => wgpu::Backends::VULKAN,
        _ => wgpu::Backends::all(),
    };
    // WGPU_BACKEND picks another one, for tests.
    d.backends = wgpu::Backends::from_env().unwrap_or(usual);
    // The way that keeps the transparency.
    d.backend_options.dx12.presentation_system = wgpu::Dx12SwapchainKind::DxgiFromVisual;
    wgpu::Instance::new(d)
}

fn device_for(instance: &wgpu::Instance, surface: Option<&wgpu::Surface>) -> Result<(wgpu::Adapter, wgpu::Device, wgpu::Queue)> {
    // The software renderer of the system stands in when there is no usable GPU.
    let adapter = [false, true]
        .into_iter()
        .find_map(|force_fallback_adapter| {
            let options = wgpu::RequestAdapterOptions {
                // A character is on the screen all day.
                power_preference: wgpu::PowerPreference::LowPower,
                force_fallback_adapter,
                compatible_surface: surface,
                ..Default::default()
            };
            block_on(instance.request_adapter(&options)).ok()
        })
        .ok_or_else(|| Error::gpu("there is no GPU that can draw here"))?;
    let has = adapter.limits();
    let required_limits =
        wgpu::Limits { max_buffer_size: has.max_buffer_size, ..wgpu::Limits::downlevel_webgl2_defaults().using_resolution(has) };
    let descriptor = wgpu::DeviceDescriptor { required_limits, ..Default::default() };
    let (device, queue) = block_on(adapter.request_device(&descriptor)).map_err(|e| Error::gpu(e.to_string()))?;
    Ok((adapter, device, queue))
}

impl Surface {
    pub fn offscreen(width: u32, height: u32) -> Result<Self> {
        let (_, device, queue) = device_for(&instance(false), None)?;
        let format = wgpu::TextureFormat::Rgba8Unorm;
        Ok(Self { device, queue, format, target: Target::Offscreen(None), size: (width, height) })
    }

    /**
     * # Safety
     * The target must be alive for as long as the surface.
     */
    pub unsafe fn window(target: wgpu::SurfaceTargetUnsafe, width: u32, height: u32) -> Result<Self> {
        let instance = instance(true);
        // SAFETY: as the caller promises.
        let surface = unsafe { instance.create_surface_unsafe(target) }.map_err(|e| Error::gpu(e.to_string()))?;
        let (adapter, device, queue) = device_for(&instance, Some(&surface))?;
        let format = wgpu::TextureFormat::Bgra8Unorm;
        let mode = if cfg!(target_os = "linux") {
            let can = surface.get_capabilities(&adapter);
            if !can.alpha_modes.contains(&wgpu::CompositeAlphaMode::PreMultiplied) || !can.formats.contains(&format) {
                return Err(Error::gpu("this GPU cannot show a window with transparency"));
            }
            // With Fifo the app would stand still while nobody sees the window, because Wayland then asks for no pictures.
            let waits_for_nobody = can.present_modes.contains(&wgpu::PresentMode::Mailbox);
            if waits_for_nobody { wgpu::PresentMode::Mailbox } else { wgpu::PresentMode::Fifo }
        } else {
            wgpu::PresentMode::Fifo
        };
        Ok(Self { device, queue, format, target: Target::Window(surface, mode, (0, 0)), size: (width, height) })
    }

    pub fn renderer(&self) -> Renderer {
        Renderer::new(self.device.clone(), self.queue.clone(), self.format)
    }

    /** Takes effect with the next picture. */
    pub fn resize(&mut self, width: u32, height: u32) {
        self.size = (width, height);
    }

    /** Draws and shows a picture. One that failed is not shown. */
    pub fn draw(&mut self, renderer: &mut Renderer, views: &[View<&Mesh>]) -> Result<()> {
        let size = self.size;
        let most = self.device.limits().max_texture_dimension_2d;
        if size.0.max(size.1) > most {
            return Err(Error::gpu(format!("this GPU draws at most {most} pixels on a side")));
        }
        match &mut self.target {
            Target::Offscreen(kept) => {
                let texture = match kept.take() {
                    Some(t) if (t.width(), t.height()) == size => t,
                    _ => self.device.create_texture(&wgpu::TextureDescriptor {
                        label: None,
                        size: wgpu::Extent3d { width: size.0, height: size.1, depth_or_array_layers: 1 },
                        mip_level_count: 1,
                        sample_count: 1,
                        dimension: wgpu::TextureDimension::D2,
                        format: self.format,
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                        view_formats: &[],
                        texture_binding_view_dimension: None,
                    }),
                };
                renderer.draw(&texture.create_view(&Default::default()), size, views)?;
                *kept = Some(texture);
            }
            Target::Window(surface, mode, configured) => {
                let configure = || {
                    let config = wgpu::SurfaceConfiguration {
                        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                        format: self.format,
                        color_space: wgpu::SurfaceColorSpace::Srgb,
                        width: size.0,
                        height: size.1,
                        present_mode: *mode,
                        desired_maximum_frame_latency: 2,
                        alpha_mode: wgpu::CompositeAlphaMode::PreMultiplied,
                        view_formats: Vec::new(),
                    };
                    surface.configure(&self.device, &config);
                    renderer.check()
                };
                if *configured != size {
                    *configured = (0, 0);
                    configure()?;
                    *configured = size;
                }
                let mut next = surface.get_current_texture();
                if let wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost = next {
                    configure()?;
                    next = surface.get_current_texture();
                }
                use wgpu::CurrentSurfaceTexture as Next;
                let texture = match next {
                    Next::Success(t) | Next::Suboptimal(t) => t,
                    Next::Timeout | Next::Occluded | Next::Outdated => {
                        return Err(Error::new(Status::NoTarget, "there is no buffer to draw to right now"));
                    }
                    Next::Lost => return Err(Error::gpu("the surface of the window was lost")),
                    Next::Validation => {
                        renderer.check()?;
                        return Err(Error::gpu("the window gave no buffer to draw to"));
                    }
                };
                renderer.draw(&texture.texture.create_view(&Default::default()), size, views)?;
                self.queue.present(texture);
            }
        }
        Ok(())
    }

    /** The last picture as RGBA with premultiplied alpha, from the top left. None when there is none, and for a window. */
    pub fn read(&self) -> Result<Option<Vec<u8>>> {
        let Target::Offscreen(Some(texture)) = &self.target else { return Ok(None) };
        let row = 4 * texture.width();
        let padded = row.next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: u64::from(padded) * u64::from(texture.height()),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let layout = wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(padded), rows_per_image: None };
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo { buffer: &buffer, layout },
            texture.size(),
        );
        self.queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(wgpu::MapMode::Read, |_| {});
        self.device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| Error::gpu(e.to_string()))?;
        let mapped = buffer.slice(..).get_mapped_range().map_err(|_| Error::gpu("the picture could not be read"))?;
        // By whole rows, which is much faster than byte by byte: an app may read every picture.
        let mut picture = Vec::with_capacity(row as usize * texture.height() as usize);
        for line in mapped.chunks_exact(padded as usize) {
            picture.extend_from_slice(&line[..row as usize]);
        }
        Ok(Some(picture))
    }
}

/** The scene and the surface both use the renderer, never at the same time. */
pub type SharedRenderer = Rc<std::cell::RefCell<Renderer>>;

impl MeshStore for SharedRenderer {
    type Mesh = Mesh;
    fn upload(&self, data: &ModelData) -> Result<Mesh> {
        Ok(self.borrow().upload(data)?)
    }
}
