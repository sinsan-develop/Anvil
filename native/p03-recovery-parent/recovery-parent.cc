#include <node_api.h>
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <new>

namespace {
constexpr wchar_t pipe_name[] = L"\\\\.\\pipe\\anvil-v3-p3-owned-node";
constexpr char hello[] = "ANVIL_P3_HELLO_V1";
constexpr char PEER_START[] = "ANVIL_P3_START_V1|";
constexpr char stop[] = "ANVIL_P3_STOP_V1";
constexpr char closed[] = "ANVIL_P3_CLOSE_RETURNED_V1";
constexpr std::uint64_t ticks_per_ms = 10000;
constexpr std::uint64_t unix_epoch = 116444736000000000ULL;

struct RegisteredParent {
  HANDLE handle = nullptr; // Transferred native ownership; never supplied by JavaScript.
  DWORD pid = 0;
  std::uint64_t created = 0;
  std::uint64_t issued = 0;
  std::uint64_t expires = 0;
};

// The protected loader must supply the original parent process handle and exact
// admission window from its native registration for this child. No provider exists yet.
bool TakeRegisteredParent(RegisteredParent&) noexcept {
  return false;
}

std::uint64_t Ticks(FILETIME value) {
  return (static_cast<std::uint64_t>(value.dwHighDateTime) << 32) | value.dwLowDateTime;
}

std::uint64_t WallTicks() {
  FILETIME value{};
  GetSystemTimePreciseAsFileTime(&value);
  return Ticks(value);
}

bool ReadDate(const char* text, std::uint64_t& result) {
  if (text[4] != '-' || text[7] != '-' || text[10] != 'T' ||
      text[13] != ':' || text[16] != ':' || text[19] != '.' || text[27] != 'Z') return false;
  const auto number = [text](int at, int size) {
    int value = 0;
    for (int i = at; i < at + size; ++i) {
      if (text[i] < '0' || text[i] > '9') return -1;
      value = value * 10 + text[i] - '0';
    }
    return value;
  };
  int year = number(0, 4), month = number(5, 2), day = number(8, 2);
  int hour = number(11, 2), minute = number(14, 2), second = number(17, 2);
  int fraction = number(20, 7);
  if (year < 1601 || month < 1 || day < 1 || hour < 0 || minute < 0 || second < 0 || fraction < 0) return false;
  SYSTEMTIME date{};
  date.wYear = static_cast<WORD>(year);
  date.wMonth = static_cast<WORD>(month);
  date.wDay = static_cast<WORD>(day);
  date.wHour = static_cast<WORD>(hour);
  date.wMinute = static_cast<WORD>(minute);
  date.wSecond = static_cast<WORD>(second);
  FILETIME value{};
  if (!SystemTimeToFileTime(&date, &value)) return false;
  SYSTEMTIME roundtrip{};
  if (!FileTimeToSystemTime(&value, &roundtrip) || roundtrip.wYear != date.wYear ||
      roundtrip.wMonth != date.wMonth || roundtrip.wDay != date.wDay ||
      roundtrip.wHour != date.wHour || roundtrip.wMinute != date.wMinute ||
      roundtrip.wSecond != date.wSecond) return false;
  result = Ticks(value) + static_cast<std::uint64_t>(fraction);
  return true;
}

enum class Operation { Open, Stop, CloseReturned, Read, Write };

class Channel {
 public:
  bool Open(const RegisteredParent& parent) {
    parent_ = parent;
    wall_at_open_ = WallTicks();
    mono_at_open_ = GetTickCount64();
    if (parent_.issued < unix_epoch || parent_.issued > wall_at_open_ ||
        wall_at_open_ >= parent_.expires || parent_.expires - parent_.issued > 1800000 * ticks_per_ms ||
        !ParentCurrent() || !SetHandleInformation(parent_.handle, HANDLE_FLAG_INHERIT, 0)) return false;
    pipe_ = CreateFileW(pipe_name, GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING,
                       FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
    DWORD mode = PIPE_READMODE_MESSAGE;
    if (!PeerCurrent() || !SetNamedPipeHandleState(pipe_, &mode, nullptr, nullptr)) return false;
    const auto limit = parent_.expires - 30000 * ticks_per_ms;
    if (!Transfer(Operation::Write, hello, sizeof(hello) - 1, limit, 5000) ||
        !Transfer(Operation::Read, nullptr, 0, limit, 5000)) return false;
    constexpr auto prefix = sizeof(PEER_START) - 1;
    std::uint64_t issued, expires;
    return io_.count == prefix + 57 &&
           std::memcmp(io_.buffer, PEER_START, prefix) == 0 && io_.buffer[prefix + 28] == '|' &&
           ReadDate(io_.buffer + prefix, issued) && ReadDate(io_.buffer + prefix + 29, expires) &&
           issued == parent_.issued && expires == parent_.expires && PeerCurrent();
  }

  bool ReadStop() {
    const auto limit = parent_.expires - 30000 * ticks_per_ms;
    return Transfer(Operation::Read, nullptr, 0, limit, 1800000) &&
           io_.count == sizeof(stop) - 1 && std::memcmp(io_.buffer, stop, sizeof(stop) - 1) == 0;
  }

  bool AcknowledgeClose() {
    // Do not disconnect under the parent's final peer check. The one-shot child
    // retains both handles until process exit; the parent separately observes exit.
    return Transfer(Operation::Write, closed, sizeof(closed) - 1, parent_.expires - 15000 * ticks_per_ms, 5000);
  }

  bool PeerCurrent() const {
    DWORD server = 0;
    return pipe_ != INVALID_HANDLE_VALUE && ParentCurrent() && GetNamedPipeServerProcessId(pipe_, &server) &&
           server == parent_.pid && ParentCurrent();
  }

  double IssuedMs() const { return static_cast<double>((parent_.issued - unix_epoch) / ticks_per_ms); }
  double ExpiresMs() const { return static_cast<double>((parent_.expires - unix_epoch) / ticks_per_ms); }
  bool AdmissionCurrent() const {
    const auto mono = GetTickCount64(), wall = WallTicks();
    return wall >= wall_at_open_ && wall < parent_.expires && mono >= mono_at_open_ &&
           mono - mono_at_open_ < (parent_.expires - wall_at_open_) / ticks_per_ms && PeerCurrent();
  }

 private:
  RegisteredParent parent_{};
  HANDLE pipe_ = INVALID_HANDLE_VALUE;
  std::uint64_t wall_at_open_ = 0, mono_at_open_ = 0, last_wall_ = 0;
  // Module-owned storage: uncertain overlapped I/O is never freed or reused.
  struct {
    OVERLAPPED overlapped{};
    char buffer[256]{};
    DWORD count = 0;
    bool pending = false;
  } io_;

  bool ParentCurrent() const {
    FILETIME created{}, exited{}, kernel{}, user{};
    return parent_.handle && parent_.handle != INVALID_HANDLE_VALUE && parent_.pid != 0 && parent_.pid != GetCurrentProcessId() &&
           GetProcessId(parent_.handle) == parent_.pid &&
           GetProcessTimes(parent_.handle, &created, &exited, &kernel, &user) &&
           Ticks(created) == parent_.created && WaitForSingleObject(parent_.handle, 0) == WAIT_TIMEOUT;
  }

  DWORD Remaining(std::uint64_t limit, std::uint64_t started, DWORD cap) {
    const auto wall = WallTicks(), mono = GetTickCount64();
    if (wall < wall_at_open_ || wall < last_wall_ || wall >= limit || mono < mono_at_open_ || mono < started) return 0;
    last_wall_ = wall;
    const auto elapsed = mono - started, elapsed_total = mono - mono_at_open_;
    if (limit <= wall_at_open_ || elapsed >= cap || elapsed_total >= (limit - wall_at_open_) / ticks_per_ms) return 0;
    auto left = (limit - wall) / ticks_per_ms;
    const auto monotonic_left = (limit - wall_at_open_) / ticks_per_ms - elapsed_total;
    if (left > monotonic_left) left = monotonic_left;
    if (left > cap - elapsed) left = cap - elapsed;
    return static_cast<DWORD>(left);
  }

  static bool Terminal(DWORD error) {
    return error == ERROR_OPERATION_ABORTED || error == ERROR_BROKEN_PIPE ||
           error == ERROR_NO_DATA || error == ERROR_MORE_DATA;
  }

  bool ReleaseIo() {
    if (io_.pending) return false;
    if (io_.overlapped.hEvent && !CloseHandle(io_.overlapped.hEvent)) return false;
    io_.overlapped = {};
    return true;
  }

  bool Transfer(Operation op, const char* bytes, DWORD length, std::uint64_t limit, DWORD cap) {
    auto started = GetTickCount64();
    if (!PeerCurrent() || io_.pending || io_.overlapped.hEvent || !Remaining(limit, started, cap)) return false;
    io_.overlapped.hEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!io_.overlapped.hEvent) return false;
    io_.count = 0;
    if (op == Operation::Write) std::memcpy(io_.buffer, bytes, length);
    io_.pending = true;
    BOOL ok = op == Operation::Write
        ? WriteFile(pipe_, io_.buffer, length, &io_.count, &io_.overlapped)
        : ReadFile(pipe_, io_.buffer, sizeof(io_.buffer), &io_.count, &io_.overlapped);
    DWORD error = ok ? ERROR_SUCCESS : GetLastError();
    if (ok || error != ERROR_IO_PENDING) io_.pending = false;
    while (io_.pending) {
      const DWORD left = Remaining(limit, started, cap);
      if (!left || !PeerCurrent()) break;
      const DWORD wait = WaitForSingleObject(io_.overlapped.hEvent, left < 25 ? left : 25);
      if (wait != WAIT_OBJECT_0 && wait != WAIT_TIMEOUT) break;
      ok = GetOverlappedResult(pipe_, &io_.overlapped, &io_.count, FALSE);
      error = ok ? ERROR_SUCCESS : GetLastError();
      if (ok || Terminal(error)) io_.pending = false;
      else if (error != ERROR_IO_INCOMPLETE) break;
    }
    if (io_.pending) {
      CancelIoEx(pipe_, &io_.overlapped);
      const auto cancel_started = GetTickCount64();
      while (GetTickCount64() - cancel_started < 1000) {
        DWORD ignored = 0;
        if (GetOverlappedResult(pipe_, &io_.overlapped, &ignored, FALSE)) { io_.pending = false; break; }
        error = GetLastError();
        if (Terminal(error)) { io_.pending = false; break; }
        if (error != ERROR_IO_INCOMPLETE) break;
        const DWORD wait = WaitForSingleObject(io_.overlapped.hEvent, 10);
        if (wait != WAIT_OBJECT_0 && wait != WAIT_TIMEOUT) break;
      }
      ReleaseIo();
      return false;
    }
    return ReleaseIo() && ok && PeerCurrent() && Remaining(limit, started, cap) &&
           (op == Operation::Read ? io_.count > 0 : io_.count == length);
  }
};

// Only the admitting napi_env can use this one-shot channel. No JS handle registration.
Channel channel;
napi_env owner = nullptr;
bool claimed = false;
RegisteredParent retained_registration;
SRWLOCK owner_lock = SRWLOCK_INIT;
enum class Phase { Closed, Opening, Open, WaitingStop, Stopped, Acknowledging, Done, Unknown };
Phase phase = Phase::Closed; // Accessed only on the owner JS thread.

struct Work {
  Operation op;
  napi_deferred deferred = nullptr;
  napi_async_work task = nullptr;
  bool ok = false;
};

napi_value Denied(napi_env env) {
  napi_throw_error(env, nullptr, "DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED");
  return nullptr;
}

void Execute(napi_env, void* raw) {
  auto& work = *static_cast<Work*>(raw);
  if (work.op == Operation::Open) work.ok = channel.Open(retained_registration);
  else if (work.op == Operation::Stop) work.ok = channel.ReadStop();
  else work.ok = channel.AcknowledgeClose();
}

void Complete(napi_env env, napi_status status, void* raw) {
  auto* work = static_cast<Work*>(raw);
  napi_value result = nullptr, issued, expires;
  bool ok = status == napi_ok && work->ok;
  if (ok && work->op == Operation::Open) {
    ok = napi_create_object(env, &result) == napi_ok &&
         napi_create_double(env, channel.IssuedMs(), &issued) == napi_ok &&
         napi_create_double(env, channel.ExpiresMs(), &expires) == napi_ok &&
         napi_set_named_property(env, result, "issuedAt", issued) == napi_ok &&
         napi_set_named_property(env, result, "expiresAt", expires) == napi_ok;
  } else if (ok && work->op == Operation::Stop) {
    ok = napi_create_string_utf8(env, "STOP", 4, &result) == napi_ok;
  } else if (ok) {
    ok = napi_get_undefined(env, &result) == napi_ok;
  }
  phase = !ok ? Phase::Unknown : work->op == Operation::Open ? Phase::Open :
          work->op == Operation::Stop ? Phase::Stopped : Phase::Done;
  if (ok) {
    napi_resolve_deferred(env, work->deferred, result);
  } else {
    napi_value message, error;
    if (napi_create_string_utf8(env, "DEVELOPMENT_RECOVERY_CHANNEL_UNCONFIRMED", NAPI_AUTO_LENGTH, &message) == napi_ok &&
        napi_create_error(env, nullptr, message, &error) == napi_ok) napi_reject_deferred(env, work->deferred, error);
  }
  napi_delete_async_work(env, work->task);
  delete work;
}

napi_value Queue(napi_env env, Operation op) {
  auto* work = new (std::nothrow) Work{op};
  napi_value promise, label;
  if (work && napi_create_promise(env, &work->deferred, &promise) == napi_ok &&
      napi_create_string_utf8(env, "p03RecoveryParent", NAPI_AUTO_LENGTH, &label) == napi_ok &&
      napi_create_async_work(env, nullptr, label, Execute, Complete, work, &work->task) == napi_ok &&
      napi_queue_async_work(env, work->task) == napi_ok) return promise;
  if (work && work->task) napi_delete_async_work(env, work->task);
  delete work;
  phase = Phase::Unknown;
  return Denied(env);
}

void OwnerGone(void*) {
  AcquireSRWLockExclusive(&owner_lock);
  owner = nullptr; // claimed and any uncertain native ownership remain retained.
  ReleaseSRWLockExclusive(&owner_lock);
}

bool NoArguments(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value ignored;
  return napi_get_cb_info(env, info, &argc, &ignored, nullptr, nullptr) == napi_ok && argc == 0;
}

napi_value OpenRegisteredParent(napi_env env, napi_callback_info info) {
  if (!NoArguments(env, info)) return Denied(env);
  AcquireSRWLockExclusive(&owner_lock);
  const bool registered = !claimed && TakeRegisteredParent(retained_registration);
  if (registered) { claimed = true; owner = env; phase = Phase::Opening; }
  ReleaseSRWLockExclusive(&owner_lock);
  if (!registered) return Denied(env);
  HMODULE module = nullptr;
  // Pending overlapped storage must outlive any JS environment and cannot be unmapped on uncertainty.
  if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                         reinterpret_cast<LPCWSTR>(&channel), &module) ||
      napi_add_env_cleanup_hook(env, OwnerGone, nullptr) != napi_ok) {
    OwnerGone(nullptr);
    return Denied(env);
  }
  return Queue(env, Operation::Open);
}

bool IsOwner(napi_env env) {
  AcquireSRWLockShared(&owner_lock);
  const bool owned = owner == env;
  ReleaseSRWLockShared(&owner_lock);
  return owned;
}

napi_value AssertCurrent(napi_env env, napi_callback_info info) {
  if (!IsOwner(env) || !NoArguments(env, info) || (phase != Phase::Open && phase != Phase::WaitingStop && phase != Phase::Stopped) ||
      !channel.AdmissionCurrent()) return Denied(env);
  napi_value value;
  return napi_get_undefined(env, &value) == napi_ok ? value : nullptr;
}

napi_value ReceiveStop(napi_env env, napi_callback_info info) {
  if (!IsOwner(env) || !NoArguments(env, info) || phase != Phase::Open) return Denied(env);
  phase = Phase::WaitingStop;
  return Queue(env, Operation::Stop);
}

napi_value AcknowledgeClose(napi_env env, napi_callback_info info) {
  if (!IsOwner(env) || !NoArguments(env, info) || phase != Phase::Stopped) return Denied(env);
  phase = Phase::Acknowledging;
  return Queue(env, Operation::CloseReturned);
}

napi_value Initialize(napi_env env, napi_value exports) {
  const napi_property_descriptor properties[] = {
    {"openRegisteredParent", nullptr, OpenRegisteredParent, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"assertCurrent", nullptr, AssertCurrent, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"receiveStop", nullptr, ReceiveStop, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"acknowledgeClose", nullptr, AcknowledgeClose, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  return napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) == napi_ok ? exports : nullptr;
}
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Initialize)
