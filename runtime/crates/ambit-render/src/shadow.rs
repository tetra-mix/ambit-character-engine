//! What characters cast behind them and under them. An outline is drawn small, blurred along and then down. Nothing here is
//! made before the first shadow.

use super::*;
use ambit_core::view::{Ground, Shadow};

const MASK: wgpu::TextureFormat = wgpu::TextureFormat::R8Unorm;
/** A mask has one texel for so many pixels on a side. */
const COARSER: u32 = 2;
/** How far a blur goes, in standard deviations. A little more than in shadow.wgsl. */
const REACH: f32 = 3.0;
/** Nearly black. Shadows on a screen look dirty without some blue. */
const COLOR: [f32; 3] = [0.08, 0.06, 0.13];

/** `Shadow` in shadow.wgsl. */
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Effect {
    area: [f32; 4],
    part: [f32; 4],
    color: [f32; 4],
    step: [f32; 2],
    blur: f32,
    padding: f32,
}

/** An outline on its way to the picture. */
struct Cast {
    /** Which of the views it is of. */
    view: usize,
    /** Where the uniforms of its parts begin. */
    parts: u32,
    along: u32,
    down: u32,
}

/** The shadows of a picture, with the offsets of their uniforms. */
#[derive(Default)]
pub(super) struct Plan {
    casts: Vec<Cast>,
    grounds: Vec<u32>,
}

struct Mask {
    view: wgpu::TextureView,
    group: wgpu::BindGroup,
}

impl Drop for Mask {
    fn drop(&mut self) {
        self.view.texture().destroy();
    }
}

pub(super) struct Shadows {
    textures: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    /** By the number of morph targets. */
    covers: [Option<wgpu::RenderPipeline>; MAX_MORPHS + 1],
    along: wgpu::RenderPipeline,
    cast_on: wgpu::RenderPipeline,
    ground: wgpu::RenderPipeline,
    size: (u32, u32),
    /** The outline that is being blurred, and then what came out for each character. */
    masks: Vec<Mask>,
}

fn is_cast(shadow: &Shadow) -> bool {
    shadow.opacity > 0.0
}

fn push(uniforms: &mut Vec<u8>, bytes: &[u8]) -> u32 {
    let offset = uniforms.len() as u32;
    uniforms.extend(bytes);
    uniforms.resize(uniforms.len().next_multiple_of(UNIFORM_STEP), 0);
    offset
}

fn color(opacity: f32) -> [f32; 4] {
    let [r, g, b] = COLOR.map(|c| c * opacity);
    [r, g, b, opacity]
}

/** From the part of the picture where a view is to all of the picture, moved as its shadow is. */
fn moved(rect: PixelRect, shadow: &Shadow, (width, height): (f32, f32)) -> Mat4 {
    let (w, h) = (rect.w as f32, rect.h as f32);
    let x = (2.0 * (rect.x as f32 + shadow.x) + w) / width - 1.0;
    let y = 1.0 - (2.0 * (rect.y as f32 + shadow.y) + h) / height;
    Mat4::from_translation(Vec3::new(x, y, 0.0)) * Mat4::from_scale(Vec3::new(w / width, h / height, 1.0))
}

type Seen<'a, 'm> = (&'a View<&'m Mesh>, PixelRect, Mat4);

impl Renderer {
    /** Gets everything ready for the shadows, and adds their uniforms to those of the characters. */
    pub(super) fn plan_shadows(&mut self, seen: &[Seen], (width, height): (u32, u32), uniforms: &mut Vec<u8>) -> Plan {
        let mut plan = Plan::default();
        if !seen.iter().any(|(view, ..)| is_cast(&view.shadow) || view.shadow.ground.opacity > 0.0) {
            return plan;
        }
        let mut shadows = self.shadows.take().unwrap_or_else(|| Shadows::new(&self.device, &self.bindings, self.format));
        let size = (width.div_ceil(COARSER), height.div_ceil(COARSER));
        if shadows.size != size {
            shadows.masks.clear();
            shadows.size = size;
        }
        let picture = (width as f32, height as f32);
        for (index, (view, ..)) in seen.iter().enumerate() {
            let shadow = &view.shadow;
            if is_cast(shadow) {
                let place = moved(view.rect, shadow, picture) * view.projection;
                let parts = uniforms.len() as u32;
                for call in view.opaque.iter().chain(&view.blended) {
                    push(uniforms, bytes_of(&uniforms_of(call, &place)));
                    let slots = call.mesh.ranges[call.primitive].slots();
                    shadows.covers[slots].get_or_insert_with(|| {
                        let blend = wgpu::BlendComponent { operation: wgpu::BlendOperation::Max, ..wgpu::BlendComponent::OVER };
                        let blend = wgpu::BlendComponent { dst_factor: wgpu::BlendFactor::One, ..blend };
                        let target = wgpu::ColorTargetState {
                            format: MASK,
                            blend: Some(wgpu::BlendState { color: blend, alpha: blend }),
                            write_mask: wgpu::ColorWrites::ALL,
                        };
                        self.character_pipeline(slots, "covers", target, None, 1)
                    });
                }
                // Only where there can be something of it. That is much less than the picture.
                let reach = REACH * shadow.blur + 2.0 * COARSER as f32;
                let (x, y) = (view.rect.x as f32 + shadow.x, view.rect.y as f32 + shadow.y);
                let (w, h) = (view.rect.w as f32, view.rect.h as f32);
                let part =
                    [(x - reach) / picture.0, (y - reach) / picture.1, (x + w + reach) / picture.0, (y + h + reach) / picture.1]
                        .map(|at| at.clamp(0.0, 1.0));
                let [left, top, right, bottom] = part;
                let whole = Effect {
                    area: [2.0 * left - 1.0, 1.0 - 2.0 * top, 2.0 * right - 1.0, 1.0 - 2.0 * bottom],
                    part,
                    color: color(shadow.opacity),
                    step: [1.0 / size.0 as f32, 0.0],
                    blur: shadow.blur / COARSER as f32,
                    padding: 0.0,
                };
                let along = push(uniforms, bytes_of(&whole));
                let down = push(uniforms, bytes_of(&Effect { step: [0.0, 1.0 / size.1 as f32], ..whole }));
                plan.casts.push(Cast { view: index, parts, along, down });
            }
            let Ground { x, y, w, h, opacity } = shadow.ground;
            if opacity > 0.0 {
                let (across, down) = (|x: f32| 2.0 * x / picture.0 - 1.0, |y: f32| 1.0 - 2.0 * y / picture.1);
                let area = [across(x - w), down(y - h), across(x + w), down(y + h)];
                let effect =
                    Effect { area, part: [0.0, 0.0, 1.0, 1.0], color: color(opacity), step: [0.0; 2], blur: 0.0, padding: 0.0 };
                plan.grounds.push(push(uniforms, bytes_of(&effect)));
            }
        }
        while !plan.casts.is_empty() && shadows.masks.len() <= plan.casts.len() {
            shadows.masks.push(shadows.mask(&self.device));
        }
        self.shadows = Some(shadows);
        plan
    }

    /** Draws and blurs the outlines, before the picture. */
    pub(super) fn draw_masks(&self, encoder: &mut wgpu::CommandEncoder, seen: &[Seen], plan: &Plan) {
        let (Some(shadows), Some((_, group))) = (&self.shadows, &self.uniforms) else { return };
        for (cast, blurred) in plan.casts.iter().zip(shadows.masks.iter().skip(1)) {
            let sharp = &shadows.masks[0];
            let mut pass = onto(encoder, sharp);
            let view = seen[cast.view].0;
            let mut offset = cast.parts;
            for call in view.opaque.iter().chain(&view.blended) {
                if let Some(pipeline) = &shadows.covers[call.mesh.ranges[call.primitive].slots()] {
                    pass.set_pipeline(pipeline);
                    pass.set_bind_group(0, group, &[offset]);
                    self.draw_primitive(&mut pass, call);
                }
                offset += UNIFORM_STEP as u32;
            }
            drop(pass);
            let mut pass = onto(encoder, blurred);
            pass.set_pipeline(&shadows.along);
            pass.set_bind_group(0, group, &[cast.along]);
            pass.set_bind_group(1, &sharp.group, &[]);
            pass.draw(0..4, 0..1);
        }
    }

    pub(super) fn draw_shadows(&self, pass: &mut wgpu::RenderPass, group: &wgpu::BindGroup, plan: &Plan) {
        let Some(shadows) = &self.shadows else { return };
        for (cast, blurred) in plan.casts.iter().zip(shadows.masks.iter().skip(1)) {
            pass.set_pipeline(&shadows.cast_on);
            pass.set_bind_group(0, group, &[cast.down]);
            pass.set_bind_group(1, &blurred.group, &[]);
            pass.draw(0..4, 0..1);
        }
        for &offset in &plan.grounds {
            pass.set_pipeline(&shadows.ground);
            pass.set_bind_group(0, group, &[offset]);
            pass.draw(0..4, 0..1);
        }
    }
}

fn onto<'e>(encoder: &'e mut wgpu::CommandEncoder, mask: &Mask) -> wgpu::RenderPass<'e> {
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: None,
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: &mask.view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
        })],
        depth_stencil_attachment: None,
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

impl Shadows {
    fn new(device: &wgpu::Device, uniforms: &wgpu::BindGroupLayout, format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::include_wgsl!("shadow.wgsl"));
        let entry =
            |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility: wgpu::ShaderStages::FRAGMENT, ty, count: None };
        let textures = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[
                entry(
                    0,
                    wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                ),
                entry(1, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)),
            ],
        });
        // What is outside of the picture is not known, so the edge goes on.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let make = |fragment: &str, format, groups: &[Option<&wgpu::BindGroupLayout>], is_picture: bool| {
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: None,
                bind_group_layouts: groups,
                immediate_size: 0,
            });
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: None,
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("corner"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
                // The pass of the picture has a depth, which shadows neither read nor change.
                depth_stencil: is_picture.then(|| wgpu::DepthStencilState {
                    format: DEPTH,
                    depth_write_enabled: Some(false),
                    depth_compare: Some(wgpu::CompareFunction::Always),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: wgpu::MultisampleState { count: if is_picture { SAMPLES } else { 1 }, ..Default::default() },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(fragment),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: is_picture.then_some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let both = [Some(uniforms), Some(&textures)];
        Self {
            along: make("along", MASK, &both, false),
            cast_on: make("cast_on", format, &both, true),
            ground: make("ground", format, &both[..1], true),
            textures,
            sampler,
            covers: Default::default(),
            size: (0, 0),
            masks: Vec::new(),
        }
    }

    fn mask(&self, device: &wgpu::Device) -> Mask {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: wgpu::Extent3d { width: self.size.0, height: self.size.1, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: MASK,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let view = texture.create_view(&Default::default());
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.textures,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&view) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
            ],
        });
        Mask { view, group }
    }
}
