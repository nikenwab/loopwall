/*
 * Loopwall for Windows: one window around the browser engine that Windows
 * already includes (WebView2). The page in web/ does the arranging and
 * playing; this program opens files, goes full screen and runs conversions.
 *
 * The converter (FFmpeg) is linked in. To convert, the program starts a second
 * copy of itself with LOOPWALL_CONVERT set, which behaves as plain ffmpeg.exe.
 */
#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <dwmapi.h>
#include <shobjidl.h>
#include <wincodec.h>
#include <propvarutil.h>
#include <stdlib.h>
#include <map>
#include <set>
#include <string>
#include <vector>
#include <algorithm>
#include "WebView2.h"

using std::wstring;
using std::vector;

extern "C" int ffmpeg_main(int argc, char **argv);

// Newer than the generated header; layout from the published WebView2 definitions.
MIDL_INTERFACE("f2c19559-6bc1-4583-a757-90021be9afec") WVFile : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_Path(LPWSTR *value) = 0;
};
MIDL_INTERFACE("0f36fd87-4f69-4415-98da-888f89fb9a33") WVObjects : public IUnknown {
  virtual HRESULT STDMETHODCALLTYPE get_Count(UINT32 *value) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetValueAtIndex(UINT32 index, IUnknown **value) = 0;
};
MIDL_INTERFACE("06fc7ab7-c90c-4297-9389-33ca01cf6d5e") WVMessageArgs2 : public ICoreWebView2WebMessageReceivedEventArgs {
  virtual HRESULT STDMETHODCALLTYPE get_AdditionalObjects(WVObjects **value) = 0;
};
__CRT_UUID_DECL(WVFile, 0xf2c19559, 0x6bc1, 0x4583, 0xa7, 0x57, 0x90, 0x02, 0x1b, 0xe9, 0xaf, 0xec)
__CRT_UUID_DECL(WVObjects, 0x0f36fd87, 0x4f69, 0x4415, 0x98, 0xda, 0x88, 0x8f, 0x89, 0xfb, 0x9a, 0x33)
__CRT_UUID_DECL(WVMessageArgs2, 0x06fc7ab7, 0xc90c, 0x4297, 0x93, 0x89, 0x33, 0xca, 0x01, 0xcf, 0x6d, 0x5e)

static const wchar_t CLASS_NAME[] = L"LoopwallWindow";
enum { WM_FROM_PAGE = WM_APP + 1, WM_TO_PAGE };
enum { ID_ICON = 1, ID_PAGE = 100 };

static HINSTANCE inst;
static HWND win;
static ICoreWebView2Controller *controller;
static ICoreWebView2 *web;
static wstring dataDir, tempDir;      // both end in a backslash
static vector<wstring> startFiles;
static bool pageReady, fullscreen;
static WINDOWPLACEMENT placed = { sizeof placed };

// ---------- small helpers ----------

static vector<wstring> split(const wstring &s, wchar_t by) {
  vector<wstring> out;
  size_t a = 0, b;
  while ((b = s.find(by, a)) != wstring::npos) { out.push_back(s.substr(a, b - a)); a = b + 1; }
  out.push_back(s.substr(a));
  return out;
}

static wstring fromUtf8(const char *s, int n) {
  wstring w(MultiByteToWideChar(CP_UTF8, 0, s, n, nullptr, 0), 0);
  if (!w.empty()) MultiByteToWideChar(CP_UTF8, 0, s, n, &w[0], (int)w.size());
  return w;
}

static void stop(const wchar_t *what, HRESULT hr) {
  wchar_t text[512];
  wsprintfW(text, L"%s\n\nError code: 0x%08X", what, (unsigned)hr);
  MessageBoxW(win, text, L"Loopwall", MB_ICONERROR);
  ExitProcess(1);
}

static void noEngine() {
  if (MessageBoxW(win, L"Loopwall uses Microsoft Edge WebView2, a part of Windows that is missing or out of date on this PC.\n\n"
                       L"Open Microsoft's free download page?", L"Loopwall", MB_ICONINFORMATION | MB_YESNO) == IDYES)
    ShellExecuteW(nullptr, L"open", L"https://developer.microsoft.com/microsoft-edge/webview2/consumer/", nullptr, nullptr, SW_SHOWNORMAL);
  ExitProcess(1);
}

// Everything sent to the page goes through the window's thread.
static void toPage(const wstring &s) { PostMessageW(win, WM_TO_PAGE, 0, (LPARAM) new wstring(s)); }

// ---------- finding videos and pictures ----------

static const wchar_t VIDEOS[] =
  L".mp4.m4v.mov.webm.mkv.ogv.3gp.3g2.avi.divx.wmv.asf.mpg.mpeg.m2v.vob.ts.mts.m2ts.flv.f4v.rm.rmvb.mxf.dv.y4m.";

static const wchar_t PICTURES[] =
  L".jpg.jpeg.jpe.jfif.png.apng.gif.webp.avif.jxl.heic.heif.hif.avci.bmp.dib.ico.cur.svg.tif.tiff.psd.tga.exr.hdr.jp2.j2k.jpf.jpx.j2c.jpc.jls"
  L".jxr.wdp.hdp.qoi.dds.pcx.dpx.ppm.pgm.pbm.pnm.pam.pfm.sgi.rgb.bw.ras.xbm.xpm.xwd"
  L".3fr.arw.cr2.cr3.dcr.dng.erf.gpr.iiq.kdc.mrw.nef.nrw.orf.pef.raf.raw.rw2.rwl.sr2.srf.srw.x3f.";

static bool endsWithOneOf(const wchar_t *name, const wchar_t *list) {
  const wchar_t *dot = PathFindExtensionW(name);
  if (!*dot || lstrlenW(dot) > 6) return false;
  wstring e = wstring(dot) + L".";
  CharLowerBuffW(&e[0], (DWORD)e.size());
  return wcsstr(list, e.c_str()) != nullptr;
}

// Go by a file's first bytes, since names lie (many ".gif" downloads are WebP or MP4).
static const wchar_t *imageType(const wstring &path) {
  HANDLE f = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (f == INVALID_HANDLE_VALUE) return L"";
  char b[16] = {};
  DWORD n = 0;
  ReadFile(f, b, 16, &n, nullptr);
  CloseHandle(f);
  if (!memcmp(b, "GIF8", 4)) return L"image/gif";
  if (!memcmp(b, "RIFF", 4) && !memcmp(b + 8, "WEBP", 4)) return L"image/webp";
  if (!memcmp(b, "\x89PNG", 4)) return L"image/png";
  if (!memcmp(b, "\xff\xd8\xff", 3)) return L"image/jpeg";
  if (!memcmp(b + 4, "ftypavif", 8) || !memcmp(b + 4, "ftypavis", 8)) return L"image/avif";
  for (const char *brand : { "heic", "heix", "heim", "heis", "mif1" })
    if (!memcmp(b + 4, "ftyp", 4) && !memcmp(b + 8, brand, 4)) return L"image";
  // The rest go by name, except names whose real files were all caught above.
  if (endsWithOneOf(path.c_str(), L".jpg.jpeg.jpe.jfif.png.apng.gif.webp.avif.")) return L"";
  return endsWithOneOf(path.c_str(), PICTURES) ? L"image" : L"";
}

// "path<tab>kind of picture, or nothing for a video<tab>size". `most`: how many to take from one folder.
static wstring listVideos(const vector<wstring> &paths, size_t most = 40) {
  wstring out;
  auto one = [&](const wstring &p) {
    WIN32_FILE_ATTRIBUTE_DATA d = {};
    GetFileAttributesExW(p.c_str(), GetFileExInfoStandard, &d);
    out += L"\n" + p + L"\t" + imageType(p) + L"\t" + std::to_wstring(((unsigned long long)d.nFileSizeHigh << 32) | d.nFileSizeLow);
  };
  for (const wstring &p : paths) {
    DWORD a = p.empty() ? INVALID_FILE_ATTRIBUTES : GetFileAttributesW(p.c_str());
    if (a == INVALID_FILE_ATTRIBUTES) continue;
    if (!(a & FILE_ATTRIBUTE_DIRECTORY)) { one(p); continue; }
    wstring dir = p.back() == L'\\' ? p : p + L"\\";
    vector<wstring> names;
    WIN32_FIND_DATAW d;
    HANDLE h = FindFirstFileW((dir + L"*").c_str(), &d);
    if (h == INVALID_HANDLE_VALUE) continue;
    do {
      if (!(d.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_HIDDEN)) && (endsWithOneOf(d.cFileName, VIDEOS) || endsWithOneOf(d.cFileName, PICTURES))) names.push_back(d.cFileName);
    } while (FindNextFileW(h, &d));
    FindClose(h);
    std::sort(names.begin(), names.end(), [](const wstring &x, const wstring &y) { return StrCmpLogicalW(x.c_str(), y.c_str()) < 0; });
    for (size_t i = 0; i < names.size() && i < most; i++) one(dir + names[i]);
  }
  return out;
}

static wstring ownFolder() { // the one this program is in
  wchar_t self[MAX_PATH * 4] = {};
  GetModuleFileNameW(nullptr, self, ARRAYSIZE(self) - 1);
  wstring p = self;
  size_t cut = p.find_last_of(L'\\');
  return cut == wstring::npos ? p : p.substr(0, cut + 1);
}

// only: L"picture" or L"video" for one of those, L"one" for one of anything, else any number of anything
static vector<wstring> browse(const wstring &only) {
  vector<wstring> out;
  IFileOpenDialog *d = nullptr;
  if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d)))) return out;
  auto masks = [](const wchar_t *list) { // ".a.b." to "*.a;*.b"
    wstring m = L"*";
    for (const wchar_t *c = list; *c && c[1]; c++) {
      if (*c == L'.' && c != list) m += L";*";
      m += *c;
    }
    return m;
  };
  wstring v = masks(VIDEOS), p = masks(PICTURES), both = v + L";" + p;
  COMDLG_FILTERSPEC any[] = { { L"Videos and pictures", both.c_str() }, { L"Videos", v.c_str() }, { L"Pictures", p.c_str() }, { L"All files", L"*.*" } };
  COMDLG_FILTERSPEC one[] = { only == L"video" ? any[1] : any[2], any[3] };
  FILEOPENDIALOGOPTIONS o = 0;
  d->GetOptions(&o);
  d->SetOptions(o | (only.empty() ? FOS_ALLOWMULTISELECT : FILEOPENDIALOGOPTIONS(0)) | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM);
  d->SetTitle(only.empty() ? L"Choose videos and pictures" : only == L"one" ? L"Choose a replacement" : L"Choose a background");
  if (only.empty() || only == L"one") d->SetFileTypes(ARRAYSIZE(any), any); else d->SetFileTypes(ARRAYSIZE(one), one);
  IShellItemArray *items = nullptr;
  if (SUCCEEDED(d->Show(win)) && SUCCEEDED(d->GetResults(&items))) {
    DWORD n = 0;
    items->GetCount(&n);
    for (DWORD i = 0; i < n; i++) {
      IShellItem *it = nullptr;
      LPWSTR p = nullptr;
      if (FAILED(items->GetItemAt(i, &it))) continue;
      if (SUCCEEDED(it->GetDisplayName(SIGDN_FILESYSPATH, &p))) { out.push_back(p); CoTaskMemFree(p); }
      it->Release();
    }
    items->Release();
  }
  d->Release();
  return out;
}

// ---------- conversions ----------

struct Job { wstring id, command; };
static CRITICAL_SECTION jobLock;
static std::map<wstring, HANDLE> jobs;  // id -> process, or null before it has started
static std::set<wstring> killed;
static HANDLE jobGroup;                 // ends every conversion if this program goes away

static wstring quoted(const wstring &a) { // the standard Windows rules for one argument
  if (!a.empty() && a.find_first_of(L" \t\n\v\"") == wstring::npos) return a;
  wstring out = L"\"";
  size_t slashes = 0;
  for (wchar_t c : a) {
    if (c == L'\\') { slashes++; continue; }
    out.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
    slashes = 0;
    out += c;
  }
  out.append(slashes * 2, L'\\');
  return out + L"\"";
}

struct Tail { HANDLE pipe; std::string text; };
static DWORD WINAPI readTail(void *p) { // keeps the last part of the converter's messages
  Tail *t = (Tail *)p;
  char b[4096];
  DWORD n;
  while (ReadFile(t->pipe, b, sizeof b, &n, nullptr) && n) {
    t->text.append(b, n);
    if (t->text.size() > 40000) t->text.erase(0, t->text.size() - 20000);
  }
  return 0;
}

static DWORD WINAPI runJob(void *p) {
  Job *job = (Job *)p;
  wstring head = L"\n" + job->id + L"\n";
  HANDLE outR = nullptr, outW = nullptr, errR = nullptr, errW = nullptr, nul;
  SECURITY_ATTRIBUTES inherit = { sizeof inherit, nullptr, TRUE };
  STARTUPINFOW si = { sizeof si };
  PROCESS_INFORMATION pi = {};
  DWORD code = (DWORD)-1;
  Tail tail;

  // Under the lock, so that two conversions starting together can't inherit
  // each other's pipes (which would keep one waiting for the other to end).
  EnterCriticalSection(&jobLock);
  CreatePipe(&outR, &outW, &inherit, 0);
  CreatePipe(&errR, &errW, &inherit, 0);
  SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(errR, HANDLE_FLAG_INHERIT, 0);
  nul = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, nullptr);
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = nul;
  si.hStdOutput = outW;
  si.hStdError = errW;
  wchar_t self[MAX_PATH * 4];
  GetModuleFileNameW(nullptr, self, ARRAYSIZE(self));
  bool ok = !killed.count(job->id) &&
    CreateProcessW(self, &job->command[0], nullptr, nullptr, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | BELOW_NORMAL_PRIORITY_CLASS, nullptr, nullptr, &si, &pi);
  if (ok) {
    AssignProcessToJobObject(jobGroup, pi.hProcess);
    jobs[job->id] = pi.hProcess;
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
  }
  CloseHandle(outW);
  CloseHandle(errW);
  if (nul != INVALID_HANDLE_VALUE) CloseHandle(nul);
  LeaveCriticalSection(&jobLock);

  if (ok) {
    tail.pipe = errR;
    HANDLE reader = CreateThread(nullptr, 0, readTail, &tail, 0, nullptr);
    std::string rest;
    char b[2048];
    DWORD n;
    while (ReadFile(outR, b, sizeof b, &n, nullptr) && n) {
      rest.append(b, n);
      size_t e;
      while ((e = rest.find('\n')) != std::string::npos) {
        if (!rest.compare(0, 12, "out_time_us=")) toPage(L"out" + head + fromUtf8(rest.data(), (int)(e && rest[e - 1] == '\r' ? e - 1 : e)));
        rest.erase(0, e + 1);
      }
    }
    if (reader) { WaitForSingleObject(reader, INFINITE); CloseHandle(reader); }
    WaitForSingleObject(pi.hProcess, INFINITE);
    GetExitCodeProcess(pi.hProcess, &code);
  }
  EnterCriticalSection(&jobLock);
  jobs.erase(job->id);
  killed.erase(job->id);
  if (ok) CloseHandle(pi.hProcess);
  LeaveCriticalSection(&jobLock);
  CloseHandle(outR);
  CloseHandle(errR);
  toPage(L"done" + head + std::to_wstring((int)code) + L"\n" + fromUtf8(tail.text.data(), (int)tail.text.size()));
  delete job;
  return 0;
}

// ---------- pictures read by Windows itself ----------

// Anything Windows has a reader for (TIFF, JPEG XR, and whatever is installed,
// such as HEIF and camera RAW), saved upright as a PNG the page can show.
static HRESULT savePicture(const wstring &in, const wstring &out) {
  const UINT MOST = 7680;
  IWICImagingFactory *wic = nullptr;
  IWICBitmapDecoder *dec = nullptr;
  IWICBitmapFrameDecode *frame = nullptr;
  IWICMetadataQueryReader *meta = nullptr;
  IWICBitmapScaler *scaler = nullptr;
  IWICFormatConverter *conv = nullptr;
  IWICBitmap *bitmap = nullptr;
  IWICBitmapFlipRotator *turner = nullptr;
  IWICStream *file = nullptr;
  IWICBitmapEncoder *enc = nullptr;
  IWICBitmapFrameEncode *page = nullptr;
  WICBitmapTransformOptions turn = WICBitmapTransformRotate0;
  WICPixelFormatGUID format = GUID_WICPixelFormat32bppBGRA;
  UINT w = 0, h = 0;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
  if (SUCCEEDED(hr)) hr = wic->CreateDecoderFromFilename(in.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &dec);
  if (SUCCEEDED(hr)) hr = dec->GetFrame(0, &frame);
  if (SUCCEEDED(hr)) hr = frame->GetSize(&w, &h);
  if (SUCCEEDED(hr) && (!w || !h)) hr = E_FAIL;
  if (SUCCEEDED(hr) && SUCCEEDED(frame->GetMetadataQueryReader(&meta))) {
    PROPVARIANT v;
    PropVariantInit(&v);
    if (SUCCEEDED(meta->GetMetadataByName(L"System.Photo.Orientation", &v)) && v.vt == VT_UI2)
      turn = v.uiVal == 3 ? WICBitmapTransformRotate180 : v.uiVal == 6 ? WICBitmapTransformRotate90 : v.uiVal == 8 ? WICBitmapTransformRotate270 : turn;
    PropVariantClear(&v);
  }
  IWICBitmapSource *from = frame;
  if (SUCCEEDED(hr) && (w > MOST || h > MOST)) {
    double k = double(MOST) / (w > h ? w : h);
    UINT sw = UINT(w * k), sh = UINT(h * k);
    hr = wic->CreateBitmapScaler(&scaler);
    if (SUCCEEDED(hr)) hr = scaler->Initialize(from, sw ? sw : 1, sh ? sh : 1, WICBitmapInterpolationModeFant);
    from = scaler;
  }
  if (SUCCEEDED(hr)) hr = wic->CreateFormatConverter(&conv);
  if (SUCCEEDED(hr)) hr = conv->Initialize(from, format, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom);
  from = conv;
  if (SUCCEEDED(hr) && turn != WICBitmapTransformRotate0) { // turning reads across rows, so from memory
    hr = wic->CreateBitmapFromSource(from, WICBitmapCacheOnLoad, &bitmap);
    if (SUCCEEDED(hr)) hr = wic->CreateBitmapFlipRotator(&turner);
    if (SUCCEEDED(hr)) hr = turner->Initialize(bitmap, turn);
    from = turner;
  }
  if (SUCCEEDED(hr)) hr = from->GetSize(&w, &h);
  if (SUCCEEDED(hr)) hr = wic->CreateStream(&file);
  if (SUCCEEDED(hr)) hr = file->InitializeFromFilename(out.c_str(), GENERIC_WRITE);
  if (SUCCEEDED(hr)) hr = wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc);
  if (SUCCEEDED(hr)) hr = enc->Initialize(file, WICBitmapEncoderNoCache);
  if (SUCCEEDED(hr)) hr = enc->CreateNewFrame(&page, nullptr);
  if (SUCCEEDED(hr)) hr = page->Initialize(nullptr);
  if (SUCCEEDED(hr)) hr = page->SetSize(w, h);
  if (SUCCEEDED(hr)) hr = page->SetPixelFormat(&format);
  if (SUCCEEDED(hr)) hr = page->WriteSource(from, nullptr);
  if (SUCCEEDED(hr)) hr = page->Commit();
  if (SUCCEEDED(hr)) hr = enc->Commit();
  IUnknown *all[] = { page, enc, file, turner, bitmap, conv, scaler, meta, frame, dec, wic };
  for (IUnknown *u : all) if (u) u->Release();
  return hr;
}

struct Picture { wstring id, in, out; };
static DWORD WINAPI runPicture(void *p) {
  Picture *pic = (Picture *)p;
  HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  if (SUCCEEDED(hr)) { hr = savePicture(pic->in, pic->out); CoUninitialize(); }
  toPage(L"done\n" + pic->id + (SUCCEEDED(hr) ? L"\n0\n" : L"\n1\n"));
  delete pic;
  return 0;
}

static void removeFolder(const wstring &dir) { // our own temporary folders only; they hold no subfolders
  WIN32_FIND_DATAW d;
  HANDLE h = FindFirstFileW((dir + L"*").c_str(), &d);
  if (h == INVALID_HANDLE_VALUE) return;
  do if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) DeleteFileW((dir + d.cFileName).c_str()); while (FindNextFileW(h, &d));
  FindClose(h);
  RemoveDirectoryW(dir.substr(0, dir.size() - 1).c_str());
}

static void setUpFolders() {
  PWSTR local = nullptr;
  if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) stop(L"Loopwall couldn't find your app data folder.", E_FAIL);
  dataDir = wstring(local) + L"\\Loopwall\\";
  CoTaskMemFree(local);
  // Only one Loopwall runs at a time, so any old conversions are leftovers.
  tempDir = dataDir + L"Converted\\";
  removeFolder(tempDir);
  CreateDirectoryW(dataDir.substr(0, dataDir.size() - 1).c_str(), nullptr);
  CreateDirectoryW(tempDir.substr(0, tempDir.size() - 1).c_str(), nullptr);
}

// ---------- the window ----------

static void setFullscreen(bool on) {
  if (on == fullscreen) return;
  fullscreen = on;
  DWORD style = GetWindowLongW(win, GWL_STYLE);
  if (on) {
    MONITORINFO m = { sizeof m };
    GetWindowPlacement(win, &placed);
    GetMonitorInfoW(MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST), &m);
    SetWindowLongW(win, GWL_STYLE, style & ~WS_OVERLAPPEDWINDOW);
    SetWindowPos(win, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
  } else {
    SetWindowLongW(win, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
    SetWindowPlacement(win, &placed);
    SetWindowPos(win, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
  }
  if (pageReady) toPage(on ? L"full\n1" : L"full\n0");
}

// Only ever a file directly inside our own folder of conversions.
static bool isOurs(const wstring &path) {
  return !path.compare(0, tempDir.size(), tempDir) && path.find_first_of(L"\\/", tempDir.size()) == wstring::npos;
}

static void fromPage(const wstring &message) {
  vector<wstring> f = split(message, L'\n');
  const wstring &cmd = f[0];
  if (cmd == L"ready" && f.size() > 1) {
    pageReady = true;
    toPage(L"hello\n" + f[1] + (fullscreen ? L"\n1\n" : L"\n0\n") + tempDir + listVideos(startFiles));
    startFiles.clear();
  } else if (cmd == L"browse" && f.size() > 1) {
    toPage(L"files\n" + f[1] + listVideos(browse(f.size() > 2 ? f[2] : wstring())));
  } else if (cmd == L"drop" && f.size() > 2) {
    toPage(L"files\n" + f[1] + listVideos(vector<wstring>(f.begin() + 3, f.end()), (size_t)wcstoul(f[2].c_str(), nullptr, 10)));
  } else if (cmd == L"check" && f.size() > 1) {
    toPage(L"files\n" + f[1] + listVideos(vector<wstring>(f.begin() + 2, f.end())));
  } else if (cmd == L"folder" && f.size() > 1) {
    wstring dir = ownFolder();
    toPage(L"folder\n" + f[1] + L"\n" + dir + listVideos({ dir }, 10000));
  } else if (cmd == L"run" && f.size() > 2) {
    Job *job = new Job;
    job->id = f[1];
    job->command = L"loopwall";
    for (size_t i = 2; i < f.size(); i++) job->command += L" " + quoted(f[i]);
    EnterCriticalSection(&jobLock);
    jobs[job->id] = nullptr;
    LeaveCriticalSection(&jobLock);
    HANDLE t = CreateThread(nullptr, 0, runJob, job, 0, nullptr);
    if (t) CloseHandle(t);
  } else if (cmd == L"kill" && f.size() > 1) {
    EnterCriticalSection(&jobLock);
    auto j = jobs.find(f[1]);
    if (j != jobs.end()) { killed.insert(f[1]); if (j->second) TerminateProcess(j->second, 1); }
    LeaveCriticalSection(&jobLock);
  } else if (cmd == L"del" && f.size() > 1) {
    if (isOurs(f[1])) DeleteFileW(f[1].c_str());
  } else if (cmd == L"picture" && f.size() > 3) {
    HANDLE t = isOurs(f[3]) ? CreateThread(nullptr, 0, runPicture, new Picture{ f[1], f[2], f[3] }, 0, nullptr) : nullptr;
    if (t) CloseHandle(t); else toPage(L"done\n" + f[1] + L"\n1\n");
  } else if (cmd == L"full" && f.size() > 1) setFullscreen(f[1] == L"1");
  else if (cmd == L"play" && f.size() > 1) SetThreadExecutionState(ES_CONTINUOUS | (f[1] == L"1" ? ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED : 0));
  else if (cmd == L"title" && f.size() > 1) SetWindowTextW(win, f[1].c_str());
  else if (cmd == L"quit") PostMessageW(win, WM_CLOSE, 0, 0);
}

static void fitPage() {
  if (!controller) return;
  RECT r;
  GetClientRect(win, &r);
  controller->put_Bounds(r);
}

static LRESULT CALLBACK onMessage(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
    case WM_FROM_PAGE: { wstring *s = (wstring *)l; fromPage(*s); delete s; return 0; }
    case WM_TO_PAGE: { wstring *s = (wstring *)l; if (web) web->PostWebMessageAsString(s->c_str()); delete s; return 0; }
    case WM_COPYDATA: { // a second copy was started: play its files here
      COPYDATASTRUCT *c = (COPYDATASTRUCT *)l;
      vector<wstring> files = split(wstring((wchar_t *)c->lpData, c->cbData / sizeof(wchar_t)), L'\n');
      if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
      SetForegroundWindow(h);
      if (pageReady) { wstring v = listVideos(files); if (!v.empty()) toPage(L"files\n0" + v); }
      else startFiles.insert(startFiles.end(), files.begin(), files.end());
      return TRUE;
    }
    case WM_SIZE: if (w != SIZE_MINIMIZED) fitPage(); return 0;
    case WM_MOVE: if (controller) controller->NotifyParentWindowPositionChanged(); return 0;
    case WM_SETFOCUS: if (controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); return 0;
    case WM_DPICHANGED: {
      RECT *r = (RECT *)l;
      if (!fullscreen) SetWindowPos(h, nullptr, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
      return 0;
    }
    case WM_GETMINMAXINFO: ((MINMAXINFO *)l)->ptMinTrackSize = { 380, 280 }; return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
  }
  return DefWindowProcW(h, m, w, l);
}

// ---------- WebView2 ----------

// One callback object for any WebView2 event: Iface::Invoke(A, B) calls fn.
template <class Iface, class A, class B> struct Callback final : Iface {
  LONG refs = 1;
  HRESULT (*fn)(A, B);
  explicit Callback(HRESULT (*f)(A, B)) : fn(f) {}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
    if (!out) return E_POINTER;
    if (IsEqualIID(id, __uuidof(IUnknown)) || IsEqualIID(id, __uuidof(Iface))) { *out = static_cast<Iface *>(this); AddRef(); return S_OK; }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
  ULONG STDMETHODCALLTYPE Release() override { LONG n = InterlockedDecrement(&refs); if (!n) delete this; return n; }
  HRESULT STDMETHODCALLTYPE Invoke(A a, B b) override { return fn(a, b); }
};

struct Options final : ICoreWebView2EnvironmentOptions {
  static HRESULT give(LPWSTR *out, const wchar_t *s) {
    if (!out) return E_POINTER;
    *out = nullptr;
    if (!s) return S_OK;
    size_t n = (lstrlenW(s) + 1) * sizeof(wchar_t);
    *out = (LPWSTR)CoTaskMemAlloc(n);
    if (!*out) return E_OUTOFMEMORY;
    memcpy(*out, s, n);
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
    if (!out) return E_POINTER;
    if (IsEqualIID(id, __uuidof(IUnknown)) || IsEqualIID(id, __uuidof(ICoreWebView2EnvironmentOptions))) { *out = this; return S_OK; }
    *out = nullptr;
    return E_NOINTERFACE;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 2; } // lives as long as the program
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  HRESULT STDMETHODCALLTYPE get_AdditionalBrowserArguments(LPWSTR *v) override {
    return give(v, L"--autoplay-policy=no-user-gesture-required --allow-file-access-from-files");
  }
  HRESULT STDMETHODCALLTYPE put_AdditionalBrowserArguments(LPCWSTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_Language(LPWSTR *v) override { return give(v, nullptr); }
  HRESULT STDMETHODCALLTYPE put_Language(LPCWSTR) override { return S_OK; }
  // The oldest engine that can tell us the path of a dropped file.
  HRESULT STDMETHODCALLTYPE get_TargetCompatibleBrowserVersion(LPWSTR *v) override { return give(v, L"109.0.1518.46"); }
  HRESULT STDMETHODCALLTYPE put_TargetCompatibleBrowserVersion(LPCWSTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_AllowSingleSignOnUsingOSPrimaryAccount(BOOL *v) override { if (!v) return E_POINTER; *v = FALSE; return S_OK; }
  HRESULT STDMETHODCALLTYPE put_AllowSingleSignOnUsingOSPrimaryAccount(BOOL) override { return S_OK; }
};

static HRESULT onPageMessage(ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) {
  LPWSTR text = nullptr;
  if (FAILED(args->TryGetWebMessageAsString(&text)) || !text) return S_OK;
  wstring *msg = new wstring(text);
  CoTaskMemFree(text);
  if (!msg->compare(0, 5, L"drop\n")) { // dropped files come along as objects that know their path
    WVMessageArgs2 *a2 = nullptr;
    WVObjects *list = nullptr;
    if (SUCCEEDED(args->QueryInterface(__uuidof(WVMessageArgs2), (void **)&a2)) && SUCCEEDED(a2->get_AdditionalObjects(&list)) && list) {
      UINT32 n = 0;
      list->get_Count(&n);
      for (UINT32 i = 0; i < n; i++) {
        IUnknown *u = nullptr;
        WVFile *file = nullptr;
        LPWSTR p = nullptr;
        if (FAILED(list->GetValueAtIndex(i, &u)) || !u) continue;
        if (SUCCEEDED(u->QueryInterface(__uuidof(WVFile), (void **)&file))) {
          if (SUCCEEDED(file->get_Path(&p)) && p) { *msg += L"\n" + wstring(p); CoTaskMemFree(p); }
          file->Release();
        }
        u->Release();
      }
      list->Release();
    }
    if (a2) a2->Release();
  }
  // Handled after this callback returns: WebView2 must not be blocked (by the file dialog, say).
  PostMessageW(win, WM_FROM_PAGE, 0, (LPARAM)msg);
  return S_OK;
}

static bool isOurPage(const wchar_t *uri) {
  const wchar_t *end = L"/Loopwall/app.html";
  int n = lstrlenW(uri), e = lstrlenW(end);
  return !StrCmpNIW(uri, L"file:", 5) && n > e && !lstrcmpiW(uri + n - e, end);
}

static HRESULT onNavigate(ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *args) { // stay on our page
  LPWSTR uri = nullptr;
  if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
    if (!isOurPage(uri) && StrCmpNIW(uri, L"about:blank", 11)) args->put_Cancel(TRUE);
    CoTaskMemFree(uri);
  }
  return S_OK;
}

static HRESULT onNewWindow(ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) { return args->put_Handled(TRUE); }

static HRESULT onEngineFailed(ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *args) {
  COREWEBVIEW2_PROCESS_FAILED_KIND kind;
  if (SUCCEEDED(args->get_ProcessFailedKind(&kind))) {
    if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) stop(L"The browser engine in Windows stopped. Please open Loopwall again.", E_FAIL);
    if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) { pageReady = false; web->Reload(); }
  }
  return S_OK;
}

static wstring writePage() { // returns its address
  HRSRC r = FindResourceW(nullptr, MAKEINTRESOURCEW(ID_PAGE), RT_RCDATA);
  HGLOBAL g = r ? LoadResource(nullptr, r) : nullptr;
  wstring path = dataDir + L"app.html";
  HANDLE f = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, 0, nullptr);
  DWORD done = 0;
  if (!g || f == INVALID_HANDLE_VALUE || !WriteFile(f, LockResource(g), SizeofResource(nullptr, r), &done, nullptr))
    stop(L"Loopwall couldn't write to its folder in your app data.", HRESULT_FROM_WIN32(GetLastError()));
  CloseHandle(f);
  wchar_t url[2084]; // WebView2 wants a file:/// address, not a path
  DWORD n = ARRAYSIZE(url);
  HRESULT hr = UrlCreateFromPathW(path.c_str(), url, &n, 0);
  if (FAILED(hr)) stop(L"Loopwall couldn't open its page.", hr);
  return url;
}

static HRESULT onController(HRESULT hr, ICoreWebView2Controller *c) {
  if (FAILED(hr) || !c) stop(L"Loopwall couldn't start its player.", hr);
  c->AddRef();
  controller = c;
  if (FAILED(hr = c->get_CoreWebView2(&web))) stop(L"Loopwall couldn't start its player.", hr);

  ICoreWebView2Controller2 *c2 = nullptr;
  if (SUCCEEDED(c->QueryInterface(__uuidof(ICoreWebView2Controller2), (void **)&c2))) {
    COREWEBVIEW2_COLOR black = { 255, 0, 0, 0 };
    c2->put_DefaultBackgroundColor(black);
    c2->Release();
  }
  ICoreWebView2Settings *s = nullptr;
  if (SUCCEEDED(web->get_Settings(&s)) && s) {
    s->put_AreDefaultContextMenusEnabled(FALSE);
    s->put_AreDevToolsEnabled(FALSE);
    s->put_IsStatusBarEnabled(FALSE);
    s->put_IsZoomControlEnabled(FALSE);
    ICoreWebView2Settings3 *s3 = nullptr;
    if (SUCCEEDED(s->QueryInterface(__uuidof(ICoreWebView2Settings3), (void **)&s3))) {
      s3->put_AreBrowserAcceleratorKeysEnabled(FALSE); // no reload, print or find
      s3->Release();
    }
    s->Release();
  }
  EventRegistrationToken t;
  web->add_WebMessageReceived(new Callback<ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *>(onPageMessage), &t);
  web->add_NavigationStarting(new Callback<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *>(onNavigate), &t);
  web->add_NewWindowRequested(new Callback<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *>(onNewWindow), &t);
  web->add_ProcessFailed(new Callback<ICoreWebView2ProcessFailedEventHandler, ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *>(onEngineFailed), &t);
  fitPage();
  if (FAILED(hr = web->Navigate(writePage().c_str()))) stop(L"Loopwall couldn't open its page.", hr);
  if (GetForegroundWindow() == win) c->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
  return S_OK;
}

static HRESULT onEnvironment(HRESULT hr, ICoreWebView2Environment *env) {
  if (hr == HRESULT_FROM_WIN32(ERROR_PRODUCT_VERSION) || hr == HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)) noEngine();
  if (FAILED(hr) || !env) stop(L"Loopwall couldn't start the browser engine in Windows.", hr);
  hr = env->CreateCoreWebView2Controller(win, new Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller *>(onController));
  if (FAILED(hr)) stop(L"Loopwall couldn't start its player.", hr);
  return S_OK;
}

// Finds the installed engine the way Microsoft's WebView2Loader does, which
// saves shipping that DLL. Approach from github.com/webview/webview (MIT).
static HMODULE loadEngine() {
  for (HKEY root : { HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER }) {
    wchar_t dir[MAX_PATH * 2];
    DWORD size = sizeof dir;
    if (RegGetValueW(root, L"SOFTWARE\\Microsoft\\EdgeUpdate\\ClientState\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}", L"EBWebView",
                     RRF_RT_REG_SZ | RRF_SUBKEY_WOW6432KEY, nullptr, dir, &size) != ERROR_SUCCESS) continue;
    wstring dll = wstring(dir) + (dir[0] && dir[lstrlenW(dir) - 1] == L'\\' ? L"" : L"\\") + L"EBWebView\\x64\\EmbeddedBrowserWebView.dll";
    if (HMODULE m = LoadLibraryExW(dll.c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH)) return m;
  }
  return nullptr;
}

static void startEngine() {
  typedef HRESULT(STDMETHODCALLTYPE * Create)(bool, int, PCWSTR, IUnknown *, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);
  HMODULE m = loadEngine();
  Create create = m ? (Create)(void *)GetProcAddress(m, "CreateWebViewEnvironmentWithOptionsInternal") : nullptr;
  if (!create) noEngine();
  static Options options;
  HRESULT hr = create(true, 0 /* the installed engine */, (dataDir + L"WebView2").c_str(), &options,
                      new Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment *>(onEnvironment));
  if (hr == HRESULT_FROM_WIN32(ERROR_PRODUCT_VERSION)) noEngine();
  if (FAILED(hr)) stop(L"Loopwall couldn't start the browser engine in Windows.", hr);
}

// ---------- start ----------

static void handOver() { // to the copy that is already open
  wstring all;
  for (const wstring &f : startFiles) all += (all.empty() ? L"" : L"\n") + f;
  for (int i = 0; i < 100; i++, Sleep(100)) { // it may still be opening
    HWND other = FindWindowW(CLASS_NAME, nullptr);
    if (!other) continue;
    DWORD pid;
    GetWindowThreadProcessId(other, &pid);
    AllowSetForegroundWindow(pid);
    COPYDATASTRUCT c = { 1, (DWORD)(all.size() * sizeof(wchar_t)), (void *)all.data() };
    SendMessageTimeoutW(other, WM_COPYDATA, 0, (LPARAM)&c, SMTO_NORMAL, 10000, nullptr);
    return;
  }
}

int WINAPI WinMain(HINSTANCE h, HINSTANCE, LPSTR, int show) {
  if (GetEnvironmentVariableW(L"LOOPWALL_CONVERT", nullptr, 0)) return ffmpeg_main(__argc, __argv);
  SetEnvironmentVariableW(L"LOOPWALL_CONVERT", L"1"); // for the copies this one starts
  inst = h;

  int n = 0;
  LPWSTR *args = CommandLineToArgvW(GetCommandLineW(), &n);
  for (int i = 1; args && i < n; i++) {
    wchar_t full[4096];
    if (args[i][0] && args[i][0] != L'-' && GetFullPathNameW(args[i], ARRAYSIZE(full), full, nullptr)) startFiles.push_back(full);
  }
  CreateMutexW(nullptr, FALSE, L"Local\\Loopwall.App");
  if (GetLastError() == ERROR_ALREADY_EXISTS) { handOver(); return 0; }

  OleInitialize(nullptr);
  InitializeCriticalSection(&jobLock);
  jobGroup = CreateJobObjectW(nullptr, nullptr);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {};
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(jobGroup, JobObjectExtendedLimitInformation, &limit, sizeof limit);
  setUpFolders();

  WNDCLASSEXW c = { sizeof c };
  c.lpfnWndProc = onMessage;
  c.hInstance = h;
  c.hIcon = LoadIconW(h, MAKEINTRESOURCEW(ID_ICON));
  c.hIconSm = (HICON)LoadImageW(h, MAKEINTRESOURCEW(ID_ICON), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0);
  c.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  c.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
  c.lpszClassName = CLASS_NAME;
  RegisterClassExW(&c);
  UINT dpi = GetDpiForSystem();
  win = CreateWindowExW(0, CLASS_NAME, L"Loopwall", WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT,
                        MulDiv(1100, dpi, 96), MulDiv(720, dpi, 96), nullptr, nullptr, h, nullptr);
  if (!win) stop(L"Loopwall couldn't open its window.", HRESULT_FROM_WIN32(GetLastError()));
  BOOL dark = TRUE;
  DwmSetWindowAttribute(win, 20 /* dark title bar */, &dark, sizeof dark);
  if (!startFiles.empty()) setFullscreen(true);
  ShowWindow(win, show);
  startEngine();

  MSG m;
  while (GetMessageW(&m, nullptr, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }

  CloseHandle(jobGroup); // ends any conversion still going
  if (web) { web->Release(); web = nullptr; }
  if (controller) { controller->Close(); controller->Release(); controller = nullptr; }
  // The engine lets go of the converted files a moment after closing. Whatever
  // is still held is removed the next time Loopwall opens.
  for (int i = 0; i < 20 && GetFileAttributesW(tempDir.c_str()) != INVALID_FILE_ATTRIBUTES; i++) { removeFolder(tempDir); Sleep(50); }
  ExitProcess(0);
}
