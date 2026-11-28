// Benchtop.app — native macOS shell around the Benchtop web app.
// Starts the local Node server (bundled in Resources/app) if it isn't already running and shows it in a WKWebView.
import Cocoa
import WebKit

let PORT = ProcessInfo.processInfo.environment["BENCHTOP_PORT"] ?? "47820"
let BASE = URL(string: "http://localhost:\(PORT)/")!

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var retries = 0

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        let cfg = WKWebViewConfiguration()
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Benchtop"
        window.titlebarAppearsTransparent = false
        window.contentView = web
        window.setFrameAutosaveName("BenchtopMain")
        if !window.setFrameUsingName("BenchtopMain") { window.center() }
        window.minSize = NSSize(width: 980, height: 600)
        window.makeKeyAndOrderFront(nil)
        web.loadHTMLString("<html><body style='font:15px -apple-system;display:grid;place-items:center;height:90vh;color:#667'>Starting Benchtop…</body></html>", baseURL: nil)
        ensureServer { ok in
            if ok { self.web.load(URLRequest(url: BASE)) }
            else { self.showError("Couldn't start the Benchtop server. Make sure Node.js is installed (brew install node).") }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ n: Notification) { server?.terminate() }

    // MARK: server
    func healthy(_ done: @escaping (Bool) -> Void) {
        var req = URLRequest(url: BASE.appendingPathComponent("api/health"))
        req.timeoutInterval = 1.2
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            let ok = (resp as? HTTPURLResponse)?.statusCode == 200 && (data.flatMap { String(data: $0, encoding: .utf8) }?.contains("benchtop") ?? false)
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    func nodePath() -> String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "\(home)/.local/bin/node", "\(home)/.volta/bin/node", "/usr/bin/node"]
        if let found = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) { return found }
        let nvm = "\(home)/.nvm/versions/node"
        if let vs = try? FileManager.default.contentsOfDirectory(atPath: nvm).sorted().last { return "\(nvm)/\(vs)/bin/node" }
        return nil
    }

    func ensureServer(_ done: @escaping (Bool) -> Void) {
        healthy { ok in
            if ok { return done(true) }
            guard let node = self.nodePath(), let res = Bundle.main.resourcePath else { return done(false) }
            let p = Process()
            p.executableURL = URL(fileURLWithPath: node)
            p.arguments = ["\(res)/app/server/server.js"]
            var env = ProcessInfo.processInfo.environment
            env["BENCHTOP_PORT"] = PORT
            p.environment = env
            let logURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/benchtop-server.log")
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
            if let h = try? FileHandle(forWritingTo: logURL) { h.seekToEndOfFile(); p.standardOutput = h; p.standardError = h }
            do { try p.run() } catch { return done(false) }
            self.server = p
            self.waitHealthy(40, done)
        }
    }

    func waitHealthy(_ left: Int, _ done: @escaping (Bool) -> Void) {
        healthy { ok in
            if ok { return done(true) }
            if left <= 0 { return done(false) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.waitHealthy(left - 1, done) }
        }
    }

    func showError(_ msg: String) {
        web.loadHTMLString("<html><body style='font:15px -apple-system;display:grid;place-items:center;height:90vh;color:#a33;text-align:center'>\(msg)</body></html>", baseURL: nil)
    }

    // MARK: navigation — keep the app local, open everything else in the browser
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload || (a.request.url?.path.contains("/export/") ?? false) { return decisionHandler(.download) }
        if let u = a.request.url, let host = u.host, host != "localhost" && host != "127.0.0.1", a.navigationType == .linkActivated {
            NSWorkspace.shared.open(u); return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let h = r.response as? HTTPURLResponse, (h.value(forHTTPHeaderField: "Content-Disposition") ?? "").contains("attachment") { return decisionHandler(.download) }
        decisionHandler(r.canShowMIMEType ? .allow : .download)
    }
    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ w: WKWebView, navigationResponse: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        if retries < 5 { retries += 1; DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.ensureServer { if $0 { w.load(URLRequest(url: BASE)) } } } }
    }

    // MARK: downloads → ~/Downloads
    var lastDownload: URL?
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        var url = dir.appendingPathComponent(suggestedFilename)
        let base = url.deletingPathExtension().lastPathComponent, ext = url.pathExtension
        var i = 2
        while FileManager.default.fileExists(atPath: url.path) { url = dir.appendingPathComponent("\(base) \(i)" + (ext.isEmpty ? "" : ".\(ext)")); i += 1 }
        lastDownload = url
        completionHandler(url)
    }
    func downloadDidFinish(_ d: WKDownload) {
        if let u = lastDownload { NSWorkspace.shared.activateFileViewerSelecting([u]) }
    }

    // MARK: JS panels + file picker
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = m; a.runModal(); completionHandler()
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel(); panel.allowsMultipleSelection = p.allowsMultipleSelection; panel.canChooseDirectories = false
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { if u.path.contains("/export/") { w.startDownload(using: a.request) { $0.delegate = self } } else { NSWorkspace.shared.open(u) } }
        return nil
    }

    // MARK: menu
    @objc func reload() { web.reload() }
    @objc func openInBrowser() { NSWorkspace.shared.open(BASE) }
    @objc func openProjectsFolder() { NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/Benchtop")) }
    @objc func zoomIn() { web.pageZoom = min(2, web.pageZoom + 0.1) }
    @objc func zoomOut() { web.pageZoom = max(0.6, web.pageZoom - 0.1) }
    @objc func zoomReset() { web.pageZoom = 1 }

    func buildMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) { let m = NSMenu(title: title); items.forEach { m.addItem($0) }; let it = NSMenuItem(); it.submenu = m; main.addItem(it) }
        func item(_ t: String, _ s: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mods; return i }
        sub("Benchtop", [item("About Benchtop", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
                         item("Hide Benchtop", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(),
                         item("Quit Benchtop", #selector(NSApplication.terminate(_:)), "q")])
        sub("File", [item("Open Projects Folder", #selector(openProjectsFolder)), item("Open in Browser", #selector(openInBrowser)), .separator(), item("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        sub("Edit", [item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        sub("View", [item("Reload", #selector(reload), "r", [.command, .shift]), .separator(), item("Bigger Interface", #selector(zoomIn), "=", [.command, .shift]), item("Smaller Interface", #selector(zoomOut), "-", [.command, .shift]), item("Actual Size", #selector(zoomReset), "0", [.command, .shift]),
                     .separator(), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        sub("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:)))])
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.activate(ignoringOtherApps: true)
app.run()
