//! Draws the views of `ambit_core::view` with wgpu. The host makes the device and gives the texture to draw to, so the
//! same code draws in the browser, in a window and to a picture in memory.

mod shadow;

use std::sync::{Arc, Mutex};

use ambit_core::glam::{Mat3, Mat4, Vec3};
use ambit_core::model::{MAX_MORPHS, ModelData};
use ambit_core::view::{DrawCall, MeshRef, PixelRect, PrimitiveLook, View};
use bytemuck::{Pod, Zeroable, bytes_of, cast_slice};

const SAMPLES: u32 = 4;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
/** What every GPU can step a uniform buffer by. */
const UNIFORM_STEP: usize = 256;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Vertex {
    position: [f32; 3],
    normal: [f32; 3],
    color: [f32; 4],
}

/** How a morph target moves a vertex. */
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Offset {
    position: [f32; 3],
    normal: [f32; 3],
}

/** `Draw` in character.wgsl. */
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Uniforms {
    position: [[f32; 4]; 4],
    normal: [[f32; 4]; 3],
    weights: [f32; 4],
    base: [f32; 4],
    roughness: f32,
    padding: [f32; 3],
}

#[derive(Clone, Debug, PartialEq)]
pub struct GpuError(pub String);

impl std::fmt::Display for GpuError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for GpuError {}

/** Where a primitive is in the buffers of its mesh, in bytes. */
struct Range {
    vertices: u64,
    morphs: Vec<u64>,
    indices: u64,
    count: u32,
}

impl Range {
    /** How many morph targets a picture takes from the primitive. */
    fn slots(&self) -> usize {
        self.morphs.len().min(MAX_MORPHS)
    }
}

/** A model on the GPU. Its memory is freed when the last reference goes. */
pub struct Mesh {
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    ranges: Vec<Range>,
    looks: Vec<PrimitiveLook>,
}

impl Drop for Mesh {
    /** In a browser the memory would otherwise wait for the garbage collector. */
    fn drop(&mut self) {
        self.vertices.destroy();
        self.indices.destroy();
    }
}

impl MeshRef for &Mesh {
    fn looks(&self) -> &[PrimitiveLook] {
        &self.looks
    }
}

/** The buffers of a picture that only live while it is drawn. */
struct Targets {
    size: wgpu::Extent3d,
    color: wgpu::TextureView,
    depth: wgpu::TextureView,
}

impl Drop for Targets {
    fn drop(&mut self) {
        self.color.texture().destroy();
        self.depth.texture().destroy();
    }
}

pub struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    format: wgpu::TextureFormat,
    shader: wgpu::ShaderModule,
    bindings: wgpu::BindGroupLayout,
    layout: wgpu::PipelineLayout,
    /** By the number of morph targets, and whether it blends. */
    pipelines: [[Option<wgpu::RenderPipeline>; 2]; MAX_MORPHS + 1],
    /** What a primitive without a morph target reads instead. One element serves all vertices. */
    zeros: wgpu::Buffer,
    uniforms: Option<(wgpu::Buffer, wgpu::BindGroup)>,
    targets: Option<Targets>,
    /** Made with the first shadow. */
    shadows: Option<shadow::Shadows>,
    error: Arc<Mutex<Option<String>>>,
}

impl Renderer {
    /**
     * `format` is that of the pictures. It must not be an sRGB one: the shader converts by itself, since alpha is blended
     * in sRGB as browsers do.
     */
    pub fn new(device: wgpu::Device, queue: wgpu::Queue, format: wgpu::TextureFormat) -> Self {
        let error = Arc::new(Mutex::new(None));
        let first = error.clone();
        device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
            first.lock().unwrap().get_or_insert_with(|| e.to_string());
        }));
        let shader = device.create_shader_module(wgpu::include_wgsl!("character.wgsl"));
        let bindings = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: true,
                    min_binding_size: wgpu::BufferSize::new(size_of::<Uniforms>() as u64),
                },
                count: None,
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&bindings)],
            immediate_size: 0,
        });
        let zeros = filled(&device, &queue, wgpu::BufferUsages::VERTEX, bytes_of(&Offset::zeroed()));
        Self {
            device,
            queue,
            format,
            shader,
            bindings,
            layout,
            pipelines: Default::default(),
            zeros,
            uniforms: None,
            targets: None,
            shadows: None,
            error,
        }
    }

    /** The first error of the GPU since the last call. In a browser it comes some time after what caused it. */
    pub fn check(&self) -> Result<(), GpuError> {
        self.error.lock().unwrap().take().map_or(Ok(()), |e| Err(GpuError(e)))
    }

    pub fn upload(&self, data: &ModelData) -> Result<Mesh, GpuError> {
        let mut vertices: Vec<u8> = Vec::new();
        let mut indices: Vec<u32> = Vec::new();
        let mut ranges = Vec::new();
        for p in &data.primitives {
            let start = vertices.len() as u64;
            for (i, (position, normal)) in p.position.iter().zip(&p.normal).enumerate() {
                let color = p.color.get(i).copied().unwrap_or([1.0; 4]);
                vertices.extend(bytes_of(&Vertex { position: position.to_array(), normal: normal.to_array(), color }));
            }
            let mut morphs = Vec::new();
            for m in &p.morphs {
                morphs.push(vertices.len() as u64);
                for (position, normal) in m.position.iter().zip(&m.normal) {
                    vertices.extend(bytes_of(&Offset { position: position.to_array(), normal: normal.to_array() }));
                }
            }
            ranges.push(Range { vertices: start, morphs, indices: 4 * indices.len() as u64, count: p.index.len() as u32 });
            indices.extend(&p.index);
        }
        if vertices.len().max(4 * indices.len()) as u64 > self.device.limits().max_buffer_size {
            return Err(GpuError("the model is too large for this GPU".into()));
        }
        let mesh = Mesh {
            vertices: filled(&self.device, &self.queue, wgpu::BufferUsages::VERTEX, &vertices),
            indices: filled(&self.device, &self.queue, wgpu::BufferUsages::INDEX, cast_slice(&indices)),
            ranges,
            looks: data.primitives.iter().map(PrimitiveLook::from).collect(),
        };
        self.check()?;
        Ok(mesh)
    }

    /** Clears the picture and draws the views in it, the last one in front. `target` has the size `width` x `height`. */
    pub fn draw(
        &mut self,
        target: &wgpu::TextureView,
        (width, height): (u32, u32),
        views: &[View<&Mesh>],
    ) -> Result<(), GpuError> {
        let seen: Vec<_> = views.iter().filter_map(|v| visible(v, width as i32, height as i32)).collect();
        let mut uniforms = Vec::new();
        for (view, _, projection) in &seen {
            for call in view.opaque.iter().chain(&view.blended) {
                uniforms.extend(bytes_of(&uniforms_of(call, projection)));
                uniforms.resize(uniforms.len().next_multiple_of(UNIFORM_STEP), 0);
            }
        }
        let plan = self.plan_shadows(&seen, (width, height), &mut uniforms);
        self.reserve(uniforms.len());
        self.resize(wgpu::Extent3d { width, height, depth_or_array_layers: 1 });
        for (view, ..) in &seen {
            for (blend, calls) in [(false, &view.opaque), (true, &view.blended)] {
                for call in calls {
                    self.prepare(call.mesh.ranges[call.primitive].slots(), blend);
                }
            }
        }

        let mut encoder = self.device.create_command_encoder(&Default::default());
        if let Some((buffer, _)) = &self.uniforms {
            self.queue.write_buffer(buffer, 0, &uniforms);
        }
        self.draw_masks(&mut encoder, &seen, &plan);
        let targets = self.targets.as_ref().expect("made above");
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: None,
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &targets.color,
                depth_slice: None,
                resolve_target: Some(target),
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Discard },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &targets.depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.0), store: wgpu::StoreOp::Discard }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        if let Some((_, group)) = &self.uniforms {
            // All of them are behind every character.
            self.draw_shadows(&mut pass, group, &plan);
            let mut offset = 0;
            for (view, r, _) in &seen {
                pass.set_viewport(r.x as f32, r.y as f32, r.w as f32, r.h as f32, 0.0, 1.0);
                for (blend, calls) in [(false, &view.opaque), (true, &view.blended)] {
                    for call in calls {
                        pass.set_bind_group(0, group, &[offset]);
                        if let Some(pipeline) = &self.pipelines[call.mesh.ranges[call.primitive].slots()][usize::from(blend)] {
                            pass.set_pipeline(pipeline);
                            self.draw_primitive(&mut pass, call);
                        }
                        offset += UNIFORM_STEP as u32;
                    }
                }
            }
        }
        drop(pass);
        self.queue.submit([encoder.finish()]);
        self.check()
    }

    fn draw_primitive(&self, pass: &mut wgpu::RenderPass, call: &DrawCall<&Mesh>) {
        let mesh = call.mesh;
        let range = &mesh.ranges[call.primitive];
        pass.set_vertex_buffer(0, mesh.vertices.slice(range.vertices..));
        for (m, &morph) in call.morphs.iter().enumerate() {
            let used = m < range.slots();
            let offsets = if used { mesh.vertices.slice(range.morphs[morph]..) } else { self.zeros.slice(..) };
            pass.set_vertex_buffer(m as u32 + 1, offsets);
        }
        pass.set_index_buffer(mesh.indices.slice(range.indices..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..range.count, 0, 0..1);
    }

    /** Makes room for the uniforms of a picture. */
    fn reserve(&mut self, size: usize) {
        if size == 0 || self.uniforms.as_ref().is_some_and(|(b, _)| b.size() >= size as u64) {
            return;
        }
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: size.next_power_of_two() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let one = wgpu::BufferBinding { buffer: &buffer, offset: 0, size: wgpu::BufferSize::new(size_of::<Uniforms>() as u64) };
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.bindings,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::Buffer(one) }],
        });
        self.uniforms = Some((buffer, group));
    }

    fn resize(&mut self, size: wgpu::Extent3d) {
        if self.targets.as_ref().is_some_and(|t| t.size == size) {
            return;
        }
        // Their contents never leave the tiles of a mobile GPU, so there they need no memory. Browsers do not all know it.
        let transient =
            if cfg!(target_arch = "wasm32") { wgpu::TextureUsages::empty() } else { wgpu::TextureUsages::TRANSIENT_ATTACHMENT };
        let make = |format| {
            let texture = self.device.create_texture(&wgpu::TextureDescriptor {
                label: None,
                size,
                mip_level_count: 1,
                sample_count: SAMPLES,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | transient,
                view_formats: &[],
                texture_binding_view_dimension: None,
            });
            texture.create_view(&Default::default())
        };
        self.targets = Some(Targets { size, color: make(self.format), depth: make(DEPTH) });
    }

    fn prepare(&mut self, morphs: usize, blend: bool) {
        if self.pipelines[morphs][usize::from(blend)].is_some() {
            return;
        }
        let pipeline = self.character_pipeline(
            morphs,
            "fragment",
            wgpu::ColorTargetState {
                format: self.format,
                blend: blend.then_some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            },
            Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(!blend),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            SAMPLES,
        );
        self.pipelines[morphs][usize::from(blend)] = Some(pipeline);
    }

    fn character_pipeline(
        &self,
        morphs: usize,
        fragment: &str,
        target: wgpu::ColorTargetState,
        depth_stencil: Option<wgpu::DepthStencilState>,
        count: u32,
    ) -> wgpu::RenderPipeline {
        let vertex = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x4];
        let offsets = [
            wgpu::vertex_attr_array![3 => Float32x3, 4 => Float32x3],
            wgpu::vertex_attr_array![5 => Float32x3, 6 => Float32x3],
            wgpu::vertex_attr_array![7 => Float32x3, 8 => Float32x3],
            wgpu::vertex_attr_array![9 => Float32x3, 10 => Float32x3],
        ];
        let mut buffers = vec![Some(wgpu::VertexBufferLayout {
            array_stride: size_of::<Vertex>() as u64,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &vertex,
        })];
        buffers.extend(offsets.iter().enumerate().map(|(m, attributes)| {
            let step_mode = if m < morphs { wgpu::VertexStepMode::Vertex } else { wgpu::VertexStepMode::Instance };
            Some(wgpu::VertexBufferLayout { array_stride: size_of::<Offset>() as u64, step_mode, attributes })
        }));
        self.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: None,
            layout: Some(&self.layout),
            vertex: wgpu::VertexState {
                module: &self.shader,
                entry_point: Some("vertex"),
                compilation_options: Default::default(),
                buffers: &buffers,
            },
            // Both sides are drawn. The shader turns the normals of the back.
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil,
            multisample: wgpu::MultisampleState { count, ..Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &self.shader,
                entry_point: Some(fragment),
                compilation_options: Default::default(),
                targets: &[Some(target)],
            }),
            multiview_mask: None,
            cache: None,
        })
    }
}

fn filled(device: &wgpu::Device, queue: &wgpu::Queue, usage: wgpu::BufferUsages, bytes: &[u8]) -> wgpu::Buffer {
    let usage = usage | wgpu::BufferUsages::COPY_DST;
    let size = bytes.len() as u64;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage, mapped_at_creation: false });
    queue.write_buffer(&buffer, 0, bytes);
    buffer
}

fn uniforms_of(call: &DrawCall<&Mesh>, projection: &Mat4) -> Uniforms {
    let normal = Mat3::from_mat4(call.matrix).inverse().transpose();
    Uniforms {
        position: (*projection * call.matrix).to_cols_array_2d(),
        normal: normal.to_cols_array_2d().map(|[x, y, z]| [x, y, z, 0.0]),
        weights: call.weights,
        base: call.base.to_array(),
        roughness: call.roughness,
        padding: [0.0; 3],
    }
}

/**
 * The part of a view that is inside the picture, and the projection for only that part, since not every GPU takes a
 * viewport that reaches out of the picture.
 */
fn visible<'a, 'm>(view: &'a View<&'m Mesh>, width: i32, height: i32) -> Option<(&'a View<&'m Mesh>, PixelRect, Mat4)> {
    let r = view.rect;
    let (x0, y0) = (r.x.max(0), r.y.max(0));
    let (x1, y1) = (r.x.saturating_add(r.w).min(width), r.y.saturating_add(r.h).min(height));
    let seen = PixelRect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if seen.w <= 0 || seen.h <= 0 {
        return None;
    }
    if seen == r {
        return Some((view, r, view.projection));
    }
    let scale = Vec3::new(r.w as f32 / seen.w as f32, r.h as f32 / seen.h as f32, 1.0);
    // The way from the middle of the part to the middle of the whole, in halves of the part.
    let middle = |at: i32, size: i32| at as f32 + size as f32 / 2.0;
    let x = (middle(r.x, r.w) - middle(seen.x, seen.w)) / (seen.w as f32 / 2.0);
    let y = (middle(seen.y, seen.h) - middle(r.y, r.h)) / (seen.h as f32 / 2.0);
    let crop = Mat4::from_translation(Vec3::new(x, y, 0.0)) * Mat4::from_scale(scale);
    Some((view, seen, crop * view.projection))
}
