// 블록아웃 스튜디오의 Mac 창. 하는 일은 셋뿐이다: 스튜디오 서버를 켜고, 그 화면을 보여 주고, 끌 때 함께 끈다.
// 기능은 모두 web/과 server/에 있으므로 그쪽을 고치면 앱을 다시 만들 필요가 없다. 이 파일을 고쳤을 때만 app/build.sh를 다시 실행한다.
import AppKit
import WebKit

let port = Bundle.main.object(forInfoDictionaryKey: "StudioPort") as? String ?? "8771"
let home = URL(string: "http://127.0.0.1:\(port)/")!
let logFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/BlockoutStudio.log")

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!, web: WKWebView!, server: Process?, quitting = false

    // ── 켜기
    func applicationDidFinishLaunching(_ n: Notification) {
        menu()
        let c = WKWebViewConfiguration(); c.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: .zero, configuration: c); web.navigationDelegate = self; web.uiDelegate = self
        if #available(macOS 13.3, *) { web.isInspectable = true }
        web.underPageBackgroundColor = NSColor(red: 0.082, green: 0.09, blue: 0.102, alpha: 1)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "블록아웃 스튜디오"; window.minSize = NSSize(width: 900, height: 600); window.delegate = self; window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua); window.contentView = web; window.collectionBehavior = .fullScreenPrimary
        window.center(); window.setFrameAutosaveName("main"); window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        web.loadHTMLString("<body style='background:#15171a;color:#a2a6ac;font:15px system-ui;display:grid;place-content:center;height:95vh'>스튜디오를 켜는 중입니다</body>", baseURL: nil)
        alive { on in on ? self.show() : self.start() }
    }
    func show() { let test = CommandLine.arguments.contains("--selftest"); web.load(URLRequest(url: test ? URL(string: home.absoluteString + "#selftest")! : home)); window.makeFirstResponder(web) }

    /// 이 포트에서 스튜디오가 이미 켜져 있는지. 켜져 있으면 새로 켜지 않고 그대로 쓴다.
    func alive(_ done: @escaping (Bool) -> Void) {
        var r = URLRequest(url: home); r.timeoutInterval = 1.5; r.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: r) { d, _, _ in let on = d.flatMap { String(data: $0, encoding: .utf8) }?.contains("블록아웃") ?? false; DispatchQueue.main.async { done(on) } }.resume()
    }
    func folder() -> URL? {
        let fm = FileManager.default, saved = [UserDefaults.standard.string(forKey: "folder"), Bundle.main.object(forInfoDictionaryKey: "StudioFolder") as? String]
        for p in saved.compactMap({ $0 }) where fm.fileExists(atPath: p + "/studio") { return URL(fileURLWithPath: p) }
        let a = NSAlert(); a.messageText = "스튜디오 폴더를 찾을 수 없습니다"; a.informativeText = "폴더를 옮겼다면 blockout-studio 폴더를 골라 주세요. 문서 폴더 접근을 거절했다면 시스템 설정의 개인정보 보호 및 보안, 파일 및 폴더에서 허용해 주세요."
        a.addButton(withTitle: "폴더 고르기"); a.addButton(withTitle: "끄기"); guard a.runModal() == .alertFirstButtonReturn else { return nil }
        let o = NSOpenPanel(); o.canChooseDirectories = true; o.canChooseFiles = false; guard o.runModal() == .OK, let u = o.url, fm.fileExists(atPath: u.path + "/studio") else { return folder() }
        UserDefaults.standard.set(u.path, forKey: "folder"); return u
    }
    func start() {
        guard let dir = folder() else { quitting = true; return NSApp.terminate(nil) }
        FileManager.default.createFile(atPath: logFile.path, contents: nil); let log = try? FileHandle(forWritingTo: logFile)
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-lc", "exec \"$0\" --no-open --port \"$1\"", dir.path + "/studio", port]; p.currentDirectoryURL = dir
        p.standardOutput = log; p.standardError = log; p.standardInput = FileHandle.nullDevice
        do { try p.run() } catch { return fail(error.localizedDescription) }
        server = p; wait(60)
    }
    func wait(_ left: Int) {
        alive { on in
            if on { return self.show() }
            if left == 0 || self.server?.isRunning != true { return self.fail((try? String(contentsOf: logFile, encoding: .utf8)) ?? "") }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.wait(left - 1) }
        }
    }
    func fail(_ why: String) {
        let a = NSAlert(); a.messageText = "스튜디오를 켜지 못했습니다"; a.informativeText = String(why.suffix(700)); a.addButton(withTitle: "다시 시도"); a.addButton(withTitle: "끄기")
        if a.runModal() == .alertFirstButtonReturn { server?.terminate(); server = nil; alive { $0 ? self.show() : self.start() } } else { quitting = true; NSApp.terminate(nil) }
    }

    // ── 끄기. 내보내는 중이면 먼저 묻는다.
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
    func windowShouldClose(_ w: NSWindow) -> Bool { NSApp.terminate(nil); return false }
    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateNow }
        var answered = false; let end = { (ok: Bool) in if !answered { answered = true; NSApp.reply(toApplicationShouldTerminate: ok) } }
        web.evaluateJavaScript("!!(window.studio && studio.A.busy)") { v, _ in
            guard v as? Bool == true, !answered else { return end(true) }
            answered = true; let a = NSAlert(); a.messageText = "영상을 내보내는 중입니다"; a.informativeText = "지금 끄면 만들던 영상은 저장되지 않습니다."; a.addButton(withTitle: "계속 내보내기"); a.addButton(withTitle: "끄기")
            NSApp.reply(toApplicationShouldTerminate: a.runModal() == .alertSecondButtonReturn)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { end(true) }; return .terminateLater
    }
    func applicationWillTerminate(_ n: Notification) { if let p = server, p.isRunning { p.terminate() } } // 내가 켠 서버만 끈다
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows v: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

    // ── 화면이 부탁하는 일
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload { return done(.download) }
        guard let u = a.request.url, ["http", "https"].contains(u.scheme ?? "") else { return done(.allow) }
        if u.host == home.host && u.port == home.port { return done(.allow) }
        NSWorkspace.shared.open(u); done(.cancel) // 바깥 주소는 브라우저에서 연다
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { if let u = a.request.url { NSWorkspace.shared.open(u) }; return nil }
    func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping (URL?) -> Void) {
        let s = NSSavePanel(); s.nameFieldStringValue = name; s.beginSheetModal(for: window) { ok in guard ok == .OK, let u = s.url else { return done(nil) }; try? FileManager.default.removeItem(at: u); done(u) } // 덮어쓸지는 저장 창이 이미 물었다
    }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.beginSheetModal(for: window) { done($0 == .OK ? o.urls : nil) }
    }
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler done: @escaping (WKPermissionDecision) -> Void) { done(o.host == home.host && type == .microphone ? .grant : .deny) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { show() }

    // ── 메뉴
    @objc func reload() { web.reload() }
    @objc func finder() { if let d = folder() { NSWorkspace.shared.open(d) } }
    @objc func browser() { NSWorkspace.shared.open(home) }
    func menu() {
        let main = NSMenu(); func add(_ title: String, _ items: [NSMenuItem]) { let i = NSMenuItem(), m = NSMenu(title: title); items.forEach(m.addItem); i.submenu = m; main.addItem(i) }
        func item(_ t: String, _ s: Selector, _ k: String, _ mask: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mask; return i }
        add("블록아웃 스튜디오", [item("블록아웃 스튜디오 가리기", #selector(NSApplication.hide(_:)), "h"), .separator(), item("블록아웃 스튜디오 끄기", #selector(NSApplication.terminate(_:)), "q")])
        add("파일", [item("스튜디오 폴더 열기", #selector(finder), "o"), item("브라우저에서도 열기", #selector(browser), "b", [.command, .shift])])
        add("편집", [item("실행 취소", Selector(("undo:")), "z"), item("다시 실행", Selector(("redo:")), "z", [.command, .shift]), .separator(), item("오려두기", #selector(NSText.cut(_:)), "x"), item("복사", #selector(NSText.copy(_:)), "c"), item("붙여넣기", #selector(NSText.paste(_:)), "v"), item("전체 선택", #selector(NSText.selectAll(_:)), "a")])
        add("보기", [item("화면 새로 열기", #selector(reload), "r"), item("전체 화면", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        add("윈도우", [item("최소화", #selector(NSWindow.performMiniaturize(_:)), "m"), item("닫기", #selector(NSWindow.performClose(_:)), "w")]); NSApp.mainMenu = main
    }
}
let app = NSApplication.shared, delegate = App(); app.delegate = delegate; app.setActivationPolicy(.regular); app.run()
