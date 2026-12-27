// xiaobai-player 的原生播放插件仅支持 macOS（进程内 libmpv + NSView 嵌入）。
// 其他平台编译此桩模块：加载不报错，但明确提示不支持，由 TS 层回退到
// mpv 子进程模式。
#include <napi.h>

namespace {

Napi::Value IsSupported(const Napi::CallbackInfo& info) {
  return Napi::Boolean::New(info.Env(), false);
}

Napi::Value CreatePlayer(const Napi::CallbackInfo& info) {
  throw Napi::Error::New(
      info.Env(),
      "xiaobai_mpv 原生插件仅在 macOS 上可用；其他平台请使用 mpv 子进程模式。");
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("isSupported", Napi::Function::New(env, IsSupported));
  exports.Set("createPlayer", Napi::Function::New(env, CreatePlayer));
  return exports;
}

}  // namespace

NODE_API_MODULE(xiaobai_mpv, Init)