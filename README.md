# Loopwall

Drop in some videos and pictures and Loopwall fills your screen with them. It looks at the shape of each, works out the arrangement that makes all of them as large as possible, and loops the videos forever with nothing else on screen.

![Six looping videos of different shapes filling one screen](docs/loopwall.gif)

One 8 MB file for Windows 10 and 11. Nothing to install.

## Download

Get `Loopwall.exe` from the [latest release](https://github.com/nikenwab/loopwall/releases/latest) and run it. See also the [code signing policy](#code-signing-policy).

Loopwall uses Microsoft Edge WebView2, which Windows 11 and most Windows 10 PCs already have. If yours doesn't, Loopwall offers Microsoft's download page.

## Using it

Drop videos, pictures or a folder on the window, or click to choose them. You can also drop them onto `Loopwall.exe` itself. Move the mouse to see the controls.

| Key | What it does |
|---|---|
| Click | Hear it, and in Focus make it larger. Click again to undo |
| Right-click | Replace or remove it |
| `1` `2` `3` | Focus: Manual, Dynamic, Timed |
| `N` | Next one, in Dynamic and Timed Focus |
| `E` | Next edge type |
| `F` or double-click | Full screen on or off |
| `C` | Next wall type |
| `Space` | Pause or play everything |
| `O` | Add videos and pictures |
| `Delete` | Remove the one under the pointer (`Shift` removes all) |
| Arrow keys | Skip 5 seconds, change volume |
| `R` | Restart all together |
| `?` | Show all keys |

**Wall Type**

- **Balanced**: whole frames, as large as possible
- **Maximize Screen Usage**: no black, edges trimmed as little as possible
- **Maximize Media Size**: whole frames, equal space for each
- **Focus**: one gets sound and most of the screen, and the rest move aside
  - **Manual Focus**: you click the one you want
  - **Dynamic Focus**: each video plays to its end, then another takes over at random, until all have had a turn
  - **Timed Focus**: the same, but each gets the **Focus Time**: 5, 10, 30 or 60 seconds, or any time you type

Pictures don't take turns in Focus unless you tick **Give pictures a turn too**. In the other wall types, clicking a video only turns its sound on.

![Manual Focus: each video that is clicked grows while the others move aside](docs/focus.webp)

**Look**

- **Background**: a solid color, an image or a video behind the wall, blurred as much as you like. **Dynamic Blur** fills the empty space with a larger, blurred copy of what's on the wall.
- **Edge type**: Blur softens edges into their neighbours and the background, Rounded rounds the corners. Use either, both or neither, each with a slider for how much.
- **Rearrange Speed**: how quickly everything moves: slow, medium or fast

![Dynamic Blur behind videos with blurred, rounded edges as they rearrange](docs/dynamic-blur.webp)

**Playlist**

- **Default**: only what you add, replace and remove
- **Playlist**: a list of your own, remembered for next time. The ticked ones are on the wall at the start, and their number is how many it holds. One at a time, the **Next Swap** gives its place to whatever has been off the wall longest.
- **All in folder**: the same, with everything in the folder that `Loopwall.exe` is in

**Swap timer** sets how long the Next Swap stays. **Let videos finish** waits for the end of the video, and a video shorter than the timer plays once. **Normalize short videos** loops short ones until the timer is up, always finishing the last loop: with a 30 second timer, an 8 second video plays 4 times.

**Video formats**

MP4, MOV, WebM, MKV, GIF and animated WebP play directly. Older ones (AVI, WMV, MPEG, FLV, TS, RealMedia, ProRes, DV and more) are converted when you open them, on your graphics card if it can. Your files are never changed, and converted copies are deleted when you close Loopwall or the next time it starts.

**Picture formats**

JPEG, PNG, WebP, AVIF, GIF, BMP, ICO and SVG show directly. HEIC (iPhone photos), TIFF, PSD, JPEG 2000, OpenEXR, Radiance HDR, TGA, DDS, QOI and other less common ones are converted when you open them. Camera RAW files show the preview stored inside them. JPEG XL and anything else depend on your version of Windows.

## Privacy

Loopwall has no accounts, ads, updates or tracking, and this program will not transfer any information to other networked systems. It is built on Microsoft Edge WebView2, a part of Windows covered by the [Microsoft privacy statement](https://privacy.microsoft.com/privacystatement).

Settings and working files are kept in `%LOCALAPPDATA%\Loopwall`. To remove Loopwall, delete that folder and `Loopwall.exe`.

## Building

On Ubuntu 24.04, or WSL on Windows (about 10 minutes the first time):

    sudo apt install g++-mingw-w64-x86-64-posix nasm make pkg-config git python3
    ./build.sh          # makes out/Loopwall.exe
    npm test            # arrangement tests
    npm install && npm run test:app   # the real page in Chrome; needs google-chrome, xvfb, ffmpeg, libvpx-dev and zlib1g-dev

- `web/layout.js`: finds the best arrangement for any mix of shapes
- `web/player.js`, `web/animation.js`: videos, pictures, focus, controls, shortcuts, GIF and WebP playback
- `web/host.js`: talks to the Windows side and decides how to convert files
- `web/look.js`: background and edges
- `web/playlist.js`: swapping through more than fits
- `host/loopwall.cpp`: the window, file opening and conversions
- `converter.conf.sh`: which formats the built-in converter knows

[How to make a release](docs/RELEASING.md)

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). *(Planned: releases are unsigned until SignPath Foundation accepts the project.)*

- Committers and reviewers: [nikenwab](https://github.com/nikenwab)
- Approvers: [nikenwab](https://github.com/nikenwab)
- Privacy: see [Privacy](#privacy)

## License

[MIT](LICENSE). `Loopwall.exe` includes FFmpeg (LGPL 2.1 or later), libvpx (BSD), zlib and other work listed in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
