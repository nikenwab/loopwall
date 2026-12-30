#!/usr/bin/env bash
# Makes small sample videos in the given folder: player/ (common shapes) and formats/ (one of each kind).
set -euo pipefail
D=$1; mkdir -p "$D/player" "$D/formats"
v() { ffmpeg -y -nostdin -v error -f lavfi -i "testsrc2=s=$2:r=25:d=$3" -f lavfi -i "sine=f=440:d=$3" -shortest "${@:4}" "$1"; }
s() { ffmpeg -y -nostdin -v error -f lavfi -i "testsrc2=s=$2:r=20:d=$3" "${@:4}" "$1"; }
H="-c:v libx264 -pix_fmt yuv420p"
cd "$D/player"
v wide1.mp4 1280x720 3 $H -c:a aac; v wide2.mp4 1920x1080 4 $H -c:a aac; v tall1.mp4 720x1280 2 $H -c:a aac; v tall2.mp4 1080x1920 3 $H -c:a aac
v square.mp4 800x800 2 $H -c:a aac; v cinema.webm 1280x536 3 -c:v libvpx-vp9 -deadline realtime -c:a libopus; v 'odd name #1 100%.mkv' 640x480 3 $H -c:a aac
s silent.mp4 1024x768 2 $H; echo junk > broken.mp4
cd ../formats
v a.wmv 640x480 2 -c:v wmv2 -b:v 3M -c:a wmav2; v b.mpg 640x480 2 -c:v mpeg2video -b:v 4M -c:a mp2; v c.flv 640x480 2 -c:v flv1 -b:v 3M -c:a mp3 -ar 44100
v d-ts.ts 640x480 2 $H -c:a ac3; v e-prores.mov 640x480 2 -c:v prores_ks -c:a pcm_s16le; v f-10bit.mkv 640x480 2 -c:v libx264 -pix_fmt yuv420p10le -c:a aac
v g-ac3.mkv 640x480 2 $H -c:a ac3; v h-xvid.avi 640x480 2 -c:v mpeg4 -vtag XVID -vf setsar=4/3 -c:a mp3
s i.gif 300x400 2; s j.webp 400x300 2 -c:v libwebp_anim; s k.png 300x300 1 -f apng; s l-still.png 300x300 1 -frames:v 1; s o.jpg 300x300 1 -frames:v 1
cp ../player/wide1.mp4 m-really-mp4.gif; echo hello > n.txt
