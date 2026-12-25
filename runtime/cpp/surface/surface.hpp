#pragma once

#include <sokol_gfx.h>

#include <cstdint>
#include <functional>
#include <memory>
#include <stdexcept>
#include <vector>

namespace ace {

struct GpuError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/** The GPU device and the buffers a picture is drawn to. The app owns the window around it. */
class Surface {
 public:
  static constexpr int kSamples = 4;
  static constexpr sg_pixel_format kDepthFormat = SG_PIXELFORMAT_DEPTH;

  Surface(int width, int height) : width_(width), height_(height) {}
  virtual ~Surface() = default;
  Surface(const Surface&) = delete;
  Surface& operator=(const Surface&) = delete;

  virtual sg_environment environment() const = 0;
  virtual sg_pixel_format colorFormat() const = 0;
  /** For OpenGL. Called before anything that touches the GPU. */
  virtual bool makeCurrent() { return true; }
  /** Called after sg_setup and before sg_shutdown, for buffers that belong to sokol_gfx. */
  virtual void setup() {}
  virtual void teardown() {}

  /** Fills in where to draw. False when there is no buffer right now. Throws GpuError. */
  virtual bool acquire(sg_pass& pass) = 0;
  /** Follows every acquire that gave true. `drawn` is false when the picture failed and must not be shown. */
  virtual void finish(bool drawn) = 0;
  /** Takes effect with the next acquire. */
  void resize(int width, int height) {
    width_ = width;
    height_ = height;
  }
  /** The last picture as RGBA with premultiplied alpha, from the top left. Empty when the surface cannot be read. */
  virtual std::vector<uint8_t> read() { return {}; }

  /** Runs a piece of work with what the system needs around it. */
  virtual void run(const std::function<void()>& work) { work(); }

  int width() const { return width_; }
  int height() const { return height_; }

 protected:
  int width_, height_;
};

/** A GPU without a window. */
class Device {
 public:
  virtual ~Device() = default;
  virtual sg_environment environment() const = 0;
  virtual bool makeCurrent() { return true; }
  /** RGBA from the top left. */
  virtual std::vector<uint8_t> read(sg_image image, int width, int height) = 0;
  virtual void run(const std::function<void()>& work) { work(); }
};

/** Throws GpuError. There is one for each graphics API. */
std::unique_ptr<Device> makeDevice();

std::unique_ptr<Surface> makeOffscreenSurface(int width, int height);
#if defined(SOKOL_METAL)
/** `layer` is a CAMetalLayer. The surface keeps it alive and sets it up. */
std::unique_ptr<Surface> makeMetalLayerSurface(void* layer, int width, int height);
#elif defined(SOKOL_D3D11)
/** `window` is an HWND with WS_EX_NOREDIRECTIONBITMAP. */
std::unique_ptr<Surface> makeWindowSurface(void* window, int width, int height);
#endif

}
