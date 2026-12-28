// The crab outside Claude, on a Mac: one small see-through window that never takes the keyboard. It draws what it is told
// and says where the mouse is. It reads only the size and place of other windows, so the crab can stand on them: no titles,
// no contents, and it needs no permission. Same lines in and out as pet-window.ps1.
import AppKit

setvbuf(stdout, nil, _IONBF, 0)
let mouth = NSLock()
func say(_ s: String) { mouth.lock(); FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!); mouth.unlock() }
func n(_ v: CGFloat) -> String { String(Int(v.rounded())) }

struct Dot { let box: CGRect; let color: NSColor; let turn: CGFloat; let mid: CGPoint }
struct Word { let x: CGFloat; let y: CGFloat; let isLeft: Bool; let size: CGFloat; let color: NSColor; let text: String }

func paint(_ hex: Substring) -> NSColor {
  let v = Int(hex.dropFirst(), radix: 16) ?? 0
  return NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

final class Canvas: NSView {
  var dots: [Dot] = []
  var word: Word?
  override var isFlipped: Bool { true }
  override var isOpaque: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  var onPress: () -> Void = {}
  override func mouseDown(with event: NSEvent) { onPress(); say("d") }
  override func draw(_ dirty: NSRect) {
    NSColor.clear.set()
    bounds.fill(using: .copy)
    NSGraphicsContext.current?.shouldAntialias = false
    for d in dots {
      d.color.set()
      guard abs(d.turn) > 0.5 else { d.box.fill(); continue }
      NSGraphicsContext.saveGraphicsState()
      let t = NSAffineTransform()
      t.translateX(by: d.mid.x, yBy: d.mid.y)
      t.rotate(byDegrees: d.turn)
      t.translateX(by: -d.mid.x, yBy: -d.mid.y)
      t.concat()
      NSGraphicsContext.current?.shouldAntialias = true
      d.box.insetBy(dx: -0.3, dy: -0.3).fill()
      NSGraphicsContext.restoreGraphicsState()
    }
    guard let w = word else { return }
    NSGraphicsContext.current?.shouldAntialias = true
    let text = NSAttributedString(string: w.text, attributes: [.font: NSFont.monospacedSystemFont(ofSize: w.size, weight: .bold), .foregroundColor: w.color])
    let size = text.size()
    let at = CGRect(x: w.isLeft ? w.x - size.width - 4 : w.x, y: w.y, width: size.width + 6, height: size.height)
    NSColor(srgbRed: 0.1, green: 0.1, blue: 0.1, alpha: 1).set()
    at.fill()
    text.draw(at: CGPoint(x: at.minX + 3, y: at.minY))
  }
}

final class Pet: NSObject, NSApplicationDelegate {
  let panel = NSPanel(contentRect: CGRect(x: -9000, y: -9000, width: 8, height: 8), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  let canvas = Canvas()
  let gate = NSLock()
  var next: String?
  var sent = ""
  var grip = CGRect.zero
  var home: Int?
  var isActive = false
  var watchTill = Date.distantPast
  var pressed: (id: Int, box: CGRect)?
  var wasDown = false
  var beatAt = Date.distantPast
  var downAt = Date.distantPast
  var saidAt = Date.distantPast
  var link: CADisplayLink?
  var isShown = false

  // macOS counts up from the bottom of the first screen; the crab counts down from its top.
  var top: CGFloat { NSScreen.screens.first?.frame.maxY ?? 0 }
  var mouse: CGPoint { let p = NSEvent.mouseLocation; return CGPoint(x: p.x, y: top - p.y) }

  func applicationDidFinishLaunching(_ note: Notification) {
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = false
    panel.level = .statusBar
    panel.hidesOnDeactivate = false
    panel.ignoresMouseEvents = true
    panel.isReleasedWhenClosed = false
    panel.animationBehavior = .none
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.contentView = canvas
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in self.screens() }
    canvas.onPress = { self.sent = "" }
    // In step with the screen: once per picture it shows, and paused while the crab is in the chat.
    link = NSScreen.main?.displayLink(target: self, selector: #selector(tick))
    link?.add(to: .main, forMode: .common)
    link?.isPaused = true
    Thread.detachNewThread { while true { Thread.sleep(forTimeInterval: 0.3); if self.isActive { self.windows() } } }
    Thread.detachNewThread {
      while let line = readLine() {
        if line.hasPrefix("F") || line == "H" {
          self.gate.lock(); let isFirst = self.next == nil; self.next = line; self.gate.unlock()
          if isFirst { DispatchQueue.main.async { self.showNext() } }
        }
        else if line == "watch" { DispatchQueue.main.async { self.sent = ""; self.watchTill = Date().addingTimeInterval(4); self.link?.isPaused = false } } // where the mouse goes, from before it picks up the crab in the chat
        else if line == "home" { DispatchQueue.main.async { self.findHome() } }
      }
      exit(0)
    }
    screens()
    windows()
    say("r")
  }

  func list(of app: pid_t? = nil) -> [(id: Int, box: CGRect)] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { w in
      guard (w[kCGWindowLayer as String] as? Int) == 0, (w[kCGWindowOwnerPID as String] as? Int32) != getpid(), app == nil || (w[kCGWindowOwnerPID as String] as? Int32) == app,
        (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.05, let id = w[kCGWindowNumber as String] as? Int,
        let b = w[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: b),
        box.width >= 120, box.height >= 60 else { return nil }
      return (id, box)
    }
  }

  func screens() {
    say("s" + NSScreen.screens.map { s in " \(n(s.frame.minX)),\(n(top - s.frame.maxY)),\(n(s.frame.width)),\(n(s.frame.height)),\(n(top - s.visibleFrame.minY)),\(n(s.backingScaleFactor))" }.joined())
  }

  func windows() {
    let all = list()
    say("w" + all.prefix(60).map { " \(n($0.box.minX)),\(n($0.box.minY)),\(n($0.box.maxX)),\(n($0.box.maxY))" }.joined())
    guard let id = home else { return }
    if let w = all.first(where: { $0.id == id }) { say("h \(n(w.box.minX)) \(n(w.box.minY))") } else { say("h") }
  }

  func findHome() {
    let p = mouse
    sent = ""
    tick()
    isActive = true
    link?.isPaused = false
    // A fast hand may be over another window by now; not seen at all, it is the one in front: pressing brought it there.
    let w = pressed ?? list(of: NSWorkspace.shared.frontmostApplication?.processIdentifier).first ?? list().first { $0.box.contains(p) }
    home = w?.id
    say("o \(n(p.x)) \(n(p.y)) \(n(w?.box.minX ?? 0)) \(n(w?.box.minY ?? 0)) 96 \(n(w?.box.width ?? 0)) \(n(w?.box.height ?? 0))")
  }

  @objc func tick() {
    let p = mouse
    let isDown = NSEvent.pressedMouseButtons & 1 == 1
    if !isActive {
      // The window the crab was picked up in. Not seen when that happened? Then it is the one in front: pressing brought it there.
      let isFresh = Date().timeIntervalSince(beatAt) < 0.3
      if isDown && !(isFresh && wasDown) { pressed = isFresh ? list().first { $0.box.contains(p) } : list(of: NSWorkspace.shared.frontmostApplication?.processIdentifier).first }
      // A quick hand has let go before the chat asks: it is still that window for a while.
      if isDown { downAt = Date(); watchTill = max(watchTill, Date().addingTimeInterval(1)) } else if Date().timeIntervalSince(downAt) > 3 { pressed = nil }
      if watchTill < Date() { link?.isPaused = true }
    }
    wasDown = isDown
    beatAt = Date()
    let line = "c \(n(p.x)) \(n(p.y)) \(NSEvent.pressedMouseButtons & 1)"
    // also now and then while it keeps still, so that keeping still is told from not looking
    if line != sent || Date().timeIntervalSince(saidAt) > 0.09 {
      sent = line
      saidAt = Date()
      say(line)
      if isShown && grip.contains(p) { say("m") }
    }
    // Only the crab itself takes the mouse; what is round it lets it through.
    let isThrough = !(isShown && grip.contains(p))
    if panel.ignoresMouseEvents != isThrough { panel.ignoresMouseEvents = isThrough }
    if isActive { say("t") }
  }

  func showNext() {
    gate.lock()
    let f = next
    next = nil
    gate.unlock()
    guard let frame = f else { return }
    if frame == "H" { isShown = false; isActive = false; link?.isPaused = true; panel.orderOut(nil); return }
    show(frame)
    if !isShown { isShown = true; panel.orderFrontRegardless(); say("shown") }
  }

  func show(_ line: String) {
    let parts = line.split(separator: "|")
    let a = parts[0].split(separator: " ").dropFirst().compactMap { Double($0) }.map { CGFloat($0) }
    guard a.count == 4 else { return say("e bad frame") }
    var dots: [Dot] = []
    var word: Word?
    var turn: CGFloat = 0
    var mid = CGPoint.zero
    for part in parts.dropFirst() {
      if part.first == "@" {
        let v = part.dropFirst().split(separator: ",").compactMap { Double($0) }
        if v.count == 3 { turn = CGFloat(v[0]); mid = CGPoint(x: v[1], y: v[2]) }
        continue
      }
      let q = part.split(separator: ",")
      let v = q.prefix(4).compactMap { Double($0) }.map { CGFloat($0) }
      guard v.count == 4, q.count > 4 else { continue }
      if q.count > 5 {
        let text = Data(base64Encoded: String(q[5])).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        word = Word(x: v[0], y: v[1], isLeft: v[2] == 1, size: v[3], color: paint(q[4]), text: text)
      } else if q[4] == "#pad" {
        grip = CGRect(x: a[0] + v[0], y: a[1] + v[1], width: v[2], height: v[3])
      } else {
        dots.append(Dot(box: CGRect(x: v[0], y: v[1], width: v[2], height: v[3]), color: paint(q[4]), turn: turn, mid: mid))
      }
    }
    canvas.dots = dots
    canvas.word = word
    panel.setFrame(CGRect(x: a[0], y: top - a[1] - a[3], width: a[2], height: a[3]), display: false)
    canvas.needsDisplay = true
    canvas.displayIfNeeded()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory) // no icon in the Dock
let pet = Pet()
app.delegate = pet
app.run()
