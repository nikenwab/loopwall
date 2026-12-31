# What goes into the built-in converter (FFmpeg). Used by build.sh for the one inside
# Loopwall.exe, and by test/app.sh for a Linux twin that the tests run.
# Only what Loopwall can meet: old video and picture formats in; MP4, MKV, PNG and JPEG out.
DEMUX=avi,asf,mpegps,mpegts,mpegvideo,m4v,flv,live_flv,mov,matroska,ogg,rm,mxf,dv,gxf,nut,ivf,h264,hevc,av1,obu,vc1,vc1t,yuv4mpegpipe,h261,h263,wtv,nsv,nuv
VDEC=mpeg1video,mpeg2video,mpegvideo,mpeg4,msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1,flv,h261,h263,h263i,h263p,h264,hevc,vp3,theora,vp5,vp6,vp6a,vp6f,rv10,rv20,rv30,rv40,svq1,svq3,prores,dnxhd,dvvideo,mjpeg,mjpegb,amv,sp5x,cinepak,indeo2,indeo3,indeo4,indeo5,msvideo1,msrle,rawvideo,v210,v410,r210,yuv4,huffyuv,ffvhuff,ffv1,utvideo,lagarith,qtrle,rpza
ADEC=aac,aac_latm,ac3,eac3,dca,truehd,mlp,mp1float,mp2float,mp3float,vorbis,opus,flac,alac,wavpack,ape,tta,wmav1,wmav2,wmapro,wmalossless,wmavoice,cook,sipr,ra_144,ra_288,atrac3,qdm2,qcelp,amrnb,amrwb,gsm,gsm_ms,nellymoser,truespeech,adpcm_ima_wav,adpcm_ima_qt,adpcm_ima_amv,adpcm_ms,adpcm_swf,adpcm_yamaha,adpcm_g726,pcm_alaw,pcm_mulaw,pcm_u8,pcm_s8,pcm_s8_planar,pcm_s16le,pcm_s16be,pcm_s16le_planar,pcm_s16be_planar,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be,pcm_bluray,pcm_dvd
PARSE=aac,aac_latm,ac3,av1,cook,dca,dnxhd,dvaudio,flac,h261,h263,h264,hevc,mjpeg,mlp,mpeg4video,mpegaudio,mpegvideo,opus,prores,rv34,sipr,vc1,vorbis,vp3,vp8,vp9
IMGDEMUX=image2,image_bmp_pipe,image_dds_pipe,image_dpx_pipe,image_exr_pipe,image_hdr_pipe,image_j2k_pipe,image_jpeg_pipe,image_jpegls_pipe,image_pam_pipe,image_pbm_pipe,image_pcx_pipe,image_pfm_pipe,image_pgm_pipe,image_pgmyuv_pipe,image_phm_pipe,image_png_pipe,image_ppm_pipe,image_psd_pipe,image_qoi_pipe,image_sgi_pipe,image_sunrast_pipe,image_tiff_pipe,image_xbm_pipe,image_xpm_pipe,image_xwd_pipe
IMGDEC=bmp,dds,dpx,exr,hdr,jpeg2000,jpegls,pam,pbm,pcx,pfm,pgm,pgmyuv,phm,png,ppm,psd,qoi,sgi,sunrast,targa,tiff,xbm,xpm,xwd
BSF=aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb,vp9_superframe,vp9_superframe_split,av1_frame_merge,extract_extradata,null,mpeg4_unpack_bframes

CONVERTER=(--enable-small --disable-avx512 --disable-avx512icl --disable-xop --disable-fma4 --enable-static --disable-shared
  --disable-everything --disable-autodetect --disable-doc --disable-network --disable-avdevice --disable-ffplay --disable-ffprobe --disable-debug
  --enable-libvpx --enable-zlib --enable-demuxer=$DEMUX,$IMGDEMUX --enable-decoder=$VDEC,$ADEC,$IMGDEC --enable-parser=$PARSE --enable-bsf=$BSF
  --enable-encoder=libvpx_vp8,aac,png,mjpeg --enable-muxer=mp4,matroska,image2 --enable-protocol=file,pipe
  --enable-filter=bwdif,scale,setsar,format,aresample,aformat,null,anull,xstack,crop,transpose,hflip,vflip,rotate)
