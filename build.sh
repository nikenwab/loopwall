#!/usr/bin/env bash
# Builds out/Loopwall.exe. Runs on Debian/Ubuntu (WSL works too). First run takes ~10 minutes.
#   sudo apt install g++-mingw-w64-x86-64-posix nasm make pkg-config git python3
set -euo pipefail
cd "$(dirname "$0")"; ROOT=$PWD; W=$ROOT/work; X=x86_64-w64-mingw32-; mkdir -p "$W" out

get() { # folder, address, exact commit
  [ -d "$W/$1" ] && return
  git init -q "$W/$1"; git -C "$W/$1" fetch -q --depth 1 "$2" "$3"; git -C "$W/$1" checkout -q FETCH_HEAD
}
get ffmpeg   https://github.com/FFmpeg/FFmpeg           b591b1fc0f69af869a2462963b96ef8aeeb456b6
get nvheaders https://github.com/FFmpeg/nv-codec-headers f2053071ea93137255b6dcf42e9b4c9e0965a44e
get zlib     https://github.com/madler/zlib             51b7f2abdade71cd9bb0e7a373ef2610ec6f9daf
get libvpx   https://github.com/webmproject/libvpx     6df3ec34557879fff673706f4a1d9fbd0f3a6f0e

if [ ! -f "$W/libs/lib/libvpx.a" ]; then # the VP8 encoder and nothing else
  make -C "$W/nvheaders" PREFIX="$W/libs" install >/dev/null
  mkdir -p "$W/vpxbuild"; cd "$W/vpxbuild"
  CROSS=$X CC=${X}gcc-posix CXX=${X}g++-posix ../libvpx/configure --target=x86_64-win64-gcc --prefix="$W/libs" --as=nasm \
    --enable-static --disable-shared --disable-vp9 --disable-vp8-decoder --disable-examples --disable-tools --disable-docs \
    --disable-unit-tests --disable-webm-io --disable-libyuv --disable-avx512 --enable-small > configure.log
  make -j"$(nproc)" install > make.log 2>&1 || { tail -20 make.log; exit 1; }
  cd "$ROOT"
fi

if [ ! -f "$W/libs/lib/libz.a" ]; then # for compressed TIFF, PNG and EXR pictures
  cp "$W"/zlib/{adler32,compress,crc32,deflate,infback,inffast,inflate,inftrees,trees,uncompr,zutil}.c "$W"/zlib/*.h "$W/libs/" 2>/dev/null || true
  (cd "$W/libs" && for f in adler32 compress crc32 deflate infback inffast inflate inftrees trees uncompr zutil; do ${X}gcc-posix -Os -ffunction-sections -c $f.c -o $f.o; done
   ${X}ar rcs lib/libz.a ./*.o && mkdir -p include && cp zlib.h zconf.h include/ && rm -f ./*.c ./*.h ./*.o)
fi

. "$ROOT/converter.conf.sh"
if [ ! -f "$W/build/ffmpeg.exe" ]; then
  mkdir -p "$W/build"; cd "$W/build"
  PKG_CONFIG_PATH=$W/libs/lib/pkgconfig PKG_CONFIG_LIBDIR=$W/libs/lib/pkgconfig ../ffmpeg/configure "${CONVERTER[@]}" \
    --arch=x86_64 --target-os=mingw32 --cross-prefix=$X --cc=${X}gcc-posix --cxx=${X}g++-posix --pkg-config=pkg-config --pkg-config-flags=--static \
    --enable-w32threads --disable-pthreads --enable-d3d11va --enable-mediafoundation --enable-ffnvcodec --enable-nvenc --enable-encoder=h264_nvenc,h264_mf \
    --extra-cflags="-ffunction-sections -I$W/libs/include" --extra-ldflags="-static -Wl,--gc-sections -L$W/libs/lib" > configure.log
  make -j"$(nproc)" ffmpeg.exe V=1 > make.log 2>&1 || { tail -20 make.log; exit 1; }
  cd "$ROOT"
fi

# The app: page, icon and converter all inside one program.
VERSION=$(cat VERSION)
python3 inline.py out/app.html "$VERSION"
printf '#define VERSION_NUMBERS %s,0\n#define VERSION_TEXT "%s"\n' "${VERSION//./,}" "$VERSION" > out/version.h
${X}g++-posix -std=c++17 -Os -Wall -Wno-unknown-pragmas -fno-exceptions -fno-rtti -ffunction-sections -c host/loopwall.cpp -o out/host.o
(cd host && ${X}windres app.rc -O coff -o ../out/res.o)
${X}objcopy --redefine-sym main=ffmpeg_main "$W/build/fftools/ffmpeg.o" out/ffmpeg_main.o
cd "$W/build"
LINK=$(grep -- "-o ffmpeg_g.exe" make.log | tail -1) # FFmpeg's own link command, with the app added
LINK=${LINK/fftools\/ffmpeg.o/$ROOT/out/ffmpeg_main.o}
LINK=${LINK/-o ffmpeg_g.exe/-o $ROOT/out/Loopwall.exe -s -mwindows $ROOT/out/host.o $ROOT/out/res.o}
LINK=${LINK/-e,mainCRTStartup/-e,WinMainCRTStartup}
eval "$LINK -lstdc++ -ldwmapi -lshlwapi -lshell32 -lole32 -loleaut32 -luuid -ladvapi32 -lgdi32 -lwindowscodecs -lpropsys"
cd "$ROOT"; rm -f out/*.o; ls -l out/Loopwall.exe
