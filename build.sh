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

# The converter: only what Loopwall can meet. Old video formats in, MP4/MKV out.
DEMUX=avi,asf,mpegps,mpegts,mpegvideo,m4v,flv,live_flv,mov,matroska,ogg,rm,mxf,dv,gxf,nut,ivf,h264,hevc,av1,obu,vc1,vc1t,yuv4mpegpipe,h261,h263,wtv,nsv,nuv
VDEC=mpeg1video,mpeg2video,mpegvideo,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1,flv,h261,h263,h263i,h263p,h264,hevc,vp3,theora,vp5,vp6,vp6a,vp6f,rv10,rv20,rv30,rv40,svq1,svq3,prores,dnxhd,dvvideo,mjpeg,mjpegb,amv,sp5x,cinepak,indeo2,indeo3,indeo4,indeo5,msvideo1,msrle,rawvideo,v210,v410,r210,yuv4,huffyuv,ffvhuff,ffv1,utvideo,lagarith,qtrle,rpza
ADEC=aac,aac_latm,ac3,eac3,dca,truehd,mlp,mp1float,mp2float,mp3float,vorbis,opus,flac,alac,wavpack,ape,tta,wmav1,wmav2,wmapro,wmalossless,wmavoice,cook,sipr,ra_144,ra_288,atrac3,qdm2,qcelp,amrnb,amrwb,gsm,gsm_ms,nellymoser,truespeech,adpcm_ima_wav,adpcm_ima_qt,adpcm_ima_amv,adpcm_ms,adpcm_swf,adpcm_yamaha,adpcm_g726,pcm_alaw,pcm_mulaw,pcm_u8,pcm_s8,pcm_s8_planar,pcm_s16le,pcm_s16be,pcm_s16le_planar,pcm_s16be_planar,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be,pcm_bluray,pcm_dvd
PARSE=aac,aac_latm,ac3,av1,cook,dca,dnxhd,dvaudio,flac,h261,h263,h264,hevc,mjpeg,mlp,mpeg4video,mpegaudio,mpegvideo,opus,prores,rv34,sipr,vc1,vorbis,vp3,vp8,vp9
BSF=aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb,vp9_superframe,vp9_superframe_split,av1_frame_merge,extract_extradata,null,mpeg4_unpack_bframes
if [ ! -f "$W/build/ffmpeg.exe" ]; then
  mkdir -p "$W/build"; cd "$W/build"
  PKG_CONFIG_PATH=$W/libs/lib/pkgconfig PKG_CONFIG_LIBDIR=$W/libs/lib/pkgconfig ../ffmpeg/configure \
    --arch=x86_64 --target-os=mingw32 --cross-prefix=$X --cc=${X}gcc-posix --cxx=${X}g++-posix --pkg-config=pkg-config --pkg-config-flags=--static \
    --enable-small --disable-avx512 --disable-avx512icl --disable-xop --disable-fma4 --enable-static --disable-shared \
    --disable-everything --disable-autodetect --disable-doc --disable-network --disable-avdevice --disable-ffplay --disable-ffprobe --disable-debug \
    --enable-w32threads --disable-pthreads --enable-libvpx --enable-d3d11va --enable-mediafoundation --enable-ffnvcodec --enable-nvenc \
    --enable-encoder=h264_nvenc,h264_mf,libvpx_vp8,aac --enable-demuxer=$DEMUX --enable-decoder=$VDEC,$ADEC --enable-parser=$PARSE --enable-bsf=$BSF \
    --enable-muxer=mp4,matroska --enable-protocol=file,pipe --enable-filter=bwdif,scale,setsar,format,aresample,aformat,null,anull \
    --extra-cflags=-ffunction-sections --extra-ldflags='-static -Wl,--gc-sections' > configure.log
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
eval "$LINK -lstdc++ -ldwmapi -lshlwapi -lshell32 -lole32 -loleaut32 -luuid -ladvapi32 -lgdi32"
cd "$ROOT"; rm -f out/*.o; ls -l out/Loopwall.exe
