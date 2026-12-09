// Margin Computer: the part of computer control that talks to macOS itself.
//
// It is its own small app (see build.sh) so the macOS permissions Accessibility and Screen Recording belong to
// "Margin Computer" and not to Terminal or to every Electron app on the Mac. The desktop app starts it, talks to it
// over a Unix socket (one JSON object per line), and stops it again. It does exactly what it is asked, one action
// at a time; WHAT is allowed (which apps, which keys, who must say yes) is decided by the desktop app (policy.js),
// and the denied apps are also enforced here, so a bug in one place is not the only line of defence.
//
//   status  apps  open  snapshot  screenshot  click  type  press  scroll  permissions  quit
import AppKit
import Carbon.HIToolbox
import ApplicationServices
import CoreGraphics
import Foundation

setbuf(stdout, nil)

// ---- arguments ----------------------------------------------------------------------------------------
var socketPath = ""
var tokenFile = ""
var allowedPeers: [String] = []
var allowedPid: pid_t = 0  // when set, only this process may connect (not just the same program)
var deniedPrefixes: [String] = []
var deniedBundles: Set<String> = ["app.margin.computer", "com.github.Electron"]
var args = CommandLine.arguments.dropFirst()
while let flag = args.popFirst() {
    switch flag {
    case "--socket": socketPath = args.popFirst() ?? ""
    case "--token-file": tokenFile = args.popFirst() ?? ""
    case "--allow-peer": if let p = args.popFirst() { allowedPeers.append(p) }
    case "--deny": if let b = args.popFirst() { deniedBundles.insert(b) }
    case "--deny-prefix": if let b = args.popFirst() { deniedPrefixes.append(b) }
    case "--allow-pid": if let p = args.popFirst(), let n = Int32(p) { allowedPid = n }
    default: break
    }
}
guard !socketPath.isEmpty, !tokenFile.isEmpty,
      let token = try? String(contentsOfFile: tokenFile, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
      token.count >= 16
else {
    FileHandle.standardError.write(Data("usage: MarginComputer --socket PATH --token-file PATH [--allow-peer EXE]... [--deny BUNDLE]...\n".utf8))
    exit(2)
}

// ---- small helpers ------------------------------------------------------------------------------------
struct Fail: Error { let message: String }
typealias JSON = [String: Any]

func fail(_ message: String) -> Fail { Fail(message: message) }

func str(_ a: JSON, _ k: String) -> String? { a[k] as? String }
func num(_ a: JSON, _ k: String) -> Double? { (a[k] as? NSNumber)?.doubleValue }
func int(_ a: JSON, _ k: String) -> Int? { (a[k] as? NSNumber)?.intValue }

func clip(_ s: String, _ n: Int) -> String {
    let flat = s.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
    return flat.count > n ? String(flat.prefix(n - 1)) + "…" : flat
}

func requireTrusted() throws {
    if !AXIsProcessTrusted() { throw fail("Margin Computer has no Accessibility permission yet. Use Computer > Set Up Permissions in the app.") }
}

func isDenied(_ id: String) -> Bool { deniedBundles.contains(id) || deniedPrefixes.contains { id.hasPrefix($0) } }

func runningApp(pid: Int32) throws -> NSRunningApplication {
    guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated else { throw fail("that app is not running (pid \(pid))") }
    if let id = app.bundleIdentifier, isDenied(id) { throw fail("the model may not operate \(app.localizedName ?? id)") }
    return app
}

func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(el, name as CFString, &value) == .success ? (value as AnyObject?) : nil
}

func frame(_ el: AXUIElement) -> CGRect? {
    var pos = CGPoint.zero, size = CGSize.zero
    guard let p = attr(el, kAXPositionAttribute as String), let s = attr(el, kAXSizeAttribute as String),
          AXValueGetValue(p as! AXValue, .cgPoint, &pos), AXValueGetValue(s as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: pos, size: size)
}

// ---- what we did last (so a person's own typing can be told from ours) --------------------------------
var lastPost = Date.distantPast
let source = CGEventSource(stateID: .privateState)

func post(_ event: CGEvent?) {
    event?.post(tap: .cgSessionEventTap)
    lastPost = Date()
}

/// Seconds since the PERSON last used the mouse or keyboard, or nil when the last input was ours.
func personIdleSeconds() -> Double? {
    let idle = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
    let sinceOurs = Date().timeIntervalSince(lastPost)
    return idle < sinceOurs - 0.25 ? idle : nil
}

// ---- the snapshot: numbered elements, like the browser's ----------------------------------------------
var refs: [Int: AXUIElement] = [:]
var refPid: Int32 = 0

let interesting: Set<String> = [
    "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXComboBox", "AXTextField", "AXTextArea", "AXMenuItem",
    "AXMenuBarItem", "AXLink", "AXSlider", "AXTabGroup", "AXTab", "AXRow", "AXCell", "AXStaticText", "AXToolbar", "AXMenuButton", "AXDisclosureTriangle", "AXIncrementor",
]
let pressable: Set<String> = ["AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuItem", "AXMenuBarItem", "AXMenuButton", "AXDisclosureTriangle", "AXLink"]

func titleOf(_ el: AXUIElement, role: String) -> String {
    var title = (attr(el, kAXTitleAttribute as String) as? String) ?? ""
    if title.isEmpty { title = (attr(el, kAXDescriptionAttribute as String) as? String) ?? "" }
    if title.isEmpty, role == "AXStaticText" { title = (attr(el, kAXValueAttribute as String) as? String) ?? "" }
    return title
}

func describe(_ el: AXUIElement, role: String, n: Int) -> String {
    let sub = (attr(el, kAXSubroleAttribute as String) as? String) ?? ""
    let title = titleOf(el, role: role)
    var out = "[\(n)] \(role.replacingOccurrences(of: "AX", with: "")) \"\(clip(title, 80))\""
    if sub == "AXSecureTextField" {
        out += " [password field: the model may not type here]"
    } else if role == "AXTextField" || role == "AXTextArea" || role == "AXComboBox" {
        if let v = attr(el, kAXValueAttribute as String) as? String, !v.isEmpty { out += " value=\"\(clip(v, 100))\"" }
    } else if role == "AXCheckBox" || role == "AXRadioButton" {
        if let v = attr(el, kAXValueAttribute as String) as? NSNumber { out += v.intValue == 1 ? " (checked)" : " (unchecked)" }
    }
    if (attr(el, kAXEnabledAttribute as String) as? Bool) == false { out += " (disabled)" }
    if let f = frame(el) { out += " @\(Int(f.midX)),\(Int(f.midY))" }
    return out
}

func snapshot(pid: Int32) throws -> JSON {
    try requireTrusted()
    let app = try runningApp(pid: pid)
    let root = AXUIElementCreateApplication(pid)
    refs = [:]
    refPid = pid
    var lines: [String] = []
    var titles: [String] = []
    var seen = 0

    func walk(_ el: AXUIElement, depth: Int) {
        if depth > 9 || lines.count >= 160 || seen > 4000 { return }
        seen += 1
        let role = (attr(el, kAXRoleAttribute as String) as? String) ?? ""
        if interesting.contains(role) {
            let n = lines.count + 1
            let line = describe(el, role: role, n: n)
            // text with no words is noise; keep everything you can act on
            if role != "AXStaticText" || line.contains("\"") && !line.contains("\"\"") {
                refs[n] = el
                lines.append(line)
                titles.append(titleOf(el, role: role))
            }
        }
        for child in (attr(el, kAXChildrenAttribute as String) as? [AXUIElement]) ?? [] { walk(child, depth: depth + 1) }
    }
    var windows: [String] = []
    for w in (attr(root, kAXWindowsAttribute as String) as? [AXUIElement]) ?? [] {
        windows.append(clip((attr(w, kAXTitleAttribute as String) as? String) ?? "(untitled)", 80))
        walk(w, depth: 0)
    }
    if let bar = attr(root, kAXMenuBarAttribute as String) {
        // the menu bar's top-level menus only: enough to know what the app offers without 500 menu items
        for item in (attr(bar as! AXUIElement, kAXChildrenAttribute as String) as? [AXUIElement]) ?? [] {
            let n = lines.count + 1
            refs[n] = item
            lines.append(describe(item, role: "AXMenuBarItem", n: n))
            titles.append(titleOf(item, role: "AXMenuBarItem"))
        }
    }
    return ["app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "windows": windows, "items": lines, "titles": titles, "frontmost": app.isActive]
}

// ---- acting -------------------------------------------------------------------------------------------
func activate(_ app: NSRunningApplication) {
    if !app.isActive {
        app.activate()
        for _ in 0..<20 where !app.isActive { Thread.sleep(forTimeInterval: 0.05) }
    }
}

func ensureFront(_ app: NSRunningApplication) throws {
    activate(app)
    if NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier {
        throw fail("\(app.localizedName ?? "the app") is not in front, so nothing was typed or clicked (the person may have switched apps)")
    }
}

func mouse(_ type: CGEventType, _ p: CGPoint, button: CGMouseButton = .left, clicks: Int = 1) -> CGEvent? {
    let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: button)
    e?.setIntegerValueField(.mouseEventClickState, value: Int64(clicks))
    return e
}

func clickAt(_ p: CGPoint, button: CGMouseButton = .left, clicks: Int = 1) {
    let down: CGEventType = button == .right ? .rightMouseDown : .leftMouseDown
    let up: CGEventType = button == .right ? .rightMouseUp : .leftMouseUp
    post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
    for i in 1...max(1, clicks) {
        post(mouse(down, p, button: button, clicks: i))
        post(mouse(up, p, button: button, clicks: i))
    }
}

/// What is at a screen point, and which app owns it: a click must land on the app the person approved.
func elementAt(_ p: CGPoint) -> (pid: pid_t, role: String, title: String)? {
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &found) == .success, let el = found else { return nil }
    var owner: pid_t = 0
    AXUIElementGetPid(el, &owner)
    let role = (attr(el, kAXRoleAttribute as String) as? String) ?? ""
    return (owner, role, titleOf(el, role: role))
}

func probe(_ a: JSON) throws -> JSON {
    try requireTrusted()
    guard let x = num(a, "x"), let y = num(a, "y") else { throw fail("probe needs x and y") }
    guard let hit = elementAt(CGPoint(x: x, y: y)) else { return ["ok": true, "found": false] }
    let app = NSRunningApplication(processIdentifier: hit.pid)
    return ["ok": true, "found": true, "pid": Int(hit.pid), "bundleId": app?.bundleIdentifier ?? "", "role": hit.role, "title": hit.title]
}

func click(_ a: JSON) throws -> JSON {
    try requireTrusted()
    let app = try runningApp(pid: Int32(int(a, "pid") ?? 0))
    try ensureFront(app)
    let button: CGMouseButton = str(a, "button") == "right" ? .right : .left
    let clicks = min(3, max(1, int(a, "count") ?? 1))
    if let n = int(a, "ref") {
        guard refPid == app.processIdentifier, let el = refs[n] else { throw fail("there is no element \(n): take a new snapshot") }
        let role = (attr(el, kAXRoleAttribute as String) as? String) ?? ""
        if button == .left, clicks == 1, pressable.contains(role), AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
            return ["ok": true, "how": "press"]
        }
        guard let f = frame(el) else { throw fail("element \(n) has no position on screen") }
        clickAt(CGPoint(x: f.midX, y: f.midY), button: button, clicks: clicks)
        return ["ok": true, "how": "click"]
    }
    guard let x = num(a, "x"), let y = num(a, "y") else { throw fail("click needs ref, or x and y") }
    // the point must belong to the approved app: a window that moved, a banner, a system prompt on top: refuse
    if let hit = elementAt(CGPoint(x: x, y: y)), hit.pid != app.processIdentifier {
        throw fail("that point belongs to \(NSRunningApplication(processIdentifier: hit.pid)?.localizedName ?? "another app"), not \(app.localizedName ?? "the app"): nothing was clicked")
    }
    clickAt(CGPoint(x: x, y: y), button: button, clicks: clicks)
    return ["ok": true, "how": "click"]
}

// virtual key codes (ANSI layout) for key combinations
let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33,
    "i": 34, "p": 35, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48,
    "space": 49, "`": 50, "delete": 51, "escape": 53, "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116,
    "pagedown": 121, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
]

func press(_ a: JSON) throws -> JSON {
    try requireTrusted()
    if IsSecureEventInputEnabled() { throw fail("a password field is active somewhere (secure input is on): nothing was typed") }
    let app = try runningApp(pid: Int32(int(a, "pid") ?? 0))
    try ensureFront(app)
    guard let key = str(a, "key"), let code = keyCodes[key] else { throw fail("unknown key \(str(a, "key") ?? "")") }
    var flags: CGEventFlags = []
    for m in (a["mods"] as? [String]) ?? [] {
        switch m {
        case "cmd": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt": flags.insert(.maskAlternate)
        case "ctrl": flags.insert(.maskControl)
        default: break
        }
    }
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        e?.flags = flags
        post(e)
    }
    return ["ok": true]
}

func typeText(_ a: JSON) throws -> JSON {
    try requireTrusted()
    if IsSecureEventInputEnabled() { throw fail("a password field is active somewhere (secure input is on): nothing was typed") }
    let app = try runningApp(pid: Int32(int(a, "pid") ?? 0))
    guard let text = str(a, "text"), text.count <= 2000 else { throw fail("text is missing or longer than 2000 characters") }
    if let n = int(a, "ref") {
        guard refPid == app.processIdentifier, let el = refs[n] else { throw fail("there is no element \(n): take a new snapshot") }
        if (attr(el, kAXSubroleAttribute as String) as? String) == "AXSecureTextField" { throw fail("element \(n) is a password field: the model may not type there") }
        try ensureFront(app)
        if AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue) != .success { throw fail("could not put the cursor in element \(n): nothing was typed") }
        let focused = attr(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute as String)
        if focused == nil || !CFEqual(focused, el) { throw fail("the cursor is not in element \(n) after focusing it: nothing was typed") }
        if a["replace"] as? Bool == true { _ = try press(["pid": Int(app.processIdentifier), "key": "a", "mods": ["cmd"]]) }
    } else {
        try ensureFront(app)
        // without a target, type where the cursor already is: but never into a password field
        if let focused = attr(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute as String),
           (attr(focused as! AXUIElement, kAXSubroleAttribute as String) as? String) == "AXSecureTextField" {
            throw fail("the cursor is in a password field: the model may not type there")
        }
    }
    // a few characters at a time, checking each time that the same app is still in front
    let units = Array(text.utf16)
    var i = 0
    while i < units.count {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier {
            throw fail("the front app changed after \(i) characters: stopped typing")
        }
        if IsSecureEventInputEnabled() { throw fail("a password field became active after \(i) characters: stopped typing") }
        let chunk = Array(units[i..<min(i + 16, units.count)])
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
            e?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
            post(e)
        }
        i += chunk.count
        Thread.sleep(forTimeInterval: 0.01)
    }
    return ["ok": true, "typed": text.count]
}

func scroll(_ a: JSON) throws -> JSON {
    try requireTrusted()
    let app = try runningApp(pid: Int32(int(a, "pid") ?? 0))
    try ensureFront(app)
    let lines = Int32(max(-30, min(30, int(a, "lines") ?? 5)))
    if let x = num(a, "x"), let y = num(a, "y") { post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)) }
    post(CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0))
    return ["ok": true]
}

// ---- apps and screenshots -----------------------------------------------------------------------------
func apps() -> JSON {
    let list = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !isDenied($0.bundleIdentifier ?? "") }.map { app -> JSON in
        ["name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": Int(app.processIdentifier), "frontmost": app.isActive]
    }
    return ["apps": list]
}

func windowInfo(pid: Int32) -> (id: CGWindowID, bounds: CGRect)? {
    guard let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for w in all where (w[kCGWindowOwnerPID as String] as? Int32) == pid && (w[kCGWindowLayer as String] as? Int) == 0 {
        guard let id = w[kCGWindowNumber as String] as? CGWindowID, let b = w[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
        let rect = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
        if rect.width > 50 && rect.height > 50 { return (id, rect) }
    }
    return nil
}

func screenshot(_ a: JSON) throws -> JSON {
    if !CGPreflightScreenCaptureAccess() { throw fail("Margin Computer has no Screen Recording permission yet. Use Computer > Set Up Permissions in the app.") }
    let file = NSTemporaryDirectory() + "margin-computer-\(UUID().uuidString).png"
    defer { try? FileManager.default.removeItem(atPath: file) }
    var origin = CGPoint.zero
    var points = CGSize(width: CGDisplayBounds(CGMainDisplayID()).width, height: CGDisplayBounds(CGMainDisplayID()).height)
    var cmd = ["-x", "-o"]
    if a["fullScreen"] as? Bool == true {
        cmd.append(file)
    } else {
        let app = try runningApp(pid: Int32(int(a, "pid") ?? 0))
        guard let w = windowInfo(pid: app.processIdentifier) else { throw fail("\(app.localizedName ?? "the app") has no window on screen") }
        origin = w.bounds.origin
        points = w.bounds.size
        cmd += ["-l", String(w.id), file]
    }
    let run = Process()
    run.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    run.arguments = cmd
    try run.run()
    run.waitUntilExit()
    guard FileManager.default.fileExists(atPath: file) else { throw fail("the screenshot was not taken") }
    // shrink to at most 1280 pixels on the long side: a model reads that fine and it costs far fewer tokens
    let shrink = Process()
    shrink.executableURL = URL(fileURLWithPath: "/usr/bin/sips")
    shrink.arguments = ["-Z", "1280", file]
    shrink.standardOutput = FileHandle.nullDevice
    try shrink.run()
    shrink.waitUntilExit()
    guard let data = FileManager.default.contents(atPath: file), let rep = NSBitmapImageRep(data: data) else { throw fail("the screenshot could not be read") }
    let scale = Double(rep.pixelsWide) / Double(points.width)
    return ["png": data.base64EncodedString(), "windowX": Int(origin.x), "windowY": Int(origin.y), "scale": scale, "pixelsWide": rep.pixelsWide, "pixelsHigh": rep.pixelsHigh]
}

func appURL(_ a: JSON) -> URL? {
    if let id = str(a, "bundleId"), let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) { return u }
    guard let name = str(a, "name")?.lowercased() else { return nil }
    for dir in ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications"] {
        for entry in (try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? [] where entry.lowercased() == name + ".app" || entry.lowercased() == name {
            return URL(fileURLWithPath: dir + "/" + entry)
        }
    }
    return nil
}

func openApp(_ a: JSON) throws -> JSON {
    guard let url = appURL(a) else { throw fail("no app named \(str(a, "name") ?? str(a, "bundleId") ?? "?") is installed") }
    if let id = Bundle(url: url)?.bundleIdentifier, isDenied(id) { throw fail("the model may not operate that app") }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = true
    let done = DispatchSemaphore(value: 0)
    var opened: NSRunningApplication?
    var problem: Error?
    NSWorkspace.shared.openApplication(at: url, configuration: config) { app, error in
        opened = app
        problem = error
        done.signal()
    }
    if done.wait(timeout: .now() + 20) == .timedOut { throw fail("the app did not open in 20 seconds") }
    if let problem { throw fail("could not open it: \(problem.localizedDescription)") }
    guard let app = opened else { throw fail("the app did not open") }
    Thread.sleep(forTimeInterval: 1.0)
    return ["ok": true, "name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": Int(app.processIdentifier)]
}

// ---- dispatch -----------------------------------------------------------------------------------------
func handle(_ cmd: String, _ a: JSON) throws -> JSON {
    switch cmd {
    case "status":
        return ["ok": true, "accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess(), "secureInput": IsSecureEventInputEnabled(),
                "personIdleSeconds": personIdleSeconds() as Any, "pid": Int(getpid())]
    case "permissions":
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        _ = CGRequestScreenCaptureAccess()
        return ["ok": true]
    case "apps": return ["ok": true].merging(apps()) { $1 }
    case "open": return try openApp(a)
    case "snapshot": return ["ok": true].merging(try snapshot(pid: Int32(int(a, "pid") ?? 0))) { $1 }
    case "screenshot": return ["ok": true].merging(try screenshot(a)) { $1 }
    case "probe": return try probe(a)
    case "click": return try click(a)
    case "type": return try typeText(a)
    case "press": return try press(a)
    case "scroll": return try scroll(a)
    case "quit": DispatchQueue.main.async { exit(0) }; return ["ok": true]
    default: throw fail("unknown command \(cmd)")
    }
}

// ---- the socket ---------------------------------------------------------------------------------------
func peerPath(_ fd: Int32) -> String? {
    var pid: pid_t = 0
    var len = socklen_t(MemoryLayout<pid_t>.size)
    guard getsockopt(fd, 0 /* SOL_LOCAL */, 2 /* LOCAL_PEERPID */, &pid, &len) == 0 else { return nil }
    var buffer = [CChar](repeating: 0, count: 4096)
    guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
    return String(cString: buffer)
}

func serve(_ fd: Int32) {
    defer { close(fd) }
    if !allowedPeers.isEmpty {
        guard let path = peerPath(fd), allowedPeers.contains(path) else { return }
    }
    if allowedPid != 0 {
        var pid: pid_t = 0
        var len = socklen_t(MemoryLayout<pid_t>.size)
        guard getsockopt(fd, 0 /* SOL_LOCAL */, 2 /* LOCAL_PEERPID */, &pid, &len) == 0, pid == allowedPid else { return }
    }
    var data = Data()
    var byte: UInt8 = 0
    while read(fd, &byte, 1) == 1, byte != 10, data.count < 1_000_000 { data.append(byte) }
    var reply: JSON
    if let request = (try? JSONSerialization.jsonObject(with: data)) as? JSON, (request["token"] as? String) == token, let cmd = request["cmd"] as? String {
        do { reply = try handle(cmd, (request["args"] as? JSON) ?? [:]) } catch let f as Fail { reply = ["ok": false, "error": f.message] } catch { reply = ["ok": false, "error": "\(error)"] }
    } else {
        reply = ["ok": false, "error": "refused"]
    }
    if let out = try? JSONSerialization.data(withJSONObject: reply) { _ = out.withUnsafeBytes { write(fd, $0.baseAddress, out.count) }; _ = write(fd, "\n", 1) }
}

unlink(socketPath)
let listener = socket(AF_UNIX, SOCK_STREAM, 0)
var address = sockaddr_un()
address.sun_family = sa_family_t(AF_UNIX)
_ = withUnsafeMutablePointer(to: &address.sun_path.0) { ptr in socketPath.withCString { strncpy(ptr, $0, 103) } }
let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
guard bound == 0, listen(listener, 4) == 0 else { FileHandle.standardError.write(Data("could not listen on \(socketPath)\n".utf8)); exit(1) }
chmod(socketPath, 0o600)

// one action at a time, in order
let queue = DispatchQueue(label: "llama.computer")
DispatchQueue.global().async {
    while true {
        let fd = accept(listener, nil, nil)
        if fd >= 0 { queue.async { serve(fd) } }
    }
}
// a background app: no Dock icon, no menu bar
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
