// Spotify render stream only. No endpoint selection, microphone, or PCM output.
// Start as spotify_meter.exe <Spotify.exe root PID>. Each line is one 256-bin spectrum.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl.h>
#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <memory>

using namespace Microsoft::WRL;
using namespace std::chrono;
using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;

struct Failure { const char* action; HRESULT hr; };
static void check(HRESULT hr, const char* action) {
    if (FAILED(hr)) throw Failure{action, hr};
}

class Activated final : public RuntimeClass<RuntimeClassFlags<ClassicCom>,
                                              IActivateAudioInterfaceCompletionHandler, FtmBase> {
public:
    Handle ready{CreateEventW(nullptr, FALSE, FALSE, nullptr), CloseHandle};
    HRESULT status = E_PENDING;
    ComPtr<IAudioClient> client;

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* op) override {
        HRESULT result = E_FAIL;
        ComPtr<IUnknown> device;
        status = op->GetActivateResult(&result, &device);
        if (SUCCEEDED(status)) status = result;
        if (SUCCEEDED(status)) status = device ? device.As(&client) : E_POINTER;
        SetEvent(ready.get());
        return S_OK;
    }
};

static ComPtr<IAudioClient> activate(DWORD pid) {
    AUDIOCLIENT_ACTIVATION_PARAMS params{};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT request{};
    request.vt = VT_BLOB;
    request.blob.cbSize = sizeof(params);
    request.blob.pBlobData = reinterpret_cast<BYTE*>(&params);
    auto handler = Make<Activated>();
    if (!handler || !handler->ready) throw Failure{"Creating activation event", E_OUTOFMEMORY};
    ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
    check(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient),
                                      &request, handler.Get(), &operation), "Starting process loopback");
    if (WaitForSingleObject(handler->ready.get(), 5000) != WAIT_OBJECT_0)
        throw Failure{"Waiting for process loopback", HRESULT_FROM_WIN32(ERROR_TIMEOUT)};
    check(handler->status, "Activating Spotify loopback");
    return handler->client;
}

class Spectrum {
    static constexpr unsigned N = 512;
    using Sample = std::complex<float>;
    std::array<Sample, N> history{}, fft{};
    std::array<float, N> hann{};
    std::array<Sample, N / 2> roots{};
    std::array<int, N / 2> peaks{};
    unsigned next = 0;
public:
    Spectrum() {
        constexpr float tau = 6.28318530718f;
        for (unsigned i = 0; i < N; ++i) hann[i] = .5f - .5f * std::cos(tau * i / (N - 1));
        for (unsigned i = 0; i < N / 2; ++i) roots[i] = std::polar(1.f, -tau * i / N);
    }

    void push(const short* stereo, UINT32 frames, bool reset) {
        if (reset) history.fill({});
        for (UINT32 i = 0; i < frames; ++i) {
            history[next] = stereo ? Sample(stereo[2*i] / 32768.f, stereo[2*i+1] / 32768.f) : Sample{};
            next = (next + 1) % N;
        }
    }

    void analyze() {
        // Pack left and right into a single FFT. Combining opposite-bin power
        // preserves stereo energy even for out-of-phase bass and wide mixes.
        for (unsigned i = 0, j = 0; i < N; ++i) {
            fft[j] = history[(next + i) % N] * hann[i];
            unsigned bit = N / 2;
            while (j & bit) { j ^= bit; bit >>= 1; }
            j ^= bit;
        }
        for (unsigned size = 2; size <= N; size <<= 1) {
            for (unsigned i = 0; i < N; i += size) {
                for (unsigned k = 0; k < size / 2; ++k) {
                    auto a = fft[i + k];
                    auto b = fft[i + k + size / 2] * roots[k * (N / size)];
                    fft[i + k] = a + b;
                    fft[i + k + size / 2] = a - b;
                }
            }
        }
        for (unsigned k = 0; k < N / 2; ++k) {
            const float power = (std::norm(fft[k]) + std::norm(fft[(N - k) % N])) / (4.f * 128.f * 128.f);
            const float db = 10.f * std::log10(power + 1e-14f);
            const auto value = std::lround(std::clamp(1.f + db / 76.f, 0.f, 1.f) * 255.f);
            peaks[k] = std::max(peaks[k], static_cast<int>(value));
        }
    }

    bool emit() {
        // One unbuffered write per line. A closed stdout pipe ends capture immediately.
        char line[4 * (N / 2) + 2];
        char* p = line;
        *p++ = '[';
        for (unsigned k = 0; k < peaks.size(); ++k) {
            if (k) *p++ = ',';
            p = std::to_chars(p, line + sizeof(line), peaks[k]).ptr;
        }
        *p++ = ']';
        *p++ = '\n';
        peaks.fill(0);
        DWORD written = 0;
        const DWORD length = static_cast<DWORD>(p - line);
        return WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), line, length, &written, nullptr) && written == length;
    }
};

static void run(DWORD pid, HANDLE spotify) {
    Handle packets(CreateEventW(nullptr, FALSE, FALSE, nullptr), CloseHandle);
    if (!packets) throw Failure{"Creating audio event", HRESULT_FROM_WIN32(GetLastError())};
    auto client = activate(pid);
    WAVEFORMATEX pcm{WAVE_FORMAT_PCM, 2, 48000, 48000 * 4, 4, 16, 0};
    const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
    check(client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0, &pcm, nullptr), "Initializing Spotify stream");
    check(client->SetEventHandle(packets.get()), "Configuring audio event");
    ComPtr<IAudioCaptureClient> capture;
    check(client->GetService(IID_PPV_ARGS(&capture)), "Opening process stream");
    HANDLE events[]{spotify, packets.get()};
    Spectrum meter;
    check(client->Start(), "Starting Spotify stream");
    auto deadline = steady_clock::now() + 20ms;
    for (;;) {
        const auto delay = ceil<milliseconds>(deadline - steady_clock::now()).count();
        const auto wait = WaitForMultipleObjects(2, events, FALSE, static_cast<DWORD>(std::max(0LL, delay)));
        if (wait == WAIT_OBJECT_0) break;
        if (wait == WAIT_FAILED) throw Failure{"Waiting for audio", HRESULT_FROM_WIN32(GetLastError())};
        if (wait == WAIT_OBJECT_0 + 1) {
            for (;;) {
                UINT32 available = 0;
                check(capture->GetNextPacketSize(&available), "Reading packet size");
                if (!available) break;
                BYTE* data = nullptr;
                DWORD status = 0;
                UINT32 frames = 0;
                check(capture->GetBuffer(&data, &frames, &status, nullptr, nullptr), "Reading Spotify stream");
                const auto stereo = (status & AUDCLNT_BUFFERFLAGS_SILENT) ? nullptr : reinterpret_cast<short*>(data);
                meter.push(stereo, frames, (status & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY) != 0);
                check(capture->ReleaseBuffer(frames), "Releasing audio packet");
                meter.analyze();
            }
        }
        const auto now = steady_clock::now();
        if (now >= deadline) {
            if (!meter.emit()) break;
            deadline += 20ms;
            if (deadline <= now) deadline = now + 20ms;
        }
    }
    client->Stop();
}

int main(int argc, char** argv) {
    if (argc != 2) {
        std::fprintf(stderr, "Expected a Spotify.exe root PID.\n");
        return 2;
    }
    DWORD pid = 0;
    auto end = argv[1] + std::strlen(argv[1]);
    auto parsed = std::from_chars(argv[1], end, pid);
    if (!pid || parsed.ec != std::errc{} || parsed.ptr != end) {
        std::fprintf(stderr, "Invalid Spotify PID.\n");
        return 2;
    }
    Handle spotify(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid), CloseHandle);
    wchar_t path[32768]{};
    DWORD size = static_cast<DWORD>(std::size(path));
    if (!spotify || !QueryFullProcessImageNameW(spotify.get(), 0, path, &size)) {
        std::fprintf(stderr, "Spotify desktop process unavailable.\n");
        return 2;
    }
    const auto name = std::wcsrchr(path, L'\\');
    if (!name || _wcsicmp(name + 1, L"Spotify.exe") != 0) {
        std::fprintf(stderr, "The PID must belong to Spotify.exe.\n");
        return 2;
    }
    HRESULT initialized = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    try {
        check(initialized, "Initializing COM");
        run(pid, spotify.get());
    } catch (Failure failure) {
        std::fprintf(stderr, "%s failed (0x%08lX).\n", failure.action, static_cast<unsigned long>(failure.hr));
        if (SUCCEEDED(initialized)) CoUninitialize();
        return 1;
    }
    CoUninitialize();
    return 0;
}
