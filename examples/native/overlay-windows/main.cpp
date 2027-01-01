// Two characters in a transparent window above the desktop. Clicks go through to what is behind, except on the characters.
#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <psapi.h>
#include <shellapi.h>
#include <wtsapi32.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "ambit_renderer.h"

namespace {

// Sizes are for 96 dpi. Everything else counts in physical pixels from the top left of the screen.
constexpr double kSize = 160;           // The frame a character is drawn in.
constexpr double kMargin = 8;           // Around the frames of all characters.
constexpr double kHandleWidth = 0.55, kHandleHeight = 0.70;
constexpr double kDragStart = 6;
constexpr double kLively = 2.0;         // How long the rate stays up after something was done.
constexpr double kLivelyFps = 30, kDragFps = 60;

constexpr UINT kTrayMessage = WM_APP + 1;
constexpr UINT_PTR kMenuTimer = 1;
enum Command : UINT { kWave = 1, kHop, kGlasses, kHide, kQuit, kIdleRate = 100 };

struct Options {
  std::string catalog = AMBIT_CATALOG;
  std::string check;
  double idleFps = 15;
  double measure = 0;
};

struct Character {
  uint64_t actor;
  const wchar_t* name;
  bool glasses;
  RECT frame{};
  HWND handle = nullptr;
};

anr_str str(const char* s) { return {s, std::strlen(s)}; }

std::string lastError() {
  size_t size = 0;
  anr_get_error(nullptr, 0, &size);
  std::string s(size, '\0');
  anr_get_error(s.data(), size, &size);
  s.pop_back();
  return s;
}

void must(int32_t status, const char* what) {
  if (status == ANR_OK) return;
  std::fprintf(stderr, "%s: %s\n", what, lastError().c_str());
  std::exit(1);
}

double seconds() {
  static const double frequency = [] {
    LARGE_INTEGER f;
    QueryPerformanceFrequency(&f);
    return double(f.QuadPart);
  }();
  LARGE_INTEGER now;
  QueryPerformanceCounter(&now);
  return double(now.QuadPart) / frequency;
}

double cpuSeconds() {
  FILETIME created, exited, kernel, user;
  GetProcessTimes(GetCurrentProcess(), &created, &exited, &kernel, &user);
  auto s = [](FILETIME t) { return double((uint64_t(t.dwHighDateTime) << 32) | t.dwLowDateTime) * 1e-7; };
  return s(kernel) + s(user);
}

double privateMiB() {
  PROCESS_MEMORY_COUNTERS_EX m{};
  GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&m), sizeof m);
  return double(m.PrivateUsage) / 1048576.0;
}

int width(const RECT& r) { return int(r.right - r.left); }
int height(const RECT& r) { return int(r.bottom - r.top); }
POINT middle(const RECT& r) { return {(r.left + r.right) / 2, (r.top + r.bottom) / 2}; }

RECT workArea() {
  RECT r;
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &r, 0);
  return r;
}

RECT moved(const RECT& r, LONG x, LONG y) {
  const RECT area = workArea();
  const LONG left = std::clamp(x, area.left, std::max(area.left, area.right - width(r)));
  const LONG top = std::clamp(y, area.top, std::max(area.top, area.bottom - height(r)));
  return {left, top, left + width(r), top + height(r)};
}

class Stage {
 public:
  explicit Stage(Options options) : options_(std::move(options)) {
    makeClass(L"AmbitStage", stageProc);
    makeClass(L"AmbitHandle", handleProc);
    // The system puts nothing of its own behind the picture, and takes the window out of the search for what a click hits.
    window_ = CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                              L"AmbitStage", L"Ambit", WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), this);
    if (!window_) fail("the window could not be created");
    for (Character& c : characters_) {
      c.handle = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, L"AmbitHandle", c.name, WS_POPUP,
                                 0, 0, 1, 1, window_, nullptr, GetModuleHandleW(nullptr), this);
      if (!c.handle) fail("the window could not be created");
      // Too faint to see, but a window that cannot be seen at all takes no clicks.
      SetLayeredWindowAttributes(c.handle, 0, 1, LWA_ALPHA);
    }
    timer_ = CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
    if (!timer_) timer_ = CreateWaitableTimerW(nullptr, FALSE, nullptr);
    layOut(true);
    open();
    makeTrayIcon();
    WTSRegisterSessionNotification(window_, NOTIFY_FOR_THIS_SESSION);
    display_ = RegisterPowerSettingNotification(window_, &GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_WINDOW_HANDLE);
    updateVisibility();
  }

  ~Stage() {
    Shell_NotifyIconW(NIM_DELETE, &tray_);
    if (display_) UnregisterPowerSettingNotification(display_);
    WTSUnRegisterSessionNotification(window_);
    close();
    for (Character& c : characters_) DestroyWindow(c.handle);
    DestroyWindow(window_);
    CloseHandle(timer_);
  }

  /** Handles messages and draws until the time is over. False when the app is to end. */
  bool run(double duration = INFINITY) {
    const double end = seconds() + duration;
    while (!quit_ && seconds() < end) {
      const DWORD wait = std::isinf(duration) ? INFINITE : DWORD(std::max(0.0, std::ceil((end - seconds()) * 1000)));
      if (MsgWaitForMultipleObjectsEx(1, &timer_, wait, QS_ALLINPUT, MWMO_INPUTAVAILABLE) == WAIT_OBJECT_0) tick();
      MSG m;
      while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
        if (m.message == WM_QUIT) quit_ = true;
        TranslateMessage(&m);
        DispatchMessageW(&m);
      }
    }
    return !quit_;
  }

  int measure();
  int check();

 private:
  [[noreturn]] static void fail(const char* what) {
    std::fprintf(stderr, "%s (%lu)\n", what, GetLastError());
    std::exit(1);
  }

  static void makeClass(const wchar_t* name, WNDPROC proc) {
    WNDCLASSEXW c{sizeof c};
    c.lpfnWndProc = proc;
    c.hInstance = GetModuleHandleW(nullptr);
    c.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    c.hbrBackground = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
    c.lpszClassName = name;
    if (!RegisterClassExW(&c)) fail("the window class could not be registered");
  }

  // ---- The renderer ----

  void open() {
    const RECT r = stageFrame();
    must(anr_surface_window(window_, width(r), height(r), &surface_), "surface");
    must(anr_create(surface_, str(options_.catalog.c_str()), &ctx_), "catalog");
    generation_++;
    for (size_t i = 0; i < characters_.size(); i++) {
      must(anr_load(ctx_, characters_[i].actor, generation_, str("soft-boy")), "character");
      if (characters_[i].glasses) wear(i, true);
    }
  }

  void close() {
    anr_destroy(&ctx_);
    anr_surface_destroy(&surface_);
  }

  void apply(size_t index, uint32_t kind, const char* key, const char* slot) {
    const int32_t status = anr_apply(ctx_, characters_[index].actor, generation_, kind, str(key), str(slot));
    if (status != ANR_OK && status != ANR_BLOCKED) std::fprintf(stderr, "%s\n", lastError().c_str());
    beLively();
  }

  void wear(size_t index, bool glasses) {
    characters_[index].glasses = glasses;
    if (glasses) apply(index, ANR_EQUIP, "glasses", "");
    else apply(index, ANR_REMOVE, "", "eyewear");
  }

  void press(size_t index) {
    presses_++;
    apply(index, ANR_PLAY, "Wave", "");
  }

  // ---- Where things are ----

  int pixels(double size) const { return int(std::lround(size * GetDpiForWindow(window_) / 96.0)); }

  /** Gives the frames the size for the scale of the screen, and keeps them on it. */
  void layOut(bool first) {
    const RECT area = workArea();
    const int size = pixels(kSize);
    for (size_t i = 0; i < characters_.size(); i++) {
      RECT& f = characters_[i].frame;
      LONG x = f.left, y = f.top;
      if (first) {
        x = area.right - LONG(std::lround(double(i + 1) * size * 1.05)) - pixels(24);
        y = area.bottom - size - pixels(12);
      }
      f = moved({0, 0, size, size}, x, y);
    }
    place();
  }

  RECT stageFrame() const {
    // While something is dragged, the window covers the screen, so that it need not change its size with every move.
    if (dragging_) return workArea();
    RECT all = characters_[0].frame;
    for (const Character& c : characters_) UnionRect(&all, &all, &c.frame);
    InflateRect(&all, pixels(kMargin), pixels(kMargin));
    return all;
  }

  void place() {
    const RECT r = stageFrame();
    SetWindowPos(window_, nullptr, r.left, r.top, width(r), height(r), SWP_NOZORDER | SWP_NOACTIVATE);
    if (surface_) must(anr_surface_resize(surface_, width(r), height(r)), "resize");
    for (const Character& c : characters_) {
      RECT h = c.frame;
      InflateRect(&h, -int(width(h) * (1 - kHandleWidth) / 2), -int(height(h) * (1 - kHandleHeight) / 2));
      SetWindowPos(c.handle, nullptr, h.left, h.top, width(h), height(h), SWP_NOZORDER | SWP_NOACTIVATE);
    }
  }

  void follow(size_t index, POINT now) {
    const LONG dx = now.x - mouse_.x, dy = now.y - mouse_.y;
    if (dragging_ || std::hypot(dx, dy) >= pixels(kDragStart)) drag(index, origin_.x + dx, origin_.y + dy);
  }

  void drag(size_t index, LONG x, LONG y) {
    const RECT f = moved(characters_[index].frame, x, y);
    // Another character is in the way: stay at the last free place.
    for (size_t i = 0; i < characters_.size(); i++) {
      RECT both;
      if (i != index && IntersectRect(&both, &f, &characters_[i].frame)) return;
    }
    characters_[index].frame = f;
    dragging_ = true;
    place();
    updateRate();
  }

  void endDrag() {
    dragging_ = false;
    place();
    tick();
    beLively();
  }

  // ---- When to draw ----

  bool hidden() const { return hiddenByUser_ || suspended_ || locked_ || displayOff_; }

  void updateVisibility() {
    if (hidden()) {
      CancelWaitableTimer(timer_);
      fps_ = last_ = 0;
      for (Character& c : characters_) ShowWindow(c.handle, SW_HIDE);
      ShowWindow(window_, SW_HIDE);
      return;
    }
    ShowWindow(window_, SW_SHOWNOACTIVATE);
    for (Character& c : characters_) ShowWindow(c.handle, SW_SHOWNOACTIVATE);
    beLively();
    tick();
  }

  void beLively() {
    livelyUntil_ = seconds() + kLively;
    updateRate();
  }

  void updateRate() {
    if (hidden() || !ctx_) return;
    const double fps = dragging_ ? kDragFps : seconds() < livelyUntil_ ? std::max(kLivelyFps, options_.idleFps) : options_.idleFps;
    if (fps == fps_) return;
    fps_ = fps;
    LARGE_INTEGER due;
    due.QuadPart = -LONGLONG(1e7 / fps);
    SetWaitableTimer(timer_, &due, LONG(std::lround(1000 / fps)), nullptr, nullptr, FALSE);
  }

  void tick() {
    if (hidden()) return;
    const double now = seconds();
    const double dt = last_ > 0 ? now - last_ : 0;
    const RECT stage = stageFrame();
    std::vector<anr_placement> placements;
    for (const Character& c : characters_) {
      placements.push_back({c.actor, generation_, int32_t(c.frame.left - stage.left), int32_t(c.frame.top - stage.top), width(c.frame), height(c.frame)});
    }
    const int32_t status = anr_frame(ctx_, placements.data(), placements.size(), dt);
    last_ = now;
    if (status == ANR_OK) {
      drawn_++;
      failures_ = 0;
      if (dt > 0) intervals_.push_back(dt * 1000);
    } else if (status == ANR_GPU_ERROR && ++failures_ < 3) {
      // A new driver or a sleep can take the GPU away. Everything on it has to be made again.
      std::fprintf(stderr, "frame: %s\n", lastError().c_str());
      reopen();
    } else if (status != ANR_NO_TARGET) {
      must(status, "frame");
    }
    if (now >= livelyUntil_) updateRate();
  }

  void reopen() {
    close();
    open();
  }

  // ---- What the user does ----

  void makeTrayIcon() {
    tray_.hWnd = window_;
    tray_.uID = 1;
    tray_.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    tray_.uCallbackMessage = kTrayMessage;
    tray_.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    wcscpy_s(tray_.szTip, L"Ambit");
    Shell_NotifyIconW(NIM_ADD, &tray_);
  }

  UINT showMenu(HMENU menu) {
    POINT p;
    GetCursorPos(&p);
    // Without this the menu does not close when something else is clicked.
    SetForegroundWindow(window_);
    // The menu has a message loop of its own, which only knows this kind of timer.
    SetTimer(window_, kMenuTimer, UINT(1000 / kLivelyFps), nullptr);
    const UINT chosen = UINT(TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, p.x, p.y, 0, window_, nullptr));
    KillTimer(window_, kMenuTimer);
    DestroyMenu(menu);
    return chosen;
  }

  void characterMenu(size_t index) {
    HMENU menu = CreatePopupMenu();
    AppendMenuW(menu, MF_STRING, kWave, L"手をふる");
    AppendMenuW(menu, MF_STRING, kHop, L"とびはねる");
    AppendMenuW(menu, characters_[index].glasses ? MF_CHECKED : MF_STRING, kGlasses, L"メガネ");
    switch (showMenu(menu)) {
      case kWave: press(index); break;
      case kHop: apply(index, ANR_PLAY, "LittleHop", ""); break;
      case kGlasses: wear(index, !characters_[index].glasses); break;
    }
  }

  void trayMenu() {
    HMENU menu = CreatePopupMenu();
    for (UINT fps : {5u, 15u, 30u}) {
      const std::wstring text = L"待機中は " + std::to_wstring(fps) + L" fps";
      AppendMenuW(menu, options_.idleFps == fps ? MF_CHECKED : MF_STRING, kIdleRate + fps, text.c_str());
    }
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, hiddenByUser_ ? MF_CHECKED : MF_STRING, kHide, L"かくす");
    AppendMenuW(menu, MF_STRING, kQuit, L"終了");
    const UINT chosen = showMenu(menu);
    if (chosen == kQuit) quit_ = true;
    if (chosen > kIdleRate) options_.idleFps = chosen - kIdleRate;
    if (chosen == kHide) hiddenByUser_ = !hiddenByUser_;
    if (chosen == kHide) updateVisibility();
    else updateRate();
  }

  static Stage* self(HWND window, UINT message, LPARAM l) {
    if (message == WM_NCCREATE) {
      SetWindowLongPtrW(window, GWLP_USERDATA, LONG_PTR(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams));
    }
    return reinterpret_cast<Stage*>(GetWindowLongPtrW(window, GWLP_USERDATA));
  }

  static LRESULT CALLBACK stageProc(HWND window, UINT message, WPARAM w, LPARAM l) {
    if (Stage* s = self(window, message, l); s && s->onStage(message, w, l)) return 0;
    return DefWindowProcW(window, message, w, l);
  }

  bool onStage(UINT message, WPARAM w, LPARAM l) {
    switch (message) {
      case kTrayMessage:
        if (l == WM_RBUTTONUP || l == WM_LBUTTONUP) trayMenu();
        return true;
      case WM_TIMER:
        tick();
        return true;
      case WM_DPICHANGED:
      case WM_DISPLAYCHANGE:
        if (ctx_) layOut(false);
        return true;
      case WM_WTSSESSION_CHANGE:
        if (w == WTS_SESSION_LOCK) locked_ = true;
        else if (w == WTS_SESSION_UNLOCK) locked_ = false;
        else return false;
        updateVisibility();
        return true;
      case WM_POWERBROADCAST:
        if (w == PBT_APMSUSPEND) suspended_ = true;
        else if (w == PBT_APMRESUMEAUTOMATIC) suspended_ = false;
        else if (w == PBT_POWERSETTINGCHANGE) {
          const auto* setting = reinterpret_cast<const POWERBROADCAST_SETTING*>(l);
          if (!IsEqualGUID(setting->PowerSetting, GUID_CONSOLE_DISPLAY_STATE)) return false;
          DWORD state;
          std::memcpy(&state, setting->Data, sizeof state);
          displayOff_ = state == 0;
        } else return false;
        updateVisibility();
        return true;
    }
    return false;
  }

  static LRESULT CALLBACK handleProc(HWND window, UINT message, WPARAM w, LPARAM l) {
    if (Stage* s = self(window, message, l)) {
      for (size_t i = 0; i < s->characters_.size(); i++) {
        if (s->characters_[i].handle == window && s->onHandle(i, message)) return 0;
      }
    }
    if (message == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
    return DefWindowProcW(window, message, w, l);
  }

  bool onHandle(size_t index, UINT message) {
    // Where the mouse was when it happened. By now it may be further along.
    const DWORD at = GetMessagePos();
    const POINT now{GET_X_LPARAM(at), GET_Y_LPARAM(at)};
    const RECT& f = characters_[index].frame;
    switch (message) {
      case WM_LBUTTONDOWN:
        SetCapture(characters_[index].handle);
        pressed_ = true;
        mouse_ = now;
        origin_ = {f.left, f.top};
        return true;
      case WM_MOUSEMOVE:
        if (pressed_) follow(index, now);
        return true;
      case WM_LBUTTONUP:
        if (!pressed_) return true;
        // The button may come up further along than the last move.
        follow(index, now);
        pressed_ = false;
        if (!dragging_) press(index);
        ReleaseCapture();
        return true;
      case WM_CAPTURECHANGED:
        // Also when something else took the mouse away.
        pressed_ = false;
        if (dragging_) endDrag();
        return true;
      case WM_RBUTTONUP:
        characterMenu(index);
        return true;
    }
    return false;
  }

  Options options_;
  HWND window_ = nullptr;
  std::vector<Character> characters_{{1, L"ミモ", false}, {2, L"ポポ", true}};
  anr_surface* surface_ = nullptr;
  anr_ctx* ctx_ = nullptr;
  uint64_t generation_ = 0;
  HANDLE timer_ = nullptr;
  HPOWERNOTIFY display_ = nullptr;
  NOTIFYICONDATAW tray_{sizeof(NOTIFYICONDATAW)};
  bool hiddenByUser_ = false, suspended_ = false, locked_ = false, displayOff_ = false;
  bool pressed_ = false, dragging_ = false, quit_ = false;
  POINT mouse_{}, origin_{};
  double fps_ = 0, last_ = 0, livelyUntil_ = 0;
  std::vector<double> intervals_;
  int drawn_ = 0, failures_ = 0, presses_ = 0;
};

// ---- Measuring ----

int Stage::measure() {
  if (!run(kLively + 1)) return 1;
  intervals_.clear();
  drawn_ = 0;
  const double cpu = cpuSeconds(), start = seconds();
  if (!run(options_.measure)) return 1;
  const double share = (cpuSeconds() - cpu) / (seconds() - start);
  std::sort(intervals_.begin(), intervals_.end());
  const double p95 = intervals_.empty() ? 0 : intervals_[size_t(double(intervals_.size() - 1) * 0.95)];
  std::printf("{\"idleFps\": %g, \"seconds\": %g, \"drawn\": %d, \"cpuPercent\": %.2f, \"memoryMiB\": %.1f, \"intervalP95Ms\": %.1f, \"dpi\": %u}\n",
              options_.idleFps, options_.measure, drawn_, share * 100, privateMiB(), p95, GetDpiForWindow(window_));
  return drawn_ > 0 ? 0 : 1;
}

// ---- Checking what the system shows, and where real clicks land ----

constexpr int kBackdrop[] = {40, 160, 90};
int backdropClicks = 0;

LRESULT CALLBACK backdropProc(HWND window, UINT message, WPARAM w, LPARAM l) {
  if (message == WM_LBUTTONDOWN) backdropClicks++;
  if (message == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
  return DefWindowProcW(window, message, w, l);
}

/** Covers the work area behind the characters with one color. Make it before the stage. */
HWND makeBackdrop() {
  WNDCLASSEXW c{sizeof c};
  c.lpfnWndProc = backdropProc;
  c.hInstance = GetModuleHandleW(nullptr);
  c.hbrBackground = CreateSolidBrush(RGB(kBackdrop[0], kBackdrop[1], kBackdrop[2]));
  c.lpszClassName = L"AmbitBackdrop";
  RegisterClassExW(&c);
  const RECT r = workArea();
  HWND window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, c.lpszClassName, L"", WS_POPUP, r.left, r.top,
                                width(r), height(r), nullptr, nullptr, c.hInstance, nullptr);
  ShowWindow(window, SW_SHOWNOACTIVATE);
  UpdateWindow(window);
  return window;
}

/** What the screen shows, as BGRX from the top left. */
struct Picture {
  RECT area;
  std::vector<uint8_t> pixels;

  explicit Picture(const RECT& r) : area(r), pixels(size_t(width(r)) * size_t(height(r)) * 4) {
    HDC screen = GetDC(nullptr);
    HDC memory = CreateCompatibleDC(screen);
    HBITMAP bitmap = CreateCompatibleBitmap(screen, width(r), height(r));
    HGDIOBJ old = SelectObject(memory, bitmap);
    BitBlt(memory, 0, 0, width(r), height(r), screen, r.left, r.top, SRCCOPY | CAPTUREBLT);
    SelectObject(memory, old);
    BITMAPINFO info = header();
    GetDIBits(memory, bitmap, 0, UINT(height(r)), pixels.data(), &info, DIB_RGB_COLORS);
    DeleteObject(bitmap);
    DeleteDC(memory);
    ReleaseDC(nullptr, screen);
  }

  BITMAPINFO header() const {
    BITMAPINFO i{};
    i.bmiHeader = {sizeof(BITMAPINFOHEADER), width(area), -height(area), 1, 32, BI_RGB, 0, 0, 0, 0, 0};
    return i;
  }

  bool isBackdrop(size_t at) const {
    for (size_t i = 0; i < 3; i++) {
      if (std::abs(int(pixels[at * 4 + i]) - kBackdrop[2 - i]) > 3) return false;
    }
    return true;
  }

  /** The share of a part of the screen where something is in front of the backdrop. */
  double covered(const RECT& part) const {
    int count = 0;
    for (LONG y = part.top; y < part.bottom; y++) {
      for (LONG x = part.left; x < part.right; x++) count += !isBackdrop(size_t(y - area.top) * size_t(width(area)) + size_t(x - area.left));
    }
    return double(count) / (width(part) * height(part));
  }

  void save(const std::string& path) const {
    BITMAPFILEHEADER file{0x4D42, DWORD(54 + pixels.size()), 0, 0, 54};
    const BITMAPINFO info = header();
    FILE* f = nullptr;
    if (fopen_s(&f, path.c_str(), "wb") != 0) return;
    std::fwrite(&file, sizeof file, 1, f);
    std::fwrite(&info.bmiHeader, sizeof info.bmiHeader, 1, f);
    std::fwrite(pixels.data(), 1, pixels.size(), f);
    std::fclose(f);
  }
};

void mouse(DWORD what) {
  INPUT i{};
  i.type = INPUT_MOUSE;
  i.mi.dwFlags = what;
  SendInput(1, &i, sizeof i);
}

int Stage::check() {
  int failed = 0;
  auto expect = [&](bool ok, const char* what, double value) {
    std::printf("%s %s (%g)\n", ok ? "ok  " : "FAIL", what, value);
    if (!ok) failed++;
  };
  auto look = [&] {
    DwmFlush();
    DwmFlush();
    return Picture(workArea());
  };
  auto corner = [](const RECT& f) { return RECT{f.left, f.top, f.left + width(f) / 12, f.top + height(f) / 12}; };
  auto click = [&](POINT p) {
    SetCursorPos(p.x, p.y);
    run(0.1);
    mouse(MOUSEEVENTF_LEFTDOWN);
    run(0.1);
    mouse(MOUSEEVENTF_LEFTUP);
    run(0.2);
  };

  run(1.0);
  const Picture start = look();
  start.save(options_.check);
  for (const Character& c : characters_) {
    const double body = start.covered(c.frame);
    expect(body > 0.2 && body < 0.9, "a character is on the screen", body);
    const double beside = start.covered(corner(c.frame));
    expect(beside == 0, "what is behind shows beside it", beside);
  }

  const RECT from = characters_[1].frame;
  click({from.left + width(from) / 16, from.top + height(from) / 16});
  expect(backdropClicks == 1, "a click beside a character reaches what is behind", backdropClicks);
  click(middle(from));
  expect(presses_ == 1 && backdropClicks == 1, "a click on a character reaches the character", presses_);

  const POINT p = middle(from);
  const LONG dx = -pixels(200), dy = -pixels(150);
  SetCursorPos(p.x, p.y);
  run(0.1);
  mouse(MOUSEEVENTF_LEFTDOWN);
  for (LONG i = 1; i <= 20; i++) {
    SetCursorPos(p.x + dx * i / 20, p.y + dy * i / 20);
    run(0.02);
  }
  mouse(MOUSEEVENTF_LEFTUP);
  run(0.5);
  const RECT to = characters_[1].frame;
  expect(to.left - from.left == dx && to.top - from.top == dy, "a character follows the mouse", double(to.left - from.left));
  const Picture after = look();
  after.save(options_.check + ".dragged.bmp");
  expect(after.covered(to) > 0.2, "it is drawn at the new place", after.covered(to));
  expect(after.covered(from) == 0, "nothing stays at the old place", after.covered(from));
  expect(presses_ == 1, "a drag is no click", presses_);

  SendMessageW(window_, WM_POWERBROADCAST, PBT_APMSUSPEND, 0);
  const int before = drawn_;
  run(0.5);
  const double asleep = look().covered(to);
  expect(drawn_ == before && asleep == 0, "nothing is drawn or shown during sleep", asleep);
  SendMessageW(window_, WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC, 0);
  run(0.5);
  expect(drawn_ > before && look().covered(to) > 0.2, "it is back after sleep", drawn_ - before);

  reopen();
  run(0.5);
  expect(look().covered(to) > 0.2, "it is back after the GPU was lost", look().covered(to));
  return failed ? 1 : 0;
}

}

int main(int argc, char** argv) {
  Options options;
  for (int i = 1; i < argc; i++) {
    const std::string a = argv[i];
    if (i + 1 < argc && a == "--catalog") options.catalog = argv[++i];
    else if (i + 1 < argc && a == "--idle-fps") options.idleFps = std::clamp(std::atof(argv[++i]), 1.0, 60.0);
    else if (i + 1 < argc && a == "--measure") options.measure = std::max(0.0, std::atof(argv[++i]));
    else if (i + 1 < argc && a == "--check") options.check = argv[++i];
    else {
      std::fprintf(stderr, "usage: overlay [--catalog <catalog.json>] [--idle-fps <1 to 60>] [--measure <seconds>] [--check <picture.bmp>]\n");
      return 2;
    }
  }
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  // The check moves the real mouse and covers the screen for a few seconds.
  if (!options.check.empty()) makeBackdrop();
  Stage stage(options);
  if (!options.check.empty()) return stage.check();
  if (options.measure > 0) return stage.measure();
  stage.run();
  return 0;
}
