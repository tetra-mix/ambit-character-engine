#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>

#include "surface.hpp"

#if !__has_feature(objc_arc)
#error "This file needs ARC"
#endif

namespace ace {
namespace {

id<MTLDevice> systemDevice() {
  id<MTLDevice> device = MTLCreateSystemDefaultDevice();
  if (!device) throw GpuError("there is no Metal device");
  return device;
}

sg_environment environmentOf(id<MTLDevice> device) {
  sg_environment e{};
  e.metal.device = (__bridge const void*)device;
  return e;
}

class MetalDevice : public Device {
 public:
  sg_environment environment() const override { return environmentOf(device_); }

  void run(const std::function<void()>& work) override {
    @autoreleasepool {
      work();
    }
  }

  std::vector<uint8_t> read(sg_image image, int width, int height) override {
    const sg_mtl_image_info info = sg_mtl_query_image_info(image);
    id<MTLTexture> texture = (__bridge id<MTLTexture>)info.tex[info.active_slot];
    const NSUInteger row = NSUInteger(width) * 4, size = row * NSUInteger(height);
    id<MTLBuffer> buffer = [device_ newBufferWithLength:size options:MTLResourceStorageModeShared];
    // The same queue as the drawing, so that the copy comes after it.
    id<MTLCommandBuffer> commands = [(__bridge id<MTLCommandQueue>)sg_mtl_command_queue() commandBuffer];
    id<MTLBlitCommandEncoder> blit = [commands blitCommandEncoder];
    [blit copyFromTexture:texture
                     sourceSlice:0
                     sourceLevel:0
                    sourceOrigin:MTLOriginMake(0, 0, 0)
                      sourceSize:MTLSizeMake(NSUInteger(width), NSUInteger(height), 1)
                        toBuffer:buffer
               destinationOffset:0
          destinationBytesPerRow:row
        destinationBytesPerImage:size];
    [blit endEncoding];
    [commands commit];
    [commands waitUntilCompleted];
    if (commands.status != MTLCommandBufferStatusCompleted) throw GpuError("the picture could not be read");
    const uint8_t* bgra = static_cast<const uint8_t*>(buffer.contents);
    std::vector<uint8_t> out(size);
    for (size_t i = 0; i < size; i += 4) {
      out[i] = bgra[i + 2];
      out[i + 1] = bgra[i + 1];
      out[i + 2] = bgra[i];
      out[i + 3] = bgra[i + 3];
    }
    return out;
  }

 private:
  id<MTLDevice> device_ = systemDevice();
};

class MetalLayerSurface : public Surface {
 public:
  MetalLayerSurface(CAMetalLayer* layer, int width, int height) : Surface(width, height), layer_(layer) {
    layer.device = device_;
    layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
    layer.framebufferOnly = YES;
    layer.opaque = NO;
    CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    layer.colorspace = srgb;
    CGColorSpaceRelease(srgb);
  }

  sg_environment environment() const override { return environmentOf(device_); }
  sg_pixel_format colorFormat() const override { return SG_PIXELFORMAT_BGRA8; }

  void run(const std::function<void()>& work) override {
    @autoreleasepool {
      work();
    }
  }

  bool acquire(sg_pass& pass) override {
    if (!color_ || int(color_.width) != width_ || int(color_.height) != height_) {
      color_ = attachment(MTLPixelFormatBGRA8Unorm);
      depth_ = attachment(MTLPixelFormatDepth32Float);
      if (!color_ || !depth_) {
        color_ = depth_ = nil;
        throw GpuError("the buffers of the surface could not be created");
      }
    }
    const CGSize size = CGSizeMake(width_, height_);
    if (!CGSizeEqualToSize(layer_.drawableSize, size)) layer_.drawableSize = size;
    drawable_ = [layer_ nextDrawable];
    if (!drawable_) return false;
    pass.swapchain.width = width_;
    pass.swapchain.height = height_;
    pass.swapchain.sample_count = kSamples;
    pass.swapchain.color_format = SG_PIXELFORMAT_BGRA8;
    pass.swapchain.depth_format = kDepthFormat;
    pass.swapchain.metal.current_drawable = (__bridge const void*)drawable_;
    pass.swapchain.metal.msaa_color_texture = (__bridge const void*)color_;
    pass.swapchain.metal.depth_stencil_texture = (__bridge const void*)depth_;
    return true;
  }

  // sg_commit has already asked for the drawable to be shown.
  void finish(bool) override { drawable_ = nil; }

 private:
  id<MTLTexture> attachment(MTLPixelFormat format) {
    MTLTextureDescriptor* d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:format
                                                                                 width:NSUInteger(width_)
                                                                                height:NSUInteger(height_)
                                                                             mipmapped:NO];
    d.textureType = MTLTextureType2DMultisample;
    d.sampleCount = kSamples;
    d.usage = MTLTextureUsageRenderTarget;
    // Their contents never leave the tiles of an Apple GPU, so they need no memory there. sokol_gfx resolves the color and
    // drops both at the end of the pass.
    d.storageMode = [device_ supportsFamily:MTLGPUFamilyApple1] ? MTLStorageModeMemoryless : MTLStorageModePrivate;
    return [device_ newTextureWithDescriptor:d];
  }

  id<MTLDevice> device_ = systemDevice();
  CAMetalLayer* layer_;
  id<CAMetalDrawable> drawable_ = nil;
  id<MTLTexture> color_ = nil, depth_ = nil;
};

}

std::unique_ptr<Device> makeDevice() { return std::make_unique<MetalDevice>(); }

std::unique_ptr<Surface> makeMetalLayerSurface(void* layer, int width, int height) {
  id object = (__bridge id)layer;
  if (![object isKindOfClass:[CAMetalLayer class]]) throw GpuError("the layer is not a CAMetalLayer");
  return std::make_unique<MetalLayerSurface>((CAMetalLayer*)object, width, height);
}

}
