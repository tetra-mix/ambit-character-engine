#define GL_GLEXT_PROTOTYPES
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GL/gl.h>
#include <GL/glext.h>

#include <cstring>

#include "surface.hpp"

namespace ace {
namespace {

/** OpenGL 4.1 without a window system. */
class GlDevice : public Device {
 public:
  GlDevice() {
    auto platformDisplay =
        reinterpret_cast<PFNEGLGETPLATFORMDISPLAYEXTPROC>(eglGetProcAddress("eglGetPlatformDisplayEXT"));
    if (platformDisplay) display_ = platformDisplay(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, nullptr);
    if (display_ == EGL_NO_DISPLAY) display_ = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (!eglInitialize(display_, nullptr, nullptr)) throw GpuError("EGL could not be started");
    const EGLint config[] = {EGL_SURFACE_TYPE, EGL_DONT_CARE, EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT, EGL_NONE};
    const EGLint context[] = {EGL_CONTEXT_MAJOR_VERSION, 4, EGL_CONTEXT_MINOR_VERSION, 1, EGL_CONTEXT_OPENGL_PROFILE_MASK,
                              EGL_CONTEXT_OPENGL_CORE_PROFILE_BIT, EGL_NONE};
    EGLConfig chosen{};
    EGLint count = 0;
    if (eglBindAPI(EGL_OPENGL_API) && eglChooseConfig(display_, config, &chosen, 1, &count) && count == 1) {
      context_ = eglCreateContext(display_, chosen, EGL_NO_CONTEXT, context);
    }
    if (context_ == EGL_NO_CONTEXT) throw GpuError("OpenGL 4.1 is not available");
  }

  ~GlDevice() override {
    eglMakeCurrent(display_, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    eglDestroyContext(display_, context_);
    // The display stays open. Every surface of the process shares it, and closing it would end their contexts too.
  }

  sg_environment environment() const override { return {}; }

  bool makeCurrent() override {
    return eglGetCurrentContext() == context_ || eglMakeCurrent(display_, EGL_NO_SURFACE, EGL_NO_SURFACE, context_);
  }

  std::vector<uint8_t> read(sg_image image, int width, int height) override {
    const sg_gl_image_info info = sg_gl_query_image_info(image);
    GLuint framebuffer = 0;
    glGenFramebuffers(1, &framebuffer);
    glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, info.tex[info.active_slot], 0);
    const size_t row = size_t(width) * 4;
    std::vector<uint8_t> flipped(row * size_t(height)), out(flipped.size());
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, flipped.data());
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glDeleteFramebuffers(1, &framebuffer);
    sg_reset_state_cache();
    for (size_t y = 0; y < size_t(height); y++) {
      std::memcpy(out.data() + y * row, flipped.data() + (size_t(height) - 1 - y) * row, row);
    }
    return out;
  }

 private:
  EGLDisplay display_ = EGL_NO_DISPLAY;
  EGLContext context_ = EGL_NO_CONTEXT;
};

}

std::unique_ptr<Device> makeDevice() { return std::make_unique<GlDevice>(); }

}
