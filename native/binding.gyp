{
  "targets": [
    {
      "target_name": "xiaobai_mpv",
      "sources": [
        "<!@(node -p \"process.platform === 'darwin' ? 'src/xiaobai_mpv.mm' : 'src/stub.cc'\")"
      ],
      "include_dirs": [
        "<!@(node -p \"require('node-addon-api').include\")",
        "<!(node -p \"process.env.XIAOBAI_LIBMPV_INCLUDE_DIR || '/opt/homebrew/include'\")"
      ],
      "defines": [
        "NAPI_CPP_EXCEPTIONS",
        "GL_SILENCE_DEPRECATION"
      ],
      "cflags_cc": [
        "-std=c++20",
        "-fexceptions"
      ],
      "conditions": [
        [
          "OS=='mac'",
          {
            "xcode_settings": {
              "CLANG_CXX_LANGUAGE_STANDARD": "c++20",
              "CLANG_ENABLE_OBJC_ARC": "YES",
              "GCC_ENABLE_CPP_EXCEPTIONS": "YES",
              "MACOSX_DEPLOYMENT_TARGET": "11.0",
              "OTHER_LDFLAGS": [
                "-Wl,-rpath,@loader_path/lib"
              ]
            },
            "libraries": [
              "-framework AppKit",
              "-framework CoreVideo",
              "-framework Foundation",
              "-framework OpenGL",
              "<!(node -e \"const path = require('path'); const dir = process.env.XIAOBAI_LIBMPV_LIBRARY_DIR || '/opt/homebrew/lib'; const lib = process.env.XIAOBAI_LIBMPV_LIBRARY || 'libmpv.2.dylib'; process.stdout.write(path.join(dir, lib))\")"
            ]
          }
        ]
      ]
    }
  ]
}