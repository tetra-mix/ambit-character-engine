#include <d3d11.h>
#include <dcomp.h>
#include <dxgi1_3.h>
#include <wrl/client.h>

#include <string>

#include "surface.hpp"

namespace ace {
namespace {

using Microsoft::WRL::ComPtr;

void check(HRESULT result, const char* what) {
  if (SUCCEEDED(result)) return;
  char code[16];
  std::snprintf(code, sizeof code, "0x%08lX", static_cast<unsigned long>(result));
  throw GpuError(std::string(what) + " (" + code + ")");
}

struct Gpu {
  ComPtr<ID3D11Device> device;
  ComPtr<ID3D11DeviceContext> context;

  Gpu() {
    const D3D_FEATURE_LEVEL level = D3D_FEATURE_LEVEL_11_0;
    HRESULT result = E_FAIL;
    // The software renderer of Windows stands in when there is no usable GPU.
    for (D3D_DRIVER_TYPE type : {D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP}) {
      result = D3D11CreateDevice(nullptr, type, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, &level, 1, D3D11_SDK_VERSION,
                                 &device, nullptr, &context);
      if (SUCCEEDED(result)) return;
    }
    check(result, "Direct3D 11 is not available");
  }

  sg_environment environment() const {
    sg_environment e{};
    e.d3d11.device = device.Get();
    e.d3d11.device_context = context.Get();
    return e;
  }
};

class D3d11Device : public Device {
 public:
  sg_environment environment() const override { return gpu_.environment(); }

  std::vector<uint8_t> read(sg_image image, int width, int height) override {
    auto* texture = static_cast<ID3D11Texture2D*>(const_cast<void*>(sg_d3d11_query_image_info(image).tex2d));
    D3D11_TEXTURE2D_DESC d{};
    texture->GetDesc(&d);
    d.Usage = D3D11_USAGE_STAGING;
    d.BindFlags = 0;
    d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    d.MiscFlags = 0;
    ComPtr<ID3D11Texture2D> copy;
    check(gpu_.device->CreateTexture2D(&d, nullptr, &copy), "the picture could not be read");
    gpu_.context->CopyResource(copy.Get(), texture);
    D3D11_MAPPED_SUBRESOURCE mapped{};
    check(gpu_.context->Map(copy.Get(), 0, D3D11_MAP_READ, 0, &mapped), "the picture could not be read");
    std::vector<uint8_t> out(size_t(width) * size_t(height) * 4);
    for (size_t y = 0; y < size_t(height); y++) {
      const uint8_t* bgra = static_cast<const uint8_t*>(mapped.pData) + y * mapped.RowPitch;
      uint8_t* rgba = out.data() + y * size_t(width) * 4;
      for (size_t x = 0; x < size_t(width) * 4; x += 4) {
        rgba[x] = bgra[x + 2];
        rgba[x + 1] = bgra[x + 1];
        rgba[x + 2] = bgra[x];
        rgba[x + 3] = bgra[x + 3];
      }
    }
    gpu_.context->Unmap(copy.Get(), 0);
    return out;
  }

 private:
  Gpu gpu_;
};

/** A swap chain that DirectComposition blends with what is behind the window. */
class WindowSurface : public Surface {
 public:
  WindowSurface(HWND window, int width, int height) : Surface(width, height) {
    ComPtr<IDXGIDevice> dxgi;
    ComPtr<IDXGIAdapter> adapter;
    ComPtr<IDXGIFactory2> factory;
    check(gpu_.device.As(&dxgi), "DXGI is not available");
    check(dxgi->GetAdapter(&adapter), "DXGI is not available");
    check(adapter->GetParent(IID_PPV_ARGS(&factory)), "DXGI 1.2 is not available");
    DXGI_SWAP_CHAIN_DESC1 d{};
    d.Width = UINT(width);
    d.Height = UINT(height);
    d.Format = kFormat;
    d.SampleDesc.Count = 1;
    d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
    d.BufferCount = 2;
    d.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
    d.AlphaMode = DXGI_ALPHA_MODE_PREMULTIPLIED;
    check(factory->CreateSwapChainForComposition(gpu_.device.Get(), &d, nullptr, &chain_), "the swap chain could not be created");
    check(DCompositionCreateDevice(dxgi.Get(), IID_PPV_ARGS(&composition_)), "DirectComposition is not available");
    check(composition_->CreateTargetForHwnd(window, TRUE, &target_), "the window cannot be composed");
    check(composition_->CreateVisual(&visual_), "the window cannot be composed");
    check(visual_->SetContent(chain_.Get()), "the window cannot be composed");
    check(target_->SetRoot(visual_.Get()), "the window cannot be composed");
    check(composition_->Commit(), "the window cannot be composed");
    chainWidth_ = width;
    chainHeight_ = height;
  }

  sg_environment environment() const override { return gpu_.environment(); }
  sg_pixel_format colorFormat() const override { return SG_PIXELFORMAT_BGRA8; }

  bool acquire(sg_pass& pass) override {
    if (chainWidth_ != width_ || chainHeight_ != height_) {
      // The swap chain can only be resized when nothing refers to its buffers.
      dropViews();
      gpu_.context->OMSetRenderTargets(0, nullptr, nullptr);
      gpu_.context->Flush();
      check(chain_->ResizeBuffers(0, UINT(width_), UINT(height_), DXGI_FORMAT_UNKNOWN, 0), "the swap chain could not be resized");
      chainWidth_ = width_;
      chainHeight_ = height_;
    }
    if (!depthView_) makeViews();
    pass.swapchain.width = width_;
    pass.swapchain.height = height_;
    pass.swapchain.sample_count = kSamples;
    pass.swapchain.color_format = SG_PIXELFORMAT_BGRA8;
    pass.swapchain.depth_format = kDepthFormat;
    pass.swapchain.d3d11.render_view = colorView_.Get();
    pass.swapchain.d3d11.resolve_view = backView_.Get();
    pass.swapchain.d3d11.depth_stencil_view = depthView_.Get();
    return true;
  }

  void finish(bool drawn) override {
    if (drawn) check(chain_->Present(1, 0), "the picture could not be shown");
  }

 private:
  static constexpr DXGI_FORMAT kFormat = DXGI_FORMAT_B8G8R8A8_UNORM;

  void makeViews() {
    // The first buffer always stands for the one that is drawn to next.
    ComPtr<ID3D11Texture2D> back, color, depth;
    check(chain_->GetBuffer(0, IID_PPV_ARGS(&back)), "the swap chain has no buffer");
    check(gpu_.device->CreateRenderTargetView(back.Get(), nullptr, &backView_), "the swap chain has no buffer");
    D3D11_TEXTURE2D_DESC d{};
    d.Width = UINT(width_);
    d.Height = UINT(height_);
    d.MipLevels = d.ArraySize = 1;
    d.SampleDesc.Count = UINT(kSamples);
    d.Format = kFormat;
    d.BindFlags = D3D11_BIND_RENDER_TARGET;
    check(gpu_.device->CreateTexture2D(&d, nullptr, &color), "the buffers of the surface could not be created");
    check(gpu_.device->CreateRenderTargetView(color.Get(), nullptr, &colorView_), "the buffers of the surface could not be created");
    d.Format = DXGI_FORMAT_D32_FLOAT;
    d.BindFlags = D3D11_BIND_DEPTH_STENCIL;
    check(gpu_.device->CreateTexture2D(&d, nullptr, &depth), "the buffers of the surface could not be created");
    check(gpu_.device->CreateDepthStencilView(depth.Get(), nullptr, &depthView_), "the buffers of the surface could not be created");
  }

  void dropViews() {
    backView_.Reset();
    colorView_.Reset();
    depthView_.Reset();
  }

  Gpu gpu_;
  ComPtr<IDXGISwapChain1> chain_;
  ComPtr<IDCompositionDevice> composition_;
  ComPtr<IDCompositionTarget> target_;
  ComPtr<IDCompositionVisual> visual_;
  ComPtr<ID3D11RenderTargetView> backView_, colorView_;
  ComPtr<ID3D11DepthStencilView> depthView_;
  int chainWidth_ = 0, chainHeight_ = 0;
};

}

std::unique_ptr<Device> makeDevice() { return std::make_unique<D3d11Device>(); }

std::unique_ptr<Surface> makeWindowSurface(void* window, int width, int height) {
  return std::make_unique<WindowSurface>(static_cast<HWND>(window), width, height);
}

}
