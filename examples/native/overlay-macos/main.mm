// Two characters in a transparent window above the desktop. Clicks go through to what is behind, except on the characters.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <mach/mach.h>
#include <sys/resource.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "ambit_renderer.h"

namespace {

constexpr CGFloat kSize = 160;           // The frame a character is drawn in.
constexpr CGFloat kMargin = 8;           // Around the frames of all characters.
constexpr CGFloat kHandleWidth = 0.55, kHandleHeight = 0.70;
constexpr CGFloat kDragStart = 6;
constexpr CFTimeInterval kLively = 2.0;  // How long the rate stays up after something was done.
constexpr double kLivelyFps = 30, kDragFps = 60;

struct Options {
  std::string catalog = AMBIT_CATALOG;
  double idleFps = 15;
  double measure = 0;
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

double cpuSeconds() {
  rusage u{};
  getrusage(RUSAGE_SELF, &u);
  auto s = [](timeval t) { return double(t.tv_sec) + double(t.tv_usec) * 1e-6; };
  return s(u.ru_utime) + s(u.ru_stime);
}

/** What Activity Monitor shows as Memory. */
double footprintMiB() {
  task_vm_info_data_t info{};
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count);
  return double(info.phys_footprint) / 1048576.0;
}

}

@class Stage;

/** The part of a character that takes clicks. The window that shows the characters lets all of them through. */
@interface CharacterHandle : NSView
@property(weak) Stage* stage;
@property NSUInteger index;
@end

@interface Character : NSObject
@property uint64_t actor;
@property(copy) NSString* name;
@property NSRect frame;  // On the screen, from the bottom left as AppKit counts.
@property(strong) NSPanel* handle;
@property BOOL glasses;
@end
@implementation Character
@end

@interface Stage : NSObject <NSApplicationDelegate, NSWindowDelegate>
- (instancetype)initWithOptions:(Options)options;
- (void)press:(NSUInteger)index;
- (void)drag:(NSUInteger)index to:(NSPoint)origin;
- (void)endDrag;
- (NSRect)frameOf:(NSUInteger)index;
- (NSMenu*)menuFor:(NSUInteger)index;
@end

@implementation CharacterHandle {
  NSPoint _mouse, _origin;
  BOOL _dragging;
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event { return event != nil; }
- (void)mouseDown:(NSEvent*)event {
  (void)event;
  _mouse = NSEvent.mouseLocation;
  _origin = [self.stage frameOf:self.index].origin;
  _dragging = NO;
}
- (void)mouseDragged:(NSEvent*)event {
  (void)event;
  const NSPoint now = NSEvent.mouseLocation;
  const CGFloat dx = now.x - _mouse.x, dy = now.y - _mouse.y;
  if (!_dragging && std::hypot(dx, dy) < kDragStart) return;
  _dragging = YES;
  [self.stage drag:self.index to:NSMakePoint(_origin.x + dx, _origin.y + dy)];
}
- (void)mouseUp:(NSEvent*)event {
  (void)event;
  if (_dragging) [self.stage endDrag];
  else [self.stage press:self.index];
  _dragging = NO;
}
- (NSMenu*)menuForEvent:(NSEvent*)event {
  (void)event;
  return [self.stage menuFor:self.index];
}
- (BOOL)accessibilityPerformPress {
  [self.stage press:self.index];
  return YES;
}
@end

@implementation Stage {
  Options _options;
  NSPanel* _panel;
  CAMetalLayer* _layer;
  NSStatusItem* _status;
  NSArray<Character*>* _characters;
  anr_surface* _surface;
  anr_ctx* _ctx;
  NSTimer* _timer;
  double _fps;
  CFTimeInterval _last, _livelyUntil;
  BOOL _dragging, _hiddenByUser, _asleep;
  std::vector<double> _intervals;
  int _drawn, _skipped;
}

- (instancetype)initWithOptions:(Options)options {
  if ((self = [super init])) _options = options;
  return self;
}

static NSPanel* makePanel(NSRect frame) {
  NSPanel* p = [[NSPanel alloc] initWithContentRect:frame
                                          styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                            backing:NSBackingStoreBuffered
                                              defer:NO];
  p.opaque = NO;
  p.backgroundColor = NSColor.clearColor;
  p.hasShadow = NO;
  p.level = NSFloatingWindowLevel;
  p.hidesOnDeactivate = NO;
  p.releasedWhenClosed = NO;
  p.animationBehavior = NSWindowAnimationBehaviorNone;
  p.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorStationary |
                         NSWindowCollectionBehaviorIgnoresCycle;
  return p;
}

- (void)applicationDidFinishLaunching:(NSNotification*)notification {
  (void)notification;
  const NSRect area = NSScreen.mainScreen.visibleFrame;
  NSMutableArray<Character*>* characters = [NSMutableArray array];
  NSArray<NSString*>* names = @[ @"ミモ", @"ポポ" ];
  for (NSUInteger i = 0; i < 2; i++) {
    Character* c = [Character new];
    c.actor = i + 1;
    c.name = names[i];
    c.frame = NSMakeRect(NSMaxX(area) - (i + 1) * (kSize * 1.05) - 24, NSMinY(area) + 12, kSize, kSize);
    c.handle = makePanel(NSZeroRect);
    // Said outright, so that also the transparent parts of the handle take clicks.
    c.handle.ignoresMouseEvents = NO;
    CharacterHandle* view = [CharacterHandle new];
    view.stage = self;
    view.index = i;
    view.accessibilityElement = YES;
    view.accessibilityRole = NSAccessibilityButtonRole;
    view.accessibilityLabel = c.name;
    c.handle.contentView = view;
    [characters addObject:c];
  }
  _characters = characters;

  _panel = makePanel([self stageFrame]);
  _panel.ignoresMouseEvents = YES;
  _panel.delegate = self;
  _layer = [CAMetalLayer layer];
  _layer.contentsGravity = kCAGravityTopLeft;
  _panel.contentView.layer = _layer;
  _panel.contentView.wantsLayer = YES;

  must(anr_surface_metal((__bridge void*)_layer, 1, 1, &_surface), "surface");
  must(anr_create(_surface, str(_options.catalog.c_str()), &_ctx), "catalog");
  must(anr_load(_ctx, 1, 1, str("soft-boy")), "ミモ");
  must(anr_load(_ctx, 2, 1, str("soft-boy")), "ポポ");
  [self wear:YES index:1];

  [self makeStatusItem];
  NSNotificationCenter* workspace = NSWorkspace.sharedWorkspace.notificationCenter;
  for (NSNotificationName n in @[ NSWorkspaceWillSleepNotification, NSWorkspaceScreensDidSleepNotification,
                                  NSWorkspaceSessionDidResignActiveNotification ]) {
    [workspace addObserver:self selector:@selector(sleep:) name:n object:nil];
  }
  for (NSNotificationName n in @[ NSWorkspaceDidWakeNotification, NSWorkspaceScreensDidWakeNotification,
                                  NSWorkspaceSessionDidBecomeActiveNotification ]) {
    [workspace addObserver:self selector:@selector(wake:) name:n object:nil];
  }
  [NSNotificationCenter.defaultCenter addObserver:self
                                         selector:@selector(screensChanged:)
                                             name:NSApplicationDidChangeScreenParametersNotification
                                           object:nil];
  [self place];
  [self updateVisibility];
  if (_options.measure > 0) [self performSelector:@selector(startMeasuring) withObject:nil afterDelay:3.0];
}

// ---- Where things are ----

- (NSRect)frameOf:(NSUInteger)index { return _characters[index].frame; }

- (NSRect)stageFrame {
  // While something is dragged, the window covers the screen, so that it need not change its size with every move.
  if (_dragging) return NSScreen.mainScreen.visibleFrame;
  NSRect all = NSZeroRect;
  for (Character* c in _characters) all = NSUnionRect(all, c.frame);
  return NSIntegralRect(NSInsetRect(all, -kMargin, -kMargin));
}

- (void)place {
  const NSRect frame = [self stageFrame];
  const CGFloat scale = _panel.backingScaleFactor;
  [CATransaction begin];
  CATransaction.disableActions = YES;
  if (!NSEqualRects(frame, _panel.frame)) [_panel setFrame:frame display:NO];
  _layer.contentsScale = scale;
  [CATransaction commit];
  must(anr_surface_resize(_surface, int32_t(std::lround(frame.size.width * scale)), int32_t(std::lround(frame.size.height * scale))),
       "resize");
  for (Character* c in _characters) {
    const NSRect f = c.frame;
    [c.handle setFrame:NSInsetRect(f, f.size.width * (1 - kHandleWidth) / 2, f.size.height * (1 - kHandleHeight) / 2) display:NO];
  }
}

- (void)windowDidChangeBackingProperties:(NSNotification*)notification {
  (void)notification;
  if (_ctx) [self place];
}

- (void)screensChanged:(NSNotification*)notification {
  (void)notification;
  const NSRect area = NSScreen.mainScreen.visibleFrame;
  for (Character* c in _characters) {
    NSRect f = c.frame;
    f.origin.x = std::clamp(f.origin.x, NSMinX(area), NSMaxX(area) - f.size.width);
    f.origin.y = std::clamp(f.origin.y, NSMinY(area), NSMaxY(area) - f.size.height);
    c.frame = f;
  }
  [self place];
}

// ---- What the user does ----

- (void)apply:(uint32_t)kind key:(const char*)key slot:(const char*)slot index:(NSUInteger)index {
  const int32_t status = anr_apply(_ctx, _characters[index].actor, 1, kind, str(key), str(slot));
  if (status != ANR_OK && status != ANR_BLOCKED) std::fprintf(stderr, "%s\n", lastError().c_str());
  [self beLively];
}

- (void)wear:(BOOL)glasses index:(NSUInteger)index {
  _characters[index].glasses = glasses;
  if (glasses) [self apply:ANR_EQUIP key:"glasses" slot:"" index:index];
  else [self apply:ANR_REMOVE key:"" slot:"eyewear" index:index];
}

- (void)press:(NSUInteger)index { [self apply:ANR_PLAY key:"Wave" slot:"" index:index]; }

- (void)drag:(NSUInteger)index to:(NSPoint)origin {
  const NSRect area = NSScreen.mainScreen.visibleFrame;
  NSRect f = _characters[index].frame;
  f.origin.x = std::clamp(origin.x, NSMinX(area), NSMaxX(area) - f.size.width);
  f.origin.y = std::clamp(origin.y, NSMinY(area), NSMaxY(area) - f.size.height);
  // Another character is in the way: stay at the last free place.
  for (Character* other in _characters) {
    if (other != _characters[index] && NSIntersectsRect(f, other.frame)) return;
  }
  _characters[index].frame = f;
  _dragging = YES;
  [self place];
  [self updateRate];
}

- (void)endDrag {
  _dragging = NO;
  [self place];
  [self tick];
  [self beLively];
}

- (NSMenuItem*)item:(NSString*)title action:(SEL)action tag:(NSInteger)tag on:(BOOL)on {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title action:action keyEquivalent:@""];
  item.target = self;
  item.tag = tag;
  item.state = on ? NSControlStateValueOn : NSControlStateValueOff;
  return item;
}

- (NSMenu*)menuFor:(NSUInteger)index {
  NSMenu* menu = [[NSMenu alloc] initWithTitle:_characters[index].name];
  [menu addItem:[self item:@"手をふる" action:@selector(wave:) tag:NSInteger(index) on:NO]];
  [menu addItem:[self item:@"とびはねる" action:@selector(hop:) tag:NSInteger(index) on:NO]];
  [menu addItem:[self item:@"メガネ" action:@selector(toggleGlasses:) tag:NSInteger(index) on:_characters[index].glasses]];
  return menu;
}
- (void)wave:(NSMenuItem*)item { [self press:NSUInteger(item.tag)]; }
- (void)hop:(NSMenuItem*)item { [self apply:ANR_PLAY key:"LittleHop" slot:"" index:NSUInteger(item.tag)]; }
- (void)toggleGlasses:(NSMenuItem*)item {
  [self wear:!_characters[NSUInteger(item.tag)].glasses index:NSUInteger(item.tag)];
  [self makeMenu];
}

- (void)makeStatusItem {
  _status = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
  _status.button.title = @"Ambit";
  [self makeMenu];
}

- (void)makeMenu {
  NSMenu* menu = [NSMenu new];
  for (NSUInteger i = 0; i < _characters.count; i++) {
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:_characters[i].name action:nil keyEquivalent:@""];
    item.submenu = [self menuFor:i];
    [menu addItem:item];
  }
  [menu addItem:NSMenuItem.separatorItem];
  for (NSInteger fps : {5, 15, 30}) {
    [menu addItem:[self item:[NSString stringWithFormat:@"待機中は %ld fps", long(fps)]
                      action:@selector(setIdleRate:)
                         tag:fps
                          on:_options.idleFps == double(fps)]];
  }
  [menu addItem:NSMenuItem.separatorItem];
  [menu addItem:[self item:@"かくす" action:@selector(toggleHidden:) tag:0 on:_hiddenByUser]];
  [menu addItem:[[NSMenuItem alloc] initWithTitle:@"終了" action:@selector(terminate:) keyEquivalent:@"q"]];
  _status.menu = menu;
}
- (void)setIdleRate:(NSMenuItem*)item {
  _options.idleFps = double(item.tag);
  [self makeMenu];
  [self updateRate];
}
- (void)toggleHidden:(NSMenuItem*)item {
  (void)item;
  _hiddenByUser = !_hiddenByUser;
  [self makeMenu];
  [self updateVisibility];
}

// ---- When to draw ----

- (void)sleep:(NSNotification*)notification {
  (void)notification;
  _asleep = YES;
  [self updateVisibility];
}
- (void)wake:(NSNotification*)notification {
  (void)notification;
  _asleep = NO;
  [self updateVisibility];
}

- (void)updateVisibility {
  if (_hiddenByUser || _asleep) {
    [_timer invalidate];
    _timer = nil;
    _fps = 0;
    _last = 0;
    [_panel orderOut:nil];
    for (Character* c in _characters) [c.handle orderOut:nil];
    return;
  }
  [_panel orderFrontRegardless];
  for (Character* c in _characters) [c.handle orderFrontRegardless];
  [self beLively];
  [self tick];
}

- (void)beLively {
  _livelyUntil = CACurrentMediaTime() + kLively;
  [self updateRate];
}

- (void)updateRate {
  if (_hiddenByUser || _asleep || !_ctx) return;
  const double fps = _dragging ? kDragFps : CACurrentMediaTime() < _livelyUntil ? std::max(kLivelyFps, _options.idleFps) : _options.idleFps;
  if (fps == _fps && _timer) return;
  _fps = fps;
  [_timer invalidate];
  _timer = [NSTimer timerWithTimeInterval:1.0 / fps target:self selector:@selector(tick) userInfo:nil repeats:YES];
  _timer.tolerance = _dragging ? 0 : 0.1 / fps;
  // Also while a menu is open.
  [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
}

- (void)tick {
  const CFTimeInterval now = CACurrentMediaTime();
  const double dt = _last > 0 ? now - _last : 0;
  // Behind something else, the system may keep us waiting for a buffer.
  if (!(_panel.occlusionState & NSWindowOcclusionStateVisible) && _drawn > 0) {
    _skipped++;
    _last = now;
    return;
  }
  const NSRect stage = _panel.frame;
  const CGFloat scale = _panel.backingScaleFactor;
  std::vector<anr_placement> placements;
  for (Character* c in _characters) {
    const NSRect f = c.frame;
    // From the bottom left in points to the top left in pixels. Each edge is rounded by itself.
    const int32_t x0 = int32_t(std::lround((NSMinX(f) - NSMinX(stage)) * scale)), x1 = int32_t(std::lround((NSMaxX(f) - NSMinX(stage)) * scale));
    const int32_t y0 = int32_t(std::lround((NSMaxY(stage) - NSMaxY(f)) * scale)), y1 = int32_t(std::lround((NSMaxY(stage) - NSMinY(f)) * scale));
    placements.push_back({c.actor, 1, x0, y0, x1 - x0, y1 - y0});
  }
  const int32_t status = anr_frame(_ctx, placements.data(), placements.size(), dt);
  if (status == ANR_OK) {
    _drawn++;
    if (dt > 0) _intervals.push_back(dt * 1000);
  } else if (status != ANR_NO_TARGET) {
    std::fprintf(stderr, "frame: %s\n", lastError().c_str());
    _hiddenByUser = YES;
    [self makeMenu];
    [self updateVisibility];
    return;
  } else {
    _skipped++;
  }
  _last = now;
  if (now >= _livelyUntil) [self updateRate];
}

// ---- Measuring ----

- (void)startMeasuring {
  _intervals.clear();
  _drawn = _skipped = 0;
  const double cpu = cpuSeconds();
  const CFTimeInterval start = CACurrentMediaTime();
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, int64_t(_options.measure * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [self report:(cpuSeconds() - cpu) / (CACurrentMediaTime() - start)];
  });
}

/** True when a click at this point of the screen would land in the window. */
static bool hits(NSPoint p, NSWindow* window) {
  return [NSWindow windowNumberAtPoint:p belowWindowWithWindowNumber:0] == window.windowNumber;
}

- (void)report:(double)cpu {
  std::sort(_intervals.begin(), _intervals.end());
  const double p95 = _intervals.empty() ? 0 : _intervals[size_t(double(_intervals.size() - 1) * 0.95)];
  bool handles = true, through = true;
  for (Character* c in _characters) {
    const NSRect f = c.frame;
    handles = handles && hits(NSMakePoint(NSMidX(f), NSMidY(f)), c.handle);
    const NSPoint corner = NSMakePoint(NSMinX(f) + 4, NSMaxY(f) - 4);
    through = through && !hits(corner, _panel) && !hits(corner, c.handle);
  }
  std::printf("{\"idleFps\": %g, \"seconds\": %g, \"drawn\": %d, \"skipped\": %d, \"cpuPercent\": %.2f, \"memoryMiB\": %.1f, "
              "\"intervalP95Ms\": %.1f, \"scale\": %g, \"clicksReachCharacters\": %s, \"clicksPassBeside\": %s}\n",
              _options.idleFps, _options.measure, _drawn, _skipped, cpu * 100, footprintMiB(), p95, _panel.backingScaleFactor,
              handles ? "true" : "false", through ? "true" : "false");
  std::fflush(stdout);
  const bool ok = _drawn > 0 && handles && through;
  [self close];
  std::exit(ok ? 0 : 1);
}

- (void)close {
  [_timer invalidate];
  _timer = nil;
  [_panel orderOut:nil];
  anr_destroy(&_ctx);
  anr_surface_destroy(&_surface);
}

- (void)applicationWillTerminate:(NSNotification*)notification {
  (void)notification;
  [self close];
}
@end

int main(int argc, char** argv) {
  Options options;
  for (int i = 1; i < argc; i++) {
    const std::string a = argv[i];
    if (i + 1 < argc && a == "--catalog") options.catalog = argv[++i];
    else if (i + 1 < argc && a == "--idle-fps") options.idleFps = std::clamp(std::atof(argv[++i]), 1.0, 60.0);
    else if (i + 1 < argc && a == "--measure") options.measure = std::max(0.0, std::atof(argv[++i]));
    else {
      std::fprintf(stderr, "usage: overlay [--catalog <catalog.json>] [--idle-fps <1 to 60>] [--measure <seconds>]\n");
      return 2;
    }
  }
  @autoreleasepool {
    NSApplication* app = NSApplication.sharedApplication;
    [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
    Stage* stage = [[Stage alloc] initWithOptions:options];
    app.delegate = stage;
    [app run];
  }
  return 0;
}
