// Native EventKit calendar reader (bead ob8).
// Args: <startISO> <endISO> [calendarName ...]  → JSON array of {calendarName,title,start,end,allDay,status} on stdout.
import EventKit
import Foundation

// Disclaim TCC responsibility (bead ekd). Spawned by node, ekreader's Calendars
// request is attributed to the *responsible* process (node). A hardened-runtime
// node (official nodejs.org build) lacks the calendars entitlement, so tccd
// refuses even to prompt. Re-spawn ourselves with responsibility disclaimed so
// TCC checks ekreader's own stable signature + embedded Info.plist instead.
// responsibility_spawnattrs_setdisclaim is private libquarantine/libsystem API,
// widely used by terminals/launchers for exactly this.
@_silgen_name("responsibility_spawnattrs_setdisclaim")
func responsibility_spawnattrs_setdisclaim(
  _ attrs: UnsafeMutablePointer<posix_spawnattr_t?>, _ disclaim: Int32) -> Int32

let disclaimEnv = "EKREADER_DISCLAIMED"
if ProcessInfo.processInfo.environment[disclaimEnv] == nil,
  let selfPath = Bundle.main.executablePath
{
  var attr: posix_spawnattr_t? = nil
  posix_spawnattr_init(&attr)
  _ = responsibility_spawnattrs_setdisclaim(&attr, 1)
  setenv(disclaimEnv, "1", 1)
  var cargs: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) } + [nil]
  var pid: pid_t = 0
  // Forward termination (the daemon kills ekreader on timeout) to the child.
  // Installed BEFORE the spawn so no signal can orphan the child. SIGKILL can't
  // be forwarded: keep calendar-reader's execFile killSignal at SIGTERM.
  for sig in [SIGTERM, SIGINT, SIGHUP] {
    signal(sig, SIG_IGN)
    let src = DispatchSource.makeSignalSource(signal: sig, queue: .global())
    src.setEventHandler {
      if pid > 0 { kill(pid, sig) }
      exit(128 + sig)
    }
    src.resume()
    _ = Unmanaged.passRetained(src as AnyObject)
  }
  let rc = posix_spawn(&pid, selfPath, nil, &attr, &cargs, environ)
  posix_spawnattr_destroy(&attr)
  guard rc == 0 else {
    FileHandle.standardError.write(Data("ekreader: disclaim spawn failed (\(rc))\n".utf8))
    exit(4)
  }
  var status: Int32 = 0
  var w: pid_t
  repeat { w = waitpid(pid, &status, 0) } while w == -1 && errno == EINTR
  guard w == pid else {
    FileHandle.standardError.write(Data("ekreader: waitpid failed (errno \(errno))\n".utf8))
    exit(4)
  }
  let code = (status & 0x7f) == 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f)
  exit(code)
}

let args = CommandLine.arguments
guard args.count >= 3 else {
  FileHandle.standardError.write(Data("usage: ekreader <startISO> <endISO> [name ...]\n".utf8))
  exit(2)
}

// The daemon passes Date.toISOString() which INCLUDES milliseconds
// ("2026-07-25T11:45:47.036Z"); a bare ISO8601DateFormatter rejects fractional
// seconds. Parse with fractional seconds first, then fall back to without, so
// both shapes work (bug found during the ob8 launchd investigation).
func parseISO(_ s: String) -> Date? {
  let withFrac = ISO8601DateFormatter()
  withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  if let d = withFrac.date(from: s) { return d }
  let plain = ISO8601DateFormatter()
  plain.formatOptions = [.withInternetDateTime]
  return plain.date(from: s)
}

guard let start = parseISO(args[1]), let end = parseISO(args[2]) else {
  FileHandle.standardError.write(Data("ekreader: bad ISO dates\n".utf8))
  exit(2)
}

let names = Array(args.dropFirst(3))
let store = EKEventStore()
let sema = DispatchSemaphore(value: 0)
var granted = false
var reqErr: Error?
store.requestFullAccessToEvents { ok, err in
  granted = ok
  reqErr = err
  sema.signal()
}
sema.wait()
guard granted else {
  FileHandle.standardError.write(Data("ekreader: Calendars access denied\(reqErr.map { " (\($0))" } ?? "")\n".utf8))
  exit(3)
}

let allCals = store.calendars(for: .event)
let cals: [EKCalendar]
if names.isEmpty {
  cals = allCals
} else {
  cals = allCals.filter { names.contains($0.title) }
  if cals.isEmpty {
    print("[]")
    exit(0)
  }
}

let predicate = store.predicateForEvents(withStart: start, end: end, calendars: cals)
let events = store.events(matching: predicate)
let outFmt = ISO8601DateFormatter()
outFmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

func statusStr(_ s: EKEventStatus) -> String {
  switch s {
  case .confirmed: return "confirmed"
  case .tentative: return "tentative"
  case .canceled: return "canceled"
  default: return "confirmed"
  }
}

let rows: [[String: Any]] = events.map { ev in
  [
    "calendarName": ev.calendar.title,
    "title": ev.title ?? "",
    "start": outFmt.string(from: ev.startDate),
    "end": outFmt.string(from: ev.endDate),
    "allDay": ev.isAllDay,
    "status": statusStr(ev.status),
  ]
}
let data = try JSONSerialization.data(withJSONObject: rows, options: [])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data("\n".utf8))
