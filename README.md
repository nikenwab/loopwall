# Loopwall

Drop in some videos and Loopwall fills your screen with them. It looks at each video's shape, works out the arrangement that makes all of them as large as possible, and loops them forever with nothing else on screen.

![Six looping videos of different shapes filling one screen](docs/loopwall front page.gif)

One 8 MB file for Windows 10 and 11. Nothing to install.

## Download

Get `Loopwall.exe` from the [latest release](https://github.com/nikenwab/loopwall/releases/latest) and run it. See also the [code signing policy](#code-signing-policy).

Loopwall uses Microsoft Edge WebView2, which Windows 11 and most Windows 10 PCs already have. If yours doesn't, Loopwall offers Microsoft's download page.

## Using it

Drop videos or a folder on the window, or click to choose them. You can also drop videos onto `Loopwall.exe` itself. Move the mouse to see the controls.

| Key | What it does |
|---|---|
| Click a video | Hear it, click again to mute |
| `F` or double-click | Full screen on or off |
| `C` | Next view |
| `Space` | Pause or play everything |
| `O` | Add videos |
| `Delete` | Remove the video under the pointer (`Shift` removes all) |
| Arrow keys | Skip 5 seconds, change volume |
| `R` | Restart all together |
| `?` | Show all keys |

**Views**

- **Balanced**: whole frames, as large as possible
- **Maximize Screen Usage**: no black, edges trimmed as little as possible
- **Maximize Video Size**: whole frames, equal space for every video

**Formats**

MP4, MOV, WebM, MKV, GIF and animated WebP play directly. Older ones (AVI, WMV, MPEG, FLV, TS, RealMedia, ProRes, DV and more) are converted when you open them, on your graphics card if it can. Your files are never changed, and converted copies are deleted when you close Loopwall or the next time it starts.

## Privacy

Loopwall has no accounts, ads, updates or tracking, and this program will not transfer any information to other networked systems. It is built on Microsoft Edge WebView2, a part of Windows covered by the [Microsoft privacy statement](https://privacy.microsoft.com/privacystatement).

Settings and working files are kept in `%LOCALAPPDATA%\Loopwall`. To remove Loopwall, delete that folder and `Loopwall.exe`.

## Building

On Ubuntu 24.04, or WSL on Windows (about 10 minutes the first time):

    sudo apt install g++-mingw-w64-x86-64-posix nasm make pkg-config git python3
    ./build.sh          # makes out/Loopwall.exe
    npm test            # arrangement tests
    npm install && npm run test:app   # the real page in Chrome; needs google-chrome, xvfb and ffmpeg

- `web/layout.js`: finds the best arrangement for any mix of shapes
- `web/player.js`, `web/animation.js`: videos, controls, shortcuts, GIF and WebP playback
- `web/host.js`: talks to the Windows side and decides how to convert files
- `host/loopwall.cpp`: the window, file opening and conversions

[How to make a release](docs/RELEASING.md)

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). *(Planned: releases are unsigned until SignPath Foundation accepts the project.)*

- Committers and reviewers: [nikenwab](https://github.com/nikenwab)
- Approvers: [nikenwab](https://github.com/nikenwab)
- Privacy: see [Privacy](#privacy)

## License

[MIT](LICENSE). `Loopwall.exe` includes FFmpeg (LGPL 2.1 or later), libvpx (BSD) and other work listed in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
