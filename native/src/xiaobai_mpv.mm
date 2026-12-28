// xiaobai-player 原生播放插件（仅 macOS）：进程内 libmpv + NSView 嵌入渲染。
//
// 设计目标：对上层 TS（MpvController）呈现与 mpv JSON IPC（--input-ipc-server）
// 完全一致的语义——命令入站、事件/回复以同样的 JSON 行出站——从而复用现有的
// 事件处理、属性观察与超时逻辑。macOS 上 mpv 官方二进制忽略 --wid（上游 PR
// mpv#19011 尚未合并），因此改用 libmpv render API 把视频画进 Electron 窗口。
//
// 渲染/事件/销毁流程参照 IPTVnator 的 embedded_mpv 插件改编
// （https://github.com/4gray/iptvnator，MIT License，见 scripts/embedded-mpv/ATTRIBUTION.md）：
//   - NSOpenGLView(3.2 core)  addSubview 到窗口 contentView，autoresize 跟随宿主；
//   - mpv update callback（mpv 内部线程）只置 renderNeeded 标志；
//   - CVDisplayLink 线程消费标志 → 串行 renderQueue 上渲染（CGL 锁 + makeCurrent
//     → mpv_render_context_update → render FBO=0/flipY → flushBuffer → report_swap）；
//   - 独立事件线程 mpv_wait_event(0.1s) → 序列化为 JSON IPC 兼容行 →
//     Napi::ThreadSafeFunction 回 JS 主线程；
//   - 事件行序列化复刻 mpv 内部 mp_json_encode_event()/json_append() 的字节语义
//     （mpv_event_to_node() 为公开 API；COMMAND_REPLY 手工组装同格式）。
//
// 内存规则（对照 mpv 源码验证）：
//   - mpv_wait_event 返回的事件及其 data 由 mpv 持有，下次 wait 或句柄销毁时释放，
//     调用方只读不释放；PROPERTY_CHANGE(NODE) 与 COMMAND_REPLY 的 data 是浅拷贝，
//     必须在事件线程内立即序列化；
//   - mpv_event_to_node() 生成的顶层 node list 是独立 talloc 树（借用指针不在树内），
//     序列化后用 mpv_free(node.u.list) 释放整棵树即与 mp_json_encode_event 等价；
//   - 入站命令 node 由本插件 malloc/strdup 构造，mpv 调用返回后自行释放
//     （mpv_command_node_async/mpv_set_property 内部都会复制内容）。
#include <napi.h>

#define GL_SILENCE_DEPRECATION

#import <AppKit/AppKit.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>
#import <OpenGL/gl3.h>
#import <OpenGL/OpenGL.h>

#include <mpv/client.h>
#include <mpv/render.h>
#include <mpv/render_gl.h>

#include <algorithm>
#include <atomic>
#include <cstdarg>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dlfcn.h>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

#pragma mark - ObjC 视图

@interface XiaobaiMpvView : NSOpenGLView
@end

@implementation XiaobaiMpvView

// 宿主（Electron contentView）坐标系原点在左上，视频视图跟随 flipped 布局。
- (BOOL)isFlipped {
    return YES;
}

// 视频区域不拦截鼠标事件：点击/拖拽仍由 Electron 内容处理
// （UI 在独立的透明 overlay 窗口上）。
- (NSView *)hitTest:(NSPoint)point {
    return nil;
}

@end

#pragma mark - 工具

namespace {

void runOnMainSync(dispatch_block_t block) {
    if ([NSThread isMainThread]) {
        block();
        return;
    }
    dispatch_sync(dispatch_get_main_queue(), block);
}

// 与 mpv misc/json.c 的 dlsym 兜底一致：先在默认命名空间找 GL 符号，
// 找不到再去 com.apple.opengl bundle 找（某些符号不在扁平命名空间）。
void *getOpenGLProcAddress(void *, const char *name) {
    if (!name) {
        return nullptr;
    }
    void *symbol = dlsym(RTLD_DEFAULT, name);
    if (symbol) {
        return symbol;
    }
    CFBundleRef bundle = CFBundleGetBundleWithIdentifier(CFSTR("com.apple.opengl"));
    if (!bundle) {
        return nullptr;
    }
    CFStringRef symbolName =
        CFStringCreateWithCString(kCFAllocatorDefault, name, kCFStringEncodingASCII);
    if (!symbolName) {
        return nullptr;
    }
    symbol = CFBundleGetFunctionPointerForName(bundle, symbolName);
    CFRelease(symbolName);
    return symbol;
}

#pragma mark - JSON 序列化（复刻 mpv json.c 的字节语义）

// 复刻 write_json_str()：>=32 且非 " 与 \ 的字节原样输出（UTF-8 直通），
// 其余按 JSON 转义；未列入 \b\f\n\r\t 的控制字符输出 \u00xx（小写）。
void appendJsonString(std::string &out, const char *str) {
    out += '"';
    if (str) {
        const unsigned char *cur = reinterpret_cast<const unsigned char *>(str);
        const unsigned char *start = cur;
        while (1) {
            while (cur[0] >= 32 && cur[0] != '"' && cur[0] != '\\') {
                cur++;
            }
            if (!cur[0]) {
                break;
            }
            out.append(reinterpret_cast<const char *>(start), cur - start);
            switch (cur[0]) {
            case '"':
                out += "\\\"";
                break;
            case '\\':
                out += "\\\\";
                break;
            case '\b':
                out += "\\b";
                break;
            case '\f':
                out += "\\f";
                break;
            case '\n':
                out += "\\n";
                break;
            case '\r':
                out += "\\r";
                break;
            case '\t':
                out += "\\t";
                break;
            default: {
                char buf[8];
                std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(cur[0]));
                out += buf;
            }
            }
            start = cur + 1;
            cur = start;
        }
        out.append(reinterpret_cast<const char *>(start), cur - start);
    }
    out += '"';
}

std::string jsonQuote(const char *str) {
    std::string out;
    appendJsonString(out, str);
    return out;
}

// 复刻 json_append(indent=-1)：NONE→null；FLAG→true/false；INT64→整数；
// DOUBLE→%f（非有限值加引号，与 mpv JSON IPC 一致）；STRING/OSD_STRING→转义字符串；
// ARRAY/MAP→递归；其余（UNAVAILABLE/BA）→null（正常数据流不会出现，防御处理）。
void appendNodeJson(const mpv_node *node, std::string &out) {
    if (!node) {
        out += "null";
        return;
    }
    switch (node->format) {
    case MPV_FORMAT_NONE:
        out += "null";
        break;
    case MPV_FORMAT_FLAG:
        out += node->u.flag ? "true" : "false";
        break;
    case MPV_FORMAT_INT64:
        out += std::to_string(static_cast<long long>(node->u.int64));
        break;
    case MPV_FORMAT_DOUBLE: {
        char buf[64];
        // 与 mpv 一致：非有限值（inf/nan）以字符串形式输出。
        const char *quote = std::isfinite(node->u.double_) ? "" : "\"";
        std::snprintf(buf, sizeof(buf), "%s%f%s", quote, node->u.double_, quote);
        out += buf;
        break;
    }
    case MPV_FORMAT_STRING:
    case MPV_FORMAT_OSD_STRING:
        appendJsonString(out, node->u.string);
        break;
    case MPV_FORMAT_NODE_ARRAY: {
        out += '[';
        const mpv_node_list *list = node->u.list;
        if (list) {
            for (int n = 0; n < list->num; n++) {
                if (n) {
                    out += ',';
                }
                appendNodeJson(&list->values[n], out);
            }
        }
        out += ']';
        break;
    }
    case MPV_FORMAT_NODE_MAP: {
        out += '{';
        const mpv_node_list *list = node->u.list;
        if (list) {
            for (int n = 0; n < list->num; n++) {
                if (n) {
                    out += ',';
                }
                appendJsonString(out, list->keys ? list->keys[n] : "");
                out += ':';
                appendNodeJson(&list->values[n], out);
            }
        }
        out += '}';
        break;
    }
    default:
        out += "null";
        break;
    }
}

#pragma mark - 播放器状态

struct PlayerState {
    std::string id;
    mpv_handle *handle = nullptr;
    mpv_render_context *renderContext = nullptr;

    NSView *__strong parentView = nil;
    NSView *__strong hostView = nil;
    XiaobaiMpvView *__strong glView = nil;
    NSOpenGLPixelFormat *__strong pixelFormat = nil;
    NSOpenGLContext *__strong glContext = nil;

    CVDisplayLinkRef displayLink = nullptr;
    dispatch_queue_t renderQueue = nullptr;
    std::thread eventThread;

    std::atomic<bool> running{false};
    std::atomic<bool> renderScheduled{false};
    std::atomic<bool> renderNeeded{false};
    std::atomic<bool> redrawPending{false};
    std::atomic<bool> renderVisible{true};
    std::atomic<bool> destroyed{false};

    std::mutex mutex;
    int renderWidthPixels = 0;
    int renderHeightPixels = 0;

    // 渲染回调（mpv 内部线程 / CVDisplayLink 线程）通过 weak_ptr 访问状态，
    // 避免延长生命周期造成释放顺序问题。
    std::weak_ptr<PlayerState> weakState;

    std::unique_ptr<Napi::ThreadSafeFunction> tsfn;
};

std::atomic<uint64_t> gNextSessionId{1};
std::mutex gSessionsMutex;
std::unordered_map<std::string, std::shared_ptr<PlayerState>> gSessions;

std::shared_ptr<PlayerState> findSession(const std::string &sessionId) {
    std::lock_guard<std::mutex> lock(gSessionsMutex);
    const auto it = gSessions.find(sessionId);
    return it == gSessions.end() ? nullptr : it->second;
}

void emitLine(const std::shared_ptr<PlayerState> &state, std::string line) {
    auto *tsfn = state->tsfn.get();
    if (!tsfn) {
        return;
    }
    // 非阻塞投递：队列满/正在关闭时丢弃并告警（属性事件可丢失后由下一次变更或
    // tick 轮询补齐；回复丢失由 TS 侧 15s 超时兜底）。
    const napi_status status = tsfn->NonBlockingCall(
        [line](Napi::Env env, Napi::Function callback) {
            callback({Napi::String::New(env, line)});
        });
    if (status != napi_ok) {
        static std::atomic<uint64_t> dropped{0};
        const uint64_t count = dropped.fetch_add(1) + 1;
        if (count <= 5 || count % 256 == 0) {
            fprintf(stderr, "[xiaobai-mpv] 事件投递失败（napi_status=%d），累计丢弃 %llu 条\n",
                    static_cast<int>(status), static_cast<unsigned long long>(count));
        }
    }
}

#pragma mark - 事件行编码（复刻 mp_json_encode_event）

// COMMAND_REPLY → {"request_id":N,"error":"...","data":<result>}（与 ipc.c 的
// mpv_format_command_reply 同构）；其余事件 → mpv_event_to_node() + JSON 序列化。
// 事件 data 由 mpv 持有：浅拷贝部分（PROPERTY_CHANGE 的 node、reply 的 result、
// CLIENT_MESSAGE 的字符串）只读序列化，不释放；顶层 node list 用 mpv_free 释放整棵
// talloc 树（借用指针不在树内，与 mp_json_encode_event 的 steal+free 语义一致）。
std::string encodeEventLine(mpv_event *event) {
    if (!event) {
        return {};
    }
    if (event->event_id == MPV_EVENT_COMMAND_REPLY) {
        mpv_event_command *cmd = static_cast<mpv_event_command *>(event->data);
        std::string out = "{\"request_id\":";
        out += std::to_string(static_cast<long long>(event->reply_userdata));
        out += ",\"error\":";
        out += jsonQuote(mpv_error_string(event->error));
        out += ",\"data\":";
        appendNodeJson(cmd ? &cmd->result : nullptr, out);
        out += "}\n";
        return out;
    }

    mpv_node node = {.format = MPV_FORMAT_NONE};
    if (mpv_event_to_node(&node, event) < 0) {
        return {};
    }
    std::string out;
    appendNodeJson(&node, out);
    out += '\n';
    if (node.format == MPV_FORMAT_NODE_MAP || node.format == MPV_FORMAT_NODE_ARRAY) {
        mpv_free(node.u.list);
    }
    return out;
}

void runEventLoop(const std::shared_ptr<PlayerState> &state) {
    while (state->running.load()) {
        mpv_event *event = mpv_wait_event(state->handle, 0.1);
        if (!event || event->event_id == MPV_EVENT_NONE) {
            continue;
        }
        const std::string line = encodeEventLine(event);
        if (!line.empty()) {
            emitLine(state, line);
        }
    }
}

#pragma mark - 渲染

void updateRenderSurfaceMetrics(const std::shared_ptr<PlayerState> &state) {
    runOnMainSync(^{
        if (!state->glView) {
            return;
        }
        const NSSize backingSize =
            [state->glView convertSizeToBacking:state->glView.bounds.size];
        const NSInteger widthPixels =
            std::max<NSInteger>(0, static_cast<NSInteger>(std::lround(backingSize.width)));
        const NSInteger heightPixels =
            std::max<NSInteger>(0, static_cast<NSInteger>(std::lround(backingSize.height)));
        {
            std::lock_guard<std::mutex> lock(state->mutex);
            state->renderWidthPixels = static_cast<int>(widthPixels);
            state->renderHeightPixels = static_cast<int>(heightPixels);
        }
    });
}

void consumeHiddenFrame(const std::shared_ptr<PlayerState> &state) {
    // 窗口不可见时仍消费帧并 report_swap：mpv 的播放时序不会停摆，
    // 恢复可见后不会积压。
    int skip = 1;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_SKIP_RENDERING, &skip},
        {MPV_RENDER_PARAM_INVALID, nullptr},
    };
    mpv_render_context_render(state->renderContext, params);
    mpv_render_context_report_swap(state->renderContext);
}

void renderOpenGLFrame(const std::shared_ptr<PlayerState> &state) {
    if (!state || state->destroyed.load() || !state->renderContext || !state->glContext) {
        return;
    }

    int widthPixels = 0;
    int heightPixels = 0;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        widthPixels = state->renderWidthPixels;
        heightPixels = state->renderHeightPixels;
    }
    if (widthPixels <= 0 || heightPixels <= 0) {
        return;
    }

    CGLContextObj cglContext = [state->glContext CGLContextObj];
    if (!cglContext) {
        return;
    }

    CGLLockContext(cglContext);
    [state->glContext makeCurrentContext];

    const uint64_t updateFlags = mpv_render_context_update(state->renderContext);
    const bool hasNewFrame = (updateFlags & MPV_RENDER_UPDATE_FRAME) != 0;
    if (!state->renderVisible.load()) {
        if (hasNewFrame) {
            consumeHiddenFrame(state);
        }
        CGLUnlockContext(cglContext);
        return;
    }

    // 暂停/缩放/恢复可见时没有新帧，也要把当前帧按新视口重画一次。
    const bool redraw = state->redrawPending.exchange(false);
    if (!hasNewFrame && !redraw) {
        CGLUnlockContext(cglContext);
        return;
    }

    glViewport(0, 0, widthPixels, heightPixels);
    glClearColor(0.0F, 0.0F, 0.0F, 1.0F);
    glClear(GL_COLOR_BUFFER_BIT);

    mpv_opengl_fbo fbo = {0, widthPixels, heightPixels, GL_RGBA8};
    int flipY = 1;
    int blockForTargetTime = 0;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
        {MPV_RENDER_PARAM_FLIP_Y, &flipY},
        {MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &blockForTargetTime},
        {MPV_RENDER_PARAM_INVALID, nullptr},
    };

    const int result = mpv_render_context_render(state->renderContext, params);
    if (result < 0) {
        CGLUnlockContext(cglContext);
        fprintf(stderr, "[xiaobai-mpv] OpenGL 渲染帧失败：%s\n", mpv_error_string(result));
        return;
    }

    [state->glContext flushBuffer];
    mpv_render_context_report_swap(state->renderContext);
    CGLUnlockContext(cglContext);
}

void scheduleRender(const std::shared_ptr<PlayerState> &state) {
    if (!state || !state->renderQueue || !state->renderContext) {
        return;
    }
    // 销毁后不再排入新渲染任务：防止销毁与渲染队列上 pending block 的竞态
    // （崩溃报告曾见 render 队列 block 内对失效 state 的原子写 SIGSEGV）。
    if (state->destroyed.load()) {
        return;
    }
    if (state->renderScheduled.exchange(true)) {
        return;
    }
    // ObjC block 按值捕获 C++ 引用参数时实际捕获的是指向调用方 shared_ptr 的
    // 指针：本函数返回后该栈对象即失效，block 异步执行时读到悬垂栈内存
    // （崩溃报告中的 null/野指针 renderContext 均源于此）。改为堆持有副本、
    // block 只捕获指针，执行时再取出强引用并释放堆持有。
    auto owner = new std::shared_ptr<PlayerState>(state);
    dispatch_async(state->renderQueue, ^{
        std::shared_ptr<PlayerState> owned(*owner);
        delete owner;
        renderOpenGLFrame(owned);
        // 防御：捕获失效（空/已销毁）时直接退出，避免对失效指针做成员写。
        if (!owned || owned->destroyed.load()) {
            return;
        }
        owned->renderScheduled.store(false);
        // 渲染期间 mpv 可能又通告了新帧；重新排入队列（而不是在此循环），
        // 保证销毁时 dispatch_sync(renderQueue) 能在两帧之间插队。
        if (owned->renderNeeded.load() || owned->redrawPending.load()) {
            scheduleRender(owned);
        }
    });
}

void requestRender(const std::shared_ptr<PlayerState> &state) {
    if (!state) {
        return;
    }
    state->renderNeeded.store(true);
}

CVReturn displayLinkCallback(CVDisplayLinkRef, const CVTimeStamp *,
                             const CVTimeStamp *, CVOptionFlags,
                             CVOptionFlags *, void *context) {
    auto *weakState = static_cast<std::weak_ptr<PlayerState> *>(context);
    if (!weakState) {
        return kCVReturnSuccess;
    }
    if (const auto state = weakState->lock()) {
        if (state->running.load() && state->renderNeeded.exchange(false)) {
            scheduleRender(state);
        }
    }
    return kCVReturnSuccess;
}

// mpv 内部线程：只置标志，绝不在此渲染。
void onRenderContextUpdate(void *context) {
    auto *weakState = static_cast<std::weak_ptr<PlayerState> *>(context);
    if (!weakState) {
        return;
    }
    if (const auto state = weakState->lock()) {
        requestRender(state);
    }
}

bool createOpenGLView(const std::shared_ptr<PlayerState> &state) {
    __block bool created = false;
    runOnMainSync(^{
        if (!state->hostView) {
            return;
        }
        NSOpenGLPixelFormatAttribute attributes[] = {
            NSOpenGLPFAOpenGLProfile, NSOpenGLProfileVersion3_2Core,
            NSOpenGLPFAAccelerated,   NSOpenGLPFADoubleBuffer,
            NSOpenGLPFAColorSize,     24,
            NSOpenGLPFAAlphaSize,     8,
            0,
        };
        state->pixelFormat = [[NSOpenGLPixelFormat alloc] initWithAttributes:attributes];
        if (!state->pixelFormat) {
            return;
        }
        XiaobaiMpvView *view =
            [[XiaobaiMpvView alloc] initWithFrame:NSZeroRect pixelFormat:state->pixelFormat];
        if (!view) {
            state->pixelFormat = nil;
            return;
        }
        [view setWantsBestResolutionOpenGLSurface:YES];
        state->glContext = [view openGLContext];
        if (!state->glContext) {
            state->pixelFormat = nil;
            return;
        }
        GLint swapInterval = 1;
        [state->glContext setValues:&swapInterval
                       forParameter:NSOpenGLContextParameterSwapInterval];
        [state->glContext setView:view];

        view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        view.frame = state->hostView.bounds;
        state->glView = view;
        [state->hostView addSubview:view positioned:NSWindowAbove relativeTo:nil];

        // 首帧到达前把视图清成黑色（backing store 初始内容未定义）。
        CGLContextObj cglContext = [state->glContext CGLContextObj];
        if (cglContext) {
            CGLLockContext(cglContext);
            [state->glContext makeCurrentContext];
            glViewport(0, 0, 1, 1);
            glClearColor(0.0F, 0.0F, 0.0F, 1.0F);
            glClear(GL_COLOR_BUFFER_BIT);
            [state->glContext flushBuffer];
            [NSOpenGLContext clearCurrentContext];
            CGLUnlockContext(cglContext);
        }
        created = true;
    });
    return created;
}

int createOpenGLRenderContext(const std::shared_ptr<PlayerState> &state) {
    if (!state->glContext || !state->renderQueue) {
        return MPV_ERROR_UNSUPPORTED;
    }
    __block int renderResult = MPV_ERROR_UNSUPPORTED;
    dispatch_sync(state->renderQueue, ^{
        CGLContextObj cglContext = [state->glContext CGLContextObj];
        if (!cglContext) {
            renderResult = MPV_ERROR_UNSUPPORTED;
            return;
        }
        CGLLockContext(cglContext);
        [state->glContext makeCurrentContext];

        mpv_opengl_init_params openGLInitParams = {getOpenGLProcAddress, nullptr};
        mpv_render_param renderParams[] = {
            {MPV_RENDER_PARAM_API_TYPE,
             const_cast<char *>(MPV_RENDER_API_TYPE_OPENGL)},
            {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &openGLInitParams},
            {MPV_RENDER_PARAM_INVALID, nullptr},
        };
        renderResult =
            mpv_render_context_create(&state->renderContext, state->handle, renderParams);

        [NSOpenGLContext clearCurrentContext];
        CGLUnlockContext(cglContext);
    });
    return renderResult;
}

bool startDisplayLink(const std::shared_ptr<PlayerState> &state) {
    if (!state->glContext || !state->pixelFormat) {
        return false;
    }
    CVDisplayLinkRef displayLink = nullptr;
    CVReturn result = CVDisplayLinkCreateWithActiveCGDisplays(&displayLink);
    if (result != kCVReturnSuccess || !displayLink) {
        return false;
    }
    result = CVDisplayLinkSetCurrentCGDisplayFromOpenGLContext(
        displayLink, [state->glContext CGLContextObj],
        [state->pixelFormat CGLPixelFormatObj]);
    if (result != kCVReturnSuccess) {
        CVDisplayLinkRelease(displayLink);
        return false;
    }
    CVDisplayLinkSetOutputCallback(displayLink, displayLinkCallback, &state->weakState);
    result = CVDisplayLinkStart(displayLink);
    if (result != kCVReturnSuccess) {
        CVDisplayLinkRelease(displayLink);
        return false;
    }
    state->displayLink = displayLink;
    return true;
}

#pragma mark - 销毁

// 销毁顺序防死锁（与 IPTVnator 验证过的一致）：
// 停 DisplayLink → 唤醒并 join 事件线程 → 在 renderQueue 上释放渲染上下文
// → 释放 DisplayLink → mpv_terminate_destroy → 主线程移除视图 → 最后 Abort TSFN。
void destroyState(const std::shared_ptr<PlayerState> &state) {
    if (!state) {
        return;
    }
    if (state->destroyed.exchange(true)) {
        return;
    }
    state->running.store(false);
    state->renderNeeded.store(false);

    if (state->displayLink) {
        CVDisplayLinkStop(state->displayLink);
    }
    if (state->handle) {
        mpv_wakeup(state->handle);
    }
    if (state->eventThread.joinable()) {
        state->eventThread.join();
    }

    if (state->renderContext) {
        auto freeRenderContext = ^{
            if (!state->renderContext) {
                return;
            }
            CGLContextObj cglContext =
                state->glContext ? [state->glContext CGLContextObj] : nullptr;
            if (cglContext) {
                CGLLockContext(cglContext);
                [state->glContext makeCurrentContext];
            }
            mpv_render_context_set_update_callback(state->renderContext, nullptr, nullptr);
            mpv_render_context_free(state->renderContext);
            state->renderContext = nullptr;
            [NSOpenGLContext clearCurrentContext];
            if (cglContext) {
                CGLUnlockContext(cglContext);
            }
        };
        if (state->renderQueue) {
            dispatch_sync(state->renderQueue, freeRenderContext);
        } else {
            freeRenderContext();
        }
    }

    if (state->displayLink) {
        CVDisplayLinkRelease(state->displayLink);
        state->displayLink = nullptr;
    }
    if (state->handle) {
        mpv_terminate_destroy(state->handle);
        state->handle = nullptr;
    }
    state->tsfn.reset();

    runOnMainSync(^{
        if (state->glView) {
            [state->glView removeFromSuperview];
            state->glView = nil;
        }
        state->glContext = nil;
        state->pixelFormat = nil;
        state->parentView = nil;
        state->hostView = nil;
    });
}

#pragma mark - 命令入站（NAPI → mpv_node，复刻 ipc.c 的命令分发）

// 释放本插件自建的命令 node（malloc/strdup 内存）。只处理我们构造的格式。
void freeOwnedNode(mpv_node *node) {
    if (!node) {
        return;
    }
    switch (node->format) {
    case MPV_FORMAT_STRING:
    case MPV_FORMAT_OSD_STRING:
        free(node->u.string);
        node->u.string = nullptr;
        break;
    case MPV_FORMAT_NODE_ARRAY:
    case MPV_FORMAT_NODE_MAP: {
        mpv_node_list *list = node->u.list;
        if (list) {
            for (int n = 0; n < list->num; n++) {
                freeOwnedNode(&list->values[n]);
            }
            free(list->values);
            free(list->keys);
            free(list);
            node->u.list = nullptr;
        }
        break;
    }
    default:
        break;
    }
    node->format = MPV_FORMAT_NONE;
}

bool napiValueToNode(const Napi::Value &value, mpv_node &out) {
    out = {.format = MPV_FORMAT_NONE};
    if (value.IsString()) {
        const std::string str = value.As<Napi::String>().Utf8Value();
        out.format = MPV_FORMAT_STRING;
        out.u.string = strdup(str.c_str());
        return out.u.string != nullptr;
    }
    if (value.IsBoolean()) {
        out.format = MPV_FORMAT_FLAG;
        out.u.flag = value.As<Napi::Boolean>() ? 1 : 0;
        return true;
    }
    if (value.IsNumber()) {
        const double num = value.As<Napi::Number>().DoubleValue();
        // 与 mpv JSON 解析一致：整数值走 INT64，其余走 DOUBLE。
        if (std::isfinite(num) && num == std::floor(num) && std::fabs(num) < 9.0e15) {
            out.format = MPV_FORMAT_INT64;
            out.u.int64 = static_cast<int64_t>(num);
        } else {
            out.format = MPV_FORMAT_DOUBLE;
            out.u.double_ = num;
        }
        return true;
    }
    if (value.IsBigInt()) {
        out.format = MPV_FORMAT_INT64;
        out.u.int64 = static_cast<int64_t>(value.As<Napi::BigInt>().Int64Value(nullptr));
        return true;
    }
    if (value.IsNull() || value.IsUndefined()) {
        out.format = MPV_FORMAT_NONE;
        return true;
    }
    if (value.IsArray()) {
        const Napi::Array array = value.As<Napi::Array>();
        const uint32_t count = array.Length();
        out.format = MPV_FORMAT_NODE_ARRAY;
        out.u.list = static_cast<mpv_node_list *>(calloc(1, sizeof(mpv_node_list)));
        if (!out.u.list) {
            out.format = MPV_FORMAT_NONE;
            return false;
        }
        out.u.list->num = static_cast<int>(count);
        out.u.list->values =
            static_cast<mpv_node *>(calloc(count ? count : 1, sizeof(mpv_node)));
        if (!out.u.list->values) {
            free(out.u.list);
            out.u.list = nullptr;
            out.format = MPV_FORMAT_NONE;
            return false;
        }
        for (uint32_t n = 0; n < count; n++) {
            if (!napiValueToNode(array.Get(n), out.u.list->values[n])) {
                freeOwnedNode(&out);
                return false;
            }
        }
        return true;
    }
    if (value.IsObject()) {
        const Napi::Object object = value.As<Napi::Object>();
        const Napi::Array keys = object.GetPropertyNames();
        const uint32_t count = keys.Length();
        out.format = MPV_FORMAT_NODE_MAP;
        out.u.list = static_cast<mpv_node_list *>(calloc(1, sizeof(mpv_node_list)));
        if (!out.u.list) {
            out.format = MPV_FORMAT_NONE;
            return false;
        }
        out.u.list->num = static_cast<int>(count);
        out.u.list->values =
            static_cast<mpv_node *>(calloc(count ? count : 1, sizeof(mpv_node)));
        out.u.list->keys =
            static_cast<char **>(calloc(count ? count : 1, sizeof(char *)));
        if (!out.u.list->values || !out.u.list->keys) {
            freeOwnedNode(&out);
            return false;
        }
        for (uint32_t n = 0; n < count; n++) {
            const Napi::Value key = keys.Get(n);
            const std::string keyStr = key.As<Napi::String>().Utf8Value();
            out.u.list->keys[n] = strdup(keyStr.c_str());
            if (!out.u.list->keys[n] ||
                !napiValueToNode(object.Get(key), out.u.list->values[n])) {
                freeOwnedNode(&out);
                return false;
            }
        }
        return true;
    }
    // 兜底：转字符串（与 mpv JSON IPC 对未知类型的宽容处理保持一致）。
    const std::string str = value.ToString().Utf8Value();
    out.format = MPV_FORMAT_STRING;
    out.u.string = strdup(str.c_str());
    return out.u.string != nullptr;
}

#pragma mark - 会话创建

void applyMpvOptions(const std::shared_ptr<PlayerState> &state,
                     const Napi::Object &options) {
    mpv_handle *handle = state->handle;
    // 与子进程模式（--input-ipc-server）的启动参数保持一一对应。
    mpv_set_option_string(handle, "config", "no");
    mpv_set_option_string(handle, "terminal", "no");
    mpv_set_option_string(handle, "idle", "yes");
    mpv_set_option_string(handle, "input-default-bindings", "no");
    mpv_set_option_string(handle, "input-vo-keyboard", "no");
    mpv_set_option_string(handle, "osc", "no");
    mpv_set_option_string(handle, "osd-level", "0");
    mpv_set_option_string(handle, "osd-on-seek", "no");
    mpv_set_option_string(handle, "keep-open", "no");
    mpv_set_option_string(handle, "no-resume-playback", "yes");
    mpv_set_option_string(handle, "save-position-on-quit", "no");
    mpv_set_option_string(handle, "sub-auto", "no");
    mpv_set_option_string(handle, "audio-display", "no");
    mpv_set_option_string(handle, "load-scripts", "no");
    mpv_set_option_string(handle, "msg-level", "all=warn");
    // 渲染上下文由本插件经 render API 创建，禁止 mpv 自建 VO/窗口。
    mpv_set_option_string(handle, "vo", "libmpv");

    std::string hwdec = "auto-safe";
    if (options.Has("hwdec")) {
        hwdec = options.Get("hwdec").As<Napi::String>().Utf8Value();
    }
    mpv_set_option_string(handle, "hwdec", hwdec.c_str());

    if (options.Has("logFile") && options.Get("logFile").IsString()) {
        const std::string logFile = options.Get("logFile").As<Napi::String>().Utf8Value();
        if (!logFile.empty()) {
            mpv_set_option_string(handle, "log-file", logFile.c_str());
        }
    }

    // 宽色域屏（P3）上按显示原色渲染，避免 oversaturated。
    __block bool wideGamut = false;
    runOnMainSync(^{
        wideGamut = [state->hostView.window.screen
            canRepresentDisplayGamut:NSDisplayGamutP3];
    });
    if (wideGamut) {
        mpv_set_option_string(handle, "target-prim", "display-p3");
    }

    if (options.Has("extraOptions") && options.Get("extraOptions").IsObject()) {
        const Napi::Object extra = options.Get("extraOptions").As<Napi::Object>();
        const Napi::Array keys = extra.GetPropertyNames();
        for (uint32_t n = 0; n < keys.Length(); n++) {
            const std::string key = keys.Get(n).As<Napi::String>().Utf8Value();
            const Napi::Value raw = extra.Get(key);
            const std::string val =
                raw.IsString() ? raw.As<Napi::String>().Utf8Value()
                               : raw.ToString().Utf8Value();
            const int rc = mpv_set_option_string(handle, key.c_str(), val.c_str());
            if (rc < 0) {
                fprintf(stderr, "[xiaobai-mpv] 拒绝选项 %s=%s：%s\n", key.c_str(),
                        val.c_str(), mpv_error_string(rc));
            }
        }
    }
}

std::shared_ptr<PlayerState> createPlayerState(Napi::Env env,
                                               const Napi::Object &options) {
    if (!options.IsObject()) {
        throw Napi::TypeError::New(env, "createPlayer 需要一个选项对象。");
    }
    if (!options.Has("viewHandle")) {
        throw Napi::TypeError::New(env, "缺少 viewHandle（NSView 指针）。");
    }
    if (!options.Has("onEventLine") || !options.Get("onEventLine").IsFunction()) {
        throw Napi::TypeError::New(env, "缺少 onEventLine 回调函数。");
    }

    uintptr_t viewHandleValue = 0;
    const Napi::Value handleValue = options.Get("viewHandle");
    if (handleValue.IsBigInt()) {
        // napi_get_value_bigint_uint64 在部分 Electron/Node 运行时对合法 BigInt 也返回
        // napi_invalid_arg（JS 侧表现为 "Invalid argument"），改用底层
        // napi_get_value_bigint_words 提取 64 位字，兼容性更好。
        int signBit = 0;
        size_t wordCount = 0;
        napi_status st =
            napi_get_value_bigint_words(env, handleValue, nullptr, &wordCount, nullptr);
        if (st != napi_ok || wordCount < 1 || wordCount > 8) {
            throw Napi::Error::New(env, "viewHandle（BigInt）无法解析为指针。");
        }
        uint64_t words[8] = {0};
        st = napi_get_value_bigint_words(env, handleValue, &signBit, &wordCount, words);
        if (st != napi_ok) {
            throw Napi::Error::New(env, "读取 viewHandle（BigInt）失败。");
        }
        viewHandleValue = static_cast<uintptr_t>(words[0]);
    } else if (handleValue.IsNumber()) {
        viewHandleValue = static_cast<uintptr_t>(handleValue.As<Napi::Number>().DoubleValue());
    } else {
        throw Napi::TypeError::New(env, "viewHandle 必须是 BigInt（NSView 指针）。");
    }
    // Electron getNativeWindowHandle() 返回裸 NSView 指针；ARC 下 void*→ObjC 指针需 __bridge。
    NSView *parentView = (__bridge NSView *)(reinterpret_cast<void *>(viewHandleValue));
    if (!parentView) {
        throw Napi::Error::New(env, "无效的 Electron 窗口句柄（NSView 为空）。");
    }

    const auto state = std::make_shared<PlayerState>();
    state->id = "xiaobai-mpv-" + std::to_string(gNextSessionId.fetch_add(1));
    state->parentView = parentView;
    state->hostView = [parentView window] ? [parentView window].contentView : parentView;
    if (!state->hostView) {
        throw Napi::Error::New(env, "无法解析 Electron 窗口 contentView。");
    }
    state->renderQueue =
        dispatch_queue_create("com.xiaobai.player.embedded-mpv.render", DISPATCH_QUEUE_SERIAL);

    // TSFN 必须在主线程创建；事件线程与命令回复都经它回 JS 主线程。
    // initial_thread_count 必须 ≥1：传 0 时 napi_create_threadsafe_function 返回
    // napi_invalid_arg（JS 侧表现为 "Invalid argument"），会话创建直接失败。
    const Napi::Function onEventLine = options.Get("onEventLine").As<Napi::Function>();
    state->tsfn = std::make_unique<Napi::ThreadSafeFunction>(Napi::ThreadSafeFunction::New(
        env, onEventLine, "xiaobai-mpv-events", 1024, 1));

    if (!createOpenGLView(state)) {
        destroyState(state);
        throw Napi::Error::New(env, "创建 OpenGL 视频视图失败。");
    }

    state->handle = mpv_create();
    if (!state->handle) {
        destroyState(state);
        throw Napi::Error::New(env, "创建 libmpv 句柄失败。");
    }

    applyMpvOptions(state, options);
    mpv_request_log_messages(state->handle, "warn");

    const int initializeResult = mpv_initialize(state->handle);
    if (initializeResult < 0) {
        destroyState(state);
        throw Napi::Error::New(
            env,
            std::string("libmpv 初始化失败：") + mpv_error_string(initializeResult));
    }

    const int renderResult = createOpenGLRenderContext(state);
    if (renderResult < 0) {
        destroyState(state);
        throw Napi::Error::New(
            env,
            std::string("创建 libmpv 渲染上下文失败：") + mpv_error_string(renderResult));
    }

    state->weakState = state;
    mpv_render_context_set_update_callback(state->renderContext, onRenderContextUpdate,
                                           &state->weakState);

    if (!startDisplayLink(state)) {
        fprintf(stderr, "[xiaobai-mpv] CVDisplayLink 启动失败，改为仅按需渲染。\n");
    }

    updateRenderSurfaceMetrics(state);
    state->running.store(true);
    state->eventThread = std::thread(runEventLoop, state);
    return state;
}

#pragma mark - 命令分发

void sendImmediateReply(const std::shared_ptr<PlayerState> &state, long long requestId,
                        int errorCode, const mpv_node *data) {
    std::string out = "{\"request_id\":";
    out += std::to_string(requestId);
    out += ",\"error\":";
    out += jsonQuote(mpv_error_string(errorCode));
    if (data) {
        out += ",\"data\":";
        appendNodeJson(data, out);
    }
    out += "}\n";
    emitLine(state, out);
}

// 复刻 ipc.c json_execute_command 的特殊命令分发；其余命令走
// mpv_command_node_async（回复经 COMMAND_REPLY 事件异步返回）。
void dispatchCommand(const std::shared_ptr<PlayerState> &state, long long requestId,
                     const Napi::Array &cmdArray, mpv_node &cmdNode) {
    mpv_handle *handle = state->handle;
    std::string commandName;
    if (cmdArray.Length() > 0 && cmdArray.Get((uint32_t)0).IsString()) {
        commandName = cmdArray.Get((uint32_t)0).As<Napi::String>().Utf8Value();
    }

    auto argString = [&](uint32_t index) -> std::string {
        if (index >= cmdArray.Length() || !cmdArray.Get(index).IsString()) {
            return {};
        }
        return cmdArray.Get(index).As<Napi::String>().Utf8Value();
    };
    auto argInt = [&](uint32_t index, int64_t &out) -> bool {
        if (index >= cmdArray.Length()) {
            return false;
        }
        const Napi::Value value = cmdArray.Get(index);
        if (value.IsNumber()) {
            out = static_cast<int64_t>(value.As<Napi::Number>().DoubleValue());
            return true;
        }
        if (value.IsBigInt()) {
            out = static_cast<int64_t>(value.As<Napi::BigInt>().Int64Value(nullptr));
            return true;
        }
        return false;
    };

    if (commandName == "get_property") {
        const std::string name = argString(1);
        if (name.empty() || cmdArray.Length() != 2) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        mpv_node result = {.format = MPV_FORMAT_NONE};
        const int rc = mpv_get_property(handle, name.c_str(), MPV_FORMAT_NODE, &result);
        sendImmediateReply(state, requestId, rc, rc >= 0 ? &result : nullptr);
        mpv_free_node_contents(&result);
        return;
    }
    if (commandName == "get_property_string") {
        const std::string name = argString(1);
        if (name.empty() || cmdArray.Length() != 2) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        char *result = mpv_get_property_string(handle, name.c_str());
        if (result) {
            mpv_node node = {.format = MPV_FORMAT_STRING, .u.string = result};
            sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, &node);
            mpv_free(result);
        } else {
            mpv_node node = {.format = MPV_FORMAT_NONE};
            sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, &node);
        }
        return;
    }
    if (commandName == "set_property" || commandName == "set_property_string") {
        const std::string name = argString(1);
        if (name.empty() || cmdArray.Length() != 3) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        int rc;
        if (commandName == "set_property") {
            mpv_node valueNode = {.format = MPV_FORMAT_NONE};
            if (!napiValueToNode(cmdArray.Get((uint32_t)2), valueNode)) {
                sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
                return;
            }
            rc = mpv_set_property(handle, name.c_str(), MPV_FORMAT_NODE, &valueNode);
            freeOwnedNode(&valueNode);
        } else {
            const std::string value = cmdArray.Get((uint32_t)2).IsString()
                                          ? cmdArray.Get((uint32_t)2)
                                                .As<Napi::String>()
                                                .Utf8Value()
                                          : cmdArray.Get((uint32_t)2).ToString().Utf8Value();
            rc = mpv_set_property_string(handle, name.c_str(), value.c_str());
        }
        sendImmediateReply(state, requestId, rc, nullptr);
        return;
    }
    if (commandName == "observe_property" || commandName == "observe_property_string") {
        int64_t observerId = 0;
        const std::string name = argString(2);
        if (!argInt(1, observerId) || name.empty() || cmdArray.Length() != 3) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        const mpv_format format =
            commandName == "observe_property" ? MPV_FORMAT_NODE : MPV_FORMAT_STRING;
        const int rc =
            mpv_observe_property(handle, static_cast<uint64_t>(observerId),
                                 name.c_str(), format);
        sendImmediateReply(state, requestId, rc, nullptr);
        return;
    }
    if (commandName == "unobserve_property") {
        int64_t observerId = 0;
        if (!argInt(1, observerId) || cmdArray.Length() != 2) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        const int rc =
            mpv_unobserve_property(handle, static_cast<uint64_t>(observerId));
        sendImmediateReply(state, requestId, rc, nullptr);
        return;
    }
    if (commandName == "client_name") {
        const char *name = mpv_client_name(handle);
        mpv_node node = {.format = MPV_FORMAT_STRING,
                         .u.string = const_cast<char *>(name ? name : "")};
        sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, &node);
        return;
    }
    if (commandName == "get_time_us") {
        mpv_node node = {.format = MPV_FORMAT_INT64,
                         .u.int64 = static_cast<int64_t>(mpv_get_time_us(handle))};
        sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, &node);
        return;
    }
    if (commandName == "get_version") {
        mpv_node node = {.format = MPV_FORMAT_INT64,
                         .u.int64 = static_cast<int64_t>(mpv_client_api_version())};
        sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, &node);
        return;
    }
    if (commandName == "enable_event" || commandName == "disable_event") {
        const std::string eventName = argString(1);
        if (eventName.empty() || cmdArray.Length() != 2) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        int eventIndex = -1;
        if (eventName == "all") {
            for (int n = 0; n < 64; n++) {
                const char *name = mpv_event_name(static_cast<mpv_event_id>(n));
                if (name) {
                    mpv_request_event(handle, static_cast<mpv_event_id>(n),
                                      commandName == "enable_event" ? 1 : 0);
                }
            }
            sendImmediateReply(state, requestId, MPV_ERROR_SUCCESS, nullptr);
            return;
        }
        for (int n = 0; n < 64; n++) {
            const char *name = mpv_event_name(static_cast<mpv_event_id>(n));
            if (name && eventName == name) {
                eventIndex = n;
                break;
            }
        }
        if (eventIndex < 0) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        const int rc = mpv_request_event(handle, static_cast<mpv_event_id>(eventIndex),
                                         commandName == "enable_event" ? 1 : 0);
        sendImmediateReply(state, requestId, rc, nullptr);
        return;
    }
    if (commandName == "request_log_messages") {
        const std::string level = argString(1);
        if (level.empty() || cmdArray.Length() != 2) {
            sendImmediateReply(state, requestId, MPV_ERROR_INVALID_PARAMETER, nullptr);
            return;
        }
        const int rc = mpv_request_log_messages(handle, level.c_str());
        sendImmediateReply(state, requestId, rc, nullptr);
        return;
    }

    // 常规命令：异步执行，回复经 COMMAND_REPLY 事件返回（与 JSON IPC 相同）。
    const int rc =
        mpv_command_node_async(handle, static_cast<uint64_t>(requestId), &cmdNode);
    if (rc < 0) {
        sendImmediateReply(state, requestId, rc, nullptr);
    }
}

#pragma mark - NAPI 导出

Napi::Value IsSupported(const Napi::CallbackInfo &info) {
    return Napi::Boolean::New(info.Env(), true);
}

Napi::Value CreatePlayer(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1) {
        throw Napi::TypeError::New(env, "createPlayer 需要选项对象。");
    }
    const auto state = createPlayerState(env, info[0].As<Napi::Object>());
    {
        std::lock_guard<std::mutex> lock(gSessionsMutex);
        gSessions.emplace(state->id, state);
    }
    return Napi::String::New(env, state->id);
}

std::shared_ptr<PlayerState> getSessionOrThrow(Napi::Env env,
                                               const Napi::CallbackInfo &info,
                                               uint32_t index) {
    if (info.Length() <= index || !info[index].IsString()) {
        throw Napi::TypeError::New(env, "第一个参数必须是会话 id 字符串。");
    }
    const std::string sessionId = info[index].As<Napi::String>().Utf8Value();
    auto state = findSession(sessionId);
    if (!state || state->destroyed.load()) {
        throw Napi::Error::New(env, "播放会话不存在或已销毁：" + sessionId);
    }
    return state;
}

Napi::Value SendCommand(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    const auto state = getSessionOrThrow(env, info, 0);
    if (info.Length() < 3 || !info[1].IsNumber()) {
        throw Napi::TypeError::New(env, "sendCommand 需要 (sessionId, requestId, cmd)。");
    }
    if (!info[2].IsArray()) {
        throw Napi::TypeError::New(env, "sendCommand 的 cmd 必须是数组。");
    }
    const long long requestId =
        static_cast<long long>(info[1].As<Napi::Number>().DoubleValue());
    const Napi::Array cmdArray = info[2].As<Napi::Array>();

    mpv_node cmdNode = {.format = MPV_FORMAT_NONE};
    cmdNode.format = MPV_FORMAT_NODE_ARRAY;
    cmdNode.u.list = static_cast<mpv_node_list *>(calloc(1, sizeof(mpv_node_list)));
    if (!cmdNode.u.list) {
        throw Napi::Error::New(env, "命令内存分配失败。");
    }
    cmdNode.u.list->num = static_cast<int>(cmdArray.Length());
    cmdNode.u.list->values =
        static_cast<mpv_node *>(calloc(cmdArray.Length() ? cmdArray.Length() : 1,
                                       sizeof(mpv_node)));
    if (!cmdNode.u.list->values) {
        free(cmdNode.u.list);
        throw Napi::Error::New(env, "命令内存分配失败。");
    }
    for (uint32_t n = 0; n < cmdArray.Length(); n++) {
        if (!napiValueToNode(cmdArray.Get(n), cmdNode.u.list->values[n])) {
            freeOwnedNode(&cmdNode);
            throw Napi::Error::New(env, "命令参数转换失败。");
        }
    }

    try {
        dispatchCommand(state, requestId, cmdArray, cmdNode);
    } catch (...) {
        freeOwnedNode(&cmdNode);
        throw;
    }
    freeOwnedNode(&cmdNode);
    return env.Undefined();
}

Napi::Value SyncSize(const Napi::CallbackInfo &info) {
    const auto state = getSessionOrThrow(info.Env(), info, 0);
    runOnMainSync(^{
        if (!state->glView || !state->hostView) {
            return;
        }
        state->glView.frame = state->hostView.bounds;
        if (state->glContext) {
            [state->glContext update];
        }
    });
    updateRenderSurfaceMetrics(state);
    // 缩放/恢复时即使暂停（无新帧）也要按新视口重画当前帧。
    state->redrawPending.store(true);
    requestRender(state);
    return info.Env().Undefined();
}

Napi::Value SetRenderVisible(const Napi::CallbackInfo &info) {
    const auto state = getSessionOrThrow(info.Env(), info, 0);
    if (info.Length() < 2 || !info[1].IsBoolean()) {
        throw Napi::TypeError::New(info.Env(), "setRenderVisible 需要 (sessionId, visible)。");
    }
    const bool visible = info[1].As<Napi::Boolean>().Value();
    if (state->renderVisible.exchange(visible) != visible && visible) {
        state->redrawPending.store(true);
        requestRender(state);
    }
    return info.Env().Undefined();
}

Napi::Value DestroyPlayer(const Napi::CallbackInfo &info) {
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        throw Napi::TypeError::New(env, "destroyPlayer 需要会话 id 字符串。");
    }
    const std::string sessionId = info[0].As<Napi::String>().Utf8Value();
    std::shared_ptr<PlayerState> state;
    {
        std::lock_guard<std::mutex> lock(gSessionsMutex);
        const auto it = gSessions.find(sessionId);
        if (it != gSessions.end()) {
            state = it->second;
            gSessions.erase(it);
        }
    }
    destroyState(state);
    return env.Undefined();
}

}  // namespace

#pragma mark - 模块入口

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("isSupported", Napi::Function::New(env, IsSupported));
    exports.Set("createPlayer", Napi::Function::New(env, CreatePlayer));
    exports.Set("sendCommand", Napi::Function::New(env, SendCommand));
    exports.Set("syncSize", Napi::Function::New(env, SyncSize));
    exports.Set("setRenderVisible", Napi::Function::New(env, SetRenderVisible));
    exports.Set("destroyPlayer", Napi::Function::New(env, DestroyPlayer));
    return exports;
}

NODE_API_MODULE(xiaobai_mpv, Init)