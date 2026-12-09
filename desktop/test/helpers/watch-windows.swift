// Proof tool for C-73: samples, every INTERVAL ms until killed, (1) which app is frontmost and (2) every window that belongs to a
// process whose executable lives under a given folder (the test Electron), and whether any part of it is on an active display.
//   swiftc -O watch-windows.swift -o /tmp/watch-windows && /tmp/watch-windows <root-pid> [interval-ms]
// "belongs to the test" = the process is the root pid (the spec's node process) or any descendant of it, so other apps (the
// owner's, other builders' Electron) are never counted.
// Output, one JSON line per sample: {"t":..,"front":"<app>","frontIsTest":bool,"windows":N,"onDisplay":N,"frames":[[x,y,w,h],..]}
import AppKit
import CoreGraphics
import Foundation

let root = CommandLine.arguments.count > 1 ? (Int32(CommandLine.arguments[1]) ?? 0) : 0
let interval = CommandLine.arguments.count > 2 ? (Double(CommandLine.arguments[2]) ?? 100) : 100

func descendants(of root: Int32) -> Set<Int32> {
	let p = Process()
	p.executableURL = URL(fileURLWithPath: "/bin/ps")
	p.arguments = ["-axo", "pid=,ppid="]
	let pipe = Pipe()
	p.standardOutput = pipe
	try? p.run()
	let data = pipe.fileHandleForReading.readDataToEndOfFile()
	p.waitUntilExit()
	var kids: [Int32: [Int32]] = [:]
	for line in (String(data: data, encoding: .utf8) ?? "").split(separator: "\n") {
		let f = line.split(separator: " ")
		if f.count == 2, let a = Int32(f[0]), let b = Int32(f[1]) { kids[b, default: []].append(a) }
	}
	var out: Set<Int32> = [root]
	var todo = [root]
	while let n = todo.popLast() { for k in kids[n] ?? [] where !out.contains(k) { out.insert(k); todo.append(k) } }
	return out
}

func displays() -> [CGRect] {
	var count: UInt32 = 0
	CGGetActiveDisplayList(0, nil, &count)
	var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
	CGGetActiveDisplayList(count, &ids, &count)
	return ids.map { CGDisplayBounds($0) }
}

let start = Date()
setbuf(stdout, nil)
while true {
	let pids = descendants(of: root)
	let screens = displays()
	var total = 0
	var on = 0
	var frames: [[Int]] = []
	let list = (CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]]) ?? []
	for w in list {
		guard let pid = w[kCGWindowOwnerPID as String] as? Int32, pids.contains(pid) else { continue }
		guard let b = w[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
		let layer = w[kCGWindowLayer as String] as? Int ?? 0
		let alpha = w[kCGWindowAlpha as String] as? Double ?? 1
		let isOn = (w[kCGWindowIsOnscreen as String] as? Bool) ?? false
		let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
		if r.width < 50 || r.height < 50 || alpha == 0 || layer < 0 { continue }
		total += 1
		if isOn && screens.contains(where: { $0.intersects(r) }) { on += 1 }
		frames.append([Int(r.minX), Int(r.minY), Int(r.width), Int(r.height)])
	}
	let frontApp = NSWorkspace.shared.frontmostApplication
	let front = frontApp?.localizedName ?? "?"
	let frontIsTest = frontApp.map { pids.contains($0.processIdentifier) } ?? false
	print("{\"t\":\(Int(Date().timeIntervalSince(start) * 1000)),\"front\":\"\(front)\",\"frontIsTest\":\(frontIsTest),\"windows\":\(total),\"onDisplay\":\(on),\"frames\":\(frames)}")
	Thread.sleep(forTimeInterval: interval / 1000)
}
