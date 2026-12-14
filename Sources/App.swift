import Cocoa
import WebKit
import UniformTypeIdentifiers

@main
enum HerArchiveMain {
    static func main() {
        let application = NSApplication.shared
        let delegate = ArchiveAppDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        application.run()
        withExtendedLifetime(delegate) {}
    }
}

final class ArchiveAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var loadingView: NSView?
    private var server: LocalWebServer?
    private var baseURL: URL?
    private var presentingLoadError = false
    private var checkingUnsavedChanges = false
    private var approvedWindowClose = false
    private var approvedTermination = false
    private var activeDownloads: [ObjectIdentifier: WKDownload] = [:]
    private var downloadTargets: [ObjectIdentifier: DownloadTarget] = [:]
    private var cancelledDownloads: Set<ObjectIdentifier> = []
    private let port: UInt16 = 18766

    private struct DownloadTarget {
        let finalURL: URL
        let temporaryURL: URL
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if activateOtherInstance() { return }
        makeMenus()
        makeWindow()
        startArchive()
    }

    private func activateOtherInstance() -> Bool {
        guard let identifier = Bundle.main.bundleIdentifier else { return false }
        if let other = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
            .first(where: { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }) {
            other.activate(options: [.activateAllWindows])
            NSApp.terminate(nil)
            return true
        }
        return false
    }

    private func makeWindow() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.userContentController = WKUserContentController()
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.underPageBackgroundColor = NSColor(calibratedRed: 0.96, green: 0.95, blue: 0.98, alpha: 1)

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1220, height: 850),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "藏星 · 她的私人档案馆"
        window.contentMinSize = NSSize(width: 850, height: 640)
        window.backgroundColor = NSColor(calibratedRed: 0.96, green: 0.95, blue: 0.98, alpha: 1)
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.fullScreenPrimary]
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("HerArchiveMainWindow")
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        showLoading()
    }

    private func startArchive() {
        guard let resources = Bundle.main.resourceURL else {
            fatalLaunchError("应用资源不完整", message: "请重新解压或重新复制「藏星.app」，然后再打开。")
            return
        }
        let root = resources.appendingPathComponent("Web", isDirectory: true)
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent("index.html").path) else {
            fatalLaunchError("应用资源不完整", message: "没有找到档案馆页面。请重新复制完整的「藏星.app」。")
            return
        }
        do {
            let localServer = LocalWebServer(root: root, port: port)
            let url = try localServer.start()
            server = localServer
            baseURL = url
            showLoading()
            webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
        } catch {
            server?.stop()
            server = nil
            let alert = NSAlert()
            alert.messageText = "暂时无法打开档案馆"
            alert.informativeText = "\(error.localizedDescription)\n\n请关闭其他正在运行的藏星窗口或占用本机端口的程序，然后重试。档案数据不会被清除。"
            alert.alertStyle = .warning
            alert.addButton(withTitle: "重试")
            alert.addButton(withTitle: "退出")
            alert.beginSheetModal(for: window) { [weak self] response in
                if response == .alertFirstButtonReturn { self?.startArchive() }
                else { NSApp.terminate(nil) }
            }
        }
    }

    private func fatalLaunchError(_ title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.addButton(withTitle: "退出")
        alert.beginSheetModal(for: window) { _ in NSApp.terminate(nil) }
    }

    private func showLoading() {
        guard loadingView == nil else { return }
        let overlay = NSView()
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = NSColor(calibratedRed: 0.96, green: 0.95, blue: 0.98, alpha: 1).cgColor
        overlay.translatesAutoresizingMaskIntoConstraints = false
        let spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .regular
        spinner.startAnimation(nil)
        let label = NSTextField(labelWithString: "正在打开她的宇宙…")
        label.textColor = NSColor(calibratedRed: 0.55, green: 0.44, blue: 0.65, alpha: 1)
        label.font = NSFont.systemFont(ofSize: 14)
        let stack = NSStackView(views: [spinner, label])
        stack.orientation = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(stack)
        webView.addSubview(overlay)
        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: webView.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: webView.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: webView.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: webView.bottomAnchor),
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor)
        ])
        loadingView = overlay
    }

    private func hideLoading() {
        loadingView?.removeFromSuperview()
        loadingView = nil
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if approvedWindowClose { return true }
        _ = requestArchiveLeave { [weak self, weak sender] allowed in
            guard let self = self, let sender = sender, allowed else { return }
            self.approvedWindowClose = true
            sender.performClose(nil)
            self.approvedWindowClose = false
        }
        return false
    }

    func windowWillClose(_ notification: Notification) {
        // Closing the last window quits this application. Reuse the approval
        // just obtained by windowShouldClose rather than asking a second time.
        approvedTermination = true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if approvedTermination { return .terminateNow }
        let started = requestArchiveLeave { [weak self, weak sender] allowed in
            guard let self = self, let sender = sender else { return }
            self.approvedTermination = allowed
            sender.reply(toApplicationShouldTerminate: allowed)
        }
        return started ? .terminateLater : .terminateCancel
    }

    @discardableResult private func requestArchiveLeave(_ completion: @escaping (Bool) -> Void) -> Bool {
        guard !checkingUnsavedChanges else { return false }
        checkingUnsavedChanges = true
        let finish: (Bool, Bool) -> Void = { [weak self] allowed, failed in
            // Even when there is no page yet, reply only after
            // applicationShouldTerminate has returned terminateLater.
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.checkingUnsavedChanges = false
                completion(allowed)
                if failed, let window = self.window, window.isVisible, window.attachedSheet == nil {
                    self.showInformation("暂时无法确认编辑状态", message: "请先保存当前修改，再重试。窗口已保留。")
                }
            }
        }
        guard let webView = webView, webView.url != nil else { finish(true, false); return true }
        let script = "typeof window.herArchive?.requestLeave === 'function' ? window.herArchive.requestLeave() : true"
        webView.evaluateJavaScript(script) { value, error in
            finish(error == nil && (value as? Bool) == true, error != nil)
        }
        return true
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        for download in activeDownloads.values { download.cancel { _ in } }
        for target in downloadTargets.values { try? FileManager.default.removeItem(at: target.temporaryURL) }
        server?.stop()
    }

    private func makeMenus() {
        let main = NSMenu()
        NSApp.mainMenu = main

        let appMenu = NSMenu(title: "藏星")
        appMenu.addItem(withTitle: "关于藏星", action: #selector(showAbout), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏藏星", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出藏星", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        addMenu(appMenu, to: main)

        let file = NSMenu(title: "文件")
        let sections = [("她的主页", "overview"), ("稿件收藏", "collection"), ("我的创作", "creations"), ("身价账本", "value"), ("角色档案", "profile"), ("创作日记", "diary")]
        for (index, entry) in sections.enumerated() {
            let item = file.addItem(withTitle: entry.0, action: #selector(openSection(_:)), keyEquivalent: "\(index + 1)")
            item.representedObject = entry.1
            item.target = self
        }
        file.addItem(.separator())
        let save = file.addItem(withTitle: "保存当前修改", action: #selector(saveCurrent), keyEquivalent: "s")
        save.target = self
        let backup = file.addItem(withTitle: "备份与恢复…", action: #selector(openBackup), keyEquivalent: "b")
        backup.keyEquivalentModifierMask = [.command, .shift]
        backup.target = self
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        addMenu(file, to: main)

        let edit = NSMenu(title: "编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        addMenu(edit, to: main)

        let view = NSMenu(title: "显示")
        let reload = view.addItem(withTitle: "重新载入", action: #selector(reloadArchive), keyEquivalent: "r")
        reload.target = self
        view.addItem(.separator())
        let larger = view.addItem(withTitle: "放大", action: #selector(zoomIn), keyEquivalent: "+")
        larger.target = self
        let smaller = view.addItem(withTitle: "缩小", action: #selector(zoomOut), keyEquivalent: "-")
        smaller.target = self
        let reset = view.addItem(withTitle: "实际大小", action: #selector(resetZoom), keyEquivalent: "0")
        reset.target = self
        view.addItem(.separator())
        let fullScreen = view.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.command, .control]
        addMenu(view, to: main)

        let windowMenu = NSMenu(title: "窗口")
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "前置全部窗口", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        addMenu(windowMenu, to: main)
        NSApp.windowsMenu = windowMenu

        let help = NSMenu(title: "帮助")
        let migration = help.addItem(withTitle: "从旧版迁移与备份…", action: #selector(showMigrationHelp), keyEquivalent: "")
        migration.target = self
        let guide = help.addItem(withTitle: "藏星使用说明…", action: #selector(showUsageHelp), keyEquivalent: "?")
        guide.target = self
        addMenu(help, to: main)
        NSApp.helpMenu = help
        appMenu.items.first?.target = self
    }

    private func addMenu(_ menu: NSMenu, to main: NSMenu) {
        let holder = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        holder.submenu = menu
        main.addItem(holder)
    }

    @objc private func showAbout() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "藏星",
            .applicationVersion: version,
            .version: "",
            .credits: NSAttributedString(string: "她的私人档案馆\n收藏稿件与自己的创作，珍藏每一份喜欢。\n\n档案仅保存在这台 Mac；建议定期导出完整备份。", attributes: [.font: NSFont.systemFont(ofSize: 12)])
        ])
    }

    @objc private func openSection(_ sender: NSMenuItem) {
        guard let route = sender.representedObject as? String else { return }
        openRoute(route)
    }

    private func openRoute(_ route: String) {
        let allowed = ["overview", "collection", "creations", "value", "profile", "diary"]
        guard allowed.contains(route) else { return }
        webView.evaluateJavaScript("document.querySelector('[data-route=\"\(route)\"]')?.click()", completionHandler: nil)
        window.makeKeyAndOrderFront(nil)
    }

    @objc private func openBackup() { openRoute("profile") }
    @objc private func saveCurrent() {
        guard !checkingUnsavedChanges else { return }
        webView.evaluateJavaScript("if (typeof window.herArchive?.saveCurrent === 'function') { void window.herArchive.saveCurrent(); }", completionHandler: nil)
    }
    @objc private func reloadArchive() {
        _ = requestArchiveLeave { [weak self] allowed in
            guard let self = self, allowed else { return }
            self.performReloadArchive()
        }
    }
    private func performReloadArchive() {
        if server != nil { showLoading(); webView.reload() }
        else { startArchive() }
    }
    @objc private func zoomIn() { webView.pageZoom = min(1.5, webView.pageZoom + 0.1) }
    @objc private func zoomOut() { webView.pageZoom = max(0.7, webView.pageZoom - 0.1) }
    @objc private func resetZoom() { webView.pageZoom = 1 }

    @objc private func showMigrationHelp() {
        showInformation("从旧版迁移到 Mac 应用", message: "1. 在旧版中进入「角色档案」，点击「导出完整备份」，保存 JSON 文件。\n\n2. 在本应用进入「角色档案」，点击「导入备份」，选择刚保存的 JSON 文件，并核对后确认导入。\n\n旧浏览器与本应用的档案各自独立，本应用不会读取浏览器的私人数据。以后更新本应用时，继续使用同一个藏星应用即可保留档案。\n\n完整备份包含设定、原图、约稿金额、自创估价和创作日记。建议定期导出，并妥善保管。")
    }

    @objc private func showUsageHelp() {
        showInformation("使用藏星", message: "角色档案：设置她的名字、头像、生日、外貌、性格和故事。\n\n稿件收藏：上传约稿图片，按已确认金额或分类预估记录；支持本地付款截图识别。\n\n我的创作：上传自己为她创作的图片，估价可选填。留空仍能收藏，填写后会加入总身价。\n\n创作日记：记录文字日记、灵感和角色故事，支持日期、标签与搜索。日记会包含在完整备份中。\n\n总身价＝约稿已确认金额＋约稿预估＋自创估价。同一作品的过程图、差分和成图可以分组，避免重复计价。\n\n按 ⌘S 保存当前表单；离开有未保存内容的页面时会提醒。所有内容保存在本机应用中。完整备份位于「角色档案」。")
    }

    private func showInformation(_ title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "知道了")
        alert.beginSheetModal(for: window)
    }

    private func isArchiveURL(_ url: URL) -> Bool {
        guard let base = baseURL else { return false }
        return url.scheme == base.scheme && url.host == base.host && url.port == base.port
    }

    private func isArchiveBlob(_ url: URL) -> Bool {
        guard let base = baseURL else { return false }
        let origin = "\(base.scheme ?? "http")://\(base.host ?? "127.0.0.1"):\(base.port ?? Int(port))"
        return url.scheme == "blob" && url.absoluteString.hasPrefix("blob:\(origin)/")
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if isArchiveURL(url) || isArchiveBlob(url) {
            decisionHandler(navigationAction.shouldPerformDownload ? .download : .allow)
            return
        }
        if url.absoluteString == "about:blank" { decisionHandler(.allow); return }
        if navigationAction.navigationType == .linkActivated && ["http", "https"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !navigationResponse.canShowMIMEType { decisionHandler(.download) }
        else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { prepareDownload(download) }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { prepareDownload(download) }

    private func prepareDownload(_ download: WKDownload) {
        activeDownloads[ObjectIdentifier(download)] = download
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { hideLoading() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { handleLoadError(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { handleLoadError(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        handleLoadError(NSError(domain: "HerArchive", code: 1, userInfo: [NSLocalizedDescriptionKey: "页面进程已停止，重新载入即可继续使用。已保存的档案不会丢失。 "]))
    }

    private func handleLoadError(_ error: Error) {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return }
        guard !presentingLoadError else { return }
        presentingLoadError = true
        hideLoading()
        let alert = NSAlert()
        alert.messageText = "档案馆暂时没有载入完成"
        alert.informativeText = "\(error.localizedDescription)\n\n可以重新载入；本机已保存的档案不会被清除。"
        alert.addButton(withTitle: "重新载入")
        alert.addButton(withTitle: "退出")
        alert.beginSheetModal(for: window) { [weak self] response in
            self?.presentingLoadError = false
            // This explicit recovery choice must also work when the page
            // process has stopped and can no longer answer a JavaScript check.
            if response == .alertFirstButtonReturn { self?.performReloadArchive() }
            else { NSApp.terminate(nil) }
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.title = "选择稿件、创作图片或备份"
        panel.prompt = "选择"
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp", "json"].compactMap { UTType(filenameExtension: $0) }
        panel.beginSheetModal(for: window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if isArchiveURL(url) { webView.load(navigationAction.request) }
        else if navigationAction.navigationType == .linkActivated && ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "藏星"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "藏星"
        alert.informativeText = message
        alert.addButton(withTitle: "确认")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { response in completionHandler(response == .alertFirstButtonReturn) }
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let key = ObjectIdentifier(download)
        let panel = NSSavePanel()
        panel.title = "保存备份或作品"
        panel.prompt = "保存"
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        let filename = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        panel.nameFieldStringValue = filename.isEmpty ? "藏星导出文件" : filename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        let ext = (filename as NSString).pathExtension
        if let type = UTType(filenameExtension: ext), !ext.isEmpty { panel.allowedContentTypes = [type] }
        panel.beginSheetModal(for: window) { [weak self] result in
            guard let self = self else { completionHandler(nil); return }
            guard result == .OK, let destination = panel.url else {
                self.cancelledDownloads.insert(key)
                completionHandler(nil)
                return
            }
            let temporary = destination.deletingLastPathComponent().appendingPathComponent(".her-archive-\(UUID().uuidString).partial")
            self.downloadTargets[key] = DownloadTarget(finalURL: destination, temporaryURL: temporary)
            completionHandler(temporary)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        defer { activeDownloads.removeValue(forKey: key); downloadTargets.removeValue(forKey: key); cancelledDownloads.remove(key) }
        guard let target = downloadTargets[key] else { return }
        do {
            if FileManager.default.fileExists(atPath: target.finalURL.path) {
                _ = try FileManager.default.replaceItemAt(target.finalURL, withItemAt: target.temporaryURL)
            } else {
                try FileManager.default.moveItem(at: target.temporaryURL, to: target.finalURL)
            }
            window.subtitle = "已保存：\(target.finalURL.lastPathComponent)"
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.window.subtitle = "" }
        } catch {
            showInformation("文件未能保存到目标位置", message: "\(error.localizedDescription)\n\n已下载的临时文件保留在：\n\(target.temporaryURL.path)\n\n你可以将它移动到其他位置。")
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let key = ObjectIdentifier(download)
        if let target = downloadTargets.removeValue(forKey: key) { try? FileManager.default.removeItem(at: target.temporaryURL) }
        activeDownloads.removeValue(forKey: key)
        let wasCancelled = cancelledDownloads.remove(key) != nil
        let nsError = error as NSError
        if wasCancelled || (nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled) { return }
        showInformation("文件没有保存完成", message: "\(error.localizedDescription)\n\n原档案与原图不会受到影响，你可以重新导出或下载。")
    }
}
