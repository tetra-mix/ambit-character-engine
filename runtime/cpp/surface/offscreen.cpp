#include "surface.hpp"

namespace ace {
namespace {

#if defined(SOKOL_GLCORE)
constexpr sg_pixel_format kColorFormat = SG_PIXELFORMAT_RGBA8;
#else
constexpr sg_pixel_format kColorFormat = SG_PIXELFORMAT_BGRA8;
#endif

class OffscreenSurface : public Surface {
 public:
  OffscreenSurface(int width, int height) : Surface(width, height), device_(makeDevice()) {}

  sg_environment environment() const override { return device_->environment(); }
  sg_pixel_format colorFormat() const override { return kColorFormat; }
  bool makeCurrent() override { return device_->makeCurrent(); }
  void run(const std::function<void()>& work) override { device_->run(work); }
  void teardown() override { release(); }

  bool acquire(sg_pass& pass) override {
    if (madeWidth_ != width_ || madeHeight_ != height_) make();
    pass.attachments = attachments_;
    return true;
  }
  void finish(bool drawn) override { drawn_ = drawn; }

  std::vector<uint8_t> read() override {
    if (!drawn_ || !madeWidth_ || !device_->makeCurrent()) return {};
    return device_->read(resolved_, madeWidth_, madeHeight_);
  }

 private:
  void make() {
    release();
    auto image = [&](sg_pixel_format format, int samples, bool sg_image_usage::*usage) {
      sg_image_desc d{};
      d.usage.*usage = true;
      d.width = width_;
      d.height = height_;
      d.pixel_format = format;
      d.sample_count = samples;
      return sg_make_image(&d);
    };
    auto view = [](sg_image image, sg_image_view_desc sg_view_desc::*kind) {
      sg_view_desc d{};
      (d.*kind).image = image;
      return sg_make_view(&d);
    };
    color_ = image(kColorFormat, kSamples, &sg_image_usage::color_attachment);
    resolved_ = image(kColorFormat, 1, &sg_image_usage::resolve_attachment);
    depth_ = image(kDepthFormat, kSamples, &sg_image_usage::depth_stencil_attachment);
    attachments_.colors[0] = view(color_, &sg_view_desc::color_attachment);
    attachments_.resolves[0] = view(resolved_, &sg_view_desc::resolve_attachment);
    attachments_.depth_stencil = view(depth_, &sg_view_desc::depth_stencil_attachment);
    madeWidth_ = width_;
    madeHeight_ = height_;
  }

  void release() {
    if (madeWidth_) {
      for (sg_view v : {attachments_.colors[0], attachments_.resolves[0], attachments_.depth_stencil}) sg_destroy_view(v);
      for (sg_image i : {color_, resolved_, depth_}) sg_destroy_image(i);
    }
    attachments_ = {};
    madeWidth_ = madeHeight_ = 0;
    drawn_ = false;
  }

  std::unique_ptr<Device> device_;
  sg_image color_{}, resolved_{}, depth_{};
  sg_attachments attachments_{};
  int madeWidth_ = 0, madeHeight_ = 0;
  bool drawn_ = false;
};

}

std::unique_ptr<Surface> makeOffscreenSurface(int width, int height) {
  return std::make_unique<OffscreenSurface>(width, height);
}

}
