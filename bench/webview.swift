// この Mac の WKWebView（アプリと同じもの）で、bench/ops.js を動かす。
//   npm run build && node bench/webview.mjs
import Cocoa
import WebKit
let a = CommandLine.arguments, url = URL(string: a[1])!, book = try! String(contentsOfFile: a[2], encoding: .utf8), ops = try! String(contentsOfFile: a[3], encoding: .utf8)
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
let conf = WKWebViewConfiguration(); conf.websiteDataStore = .nonPersistent()
conf.userContentController.addUserScript(WKUserScript(source: "localStorage.setItem('fude.drafts-kept:（サンプル）','true');window.__fudeBook=\(book)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: .borderless, backing: .buffered, defer: false)
win.alphaValue = 0.02; win.ignoresMouseEvents = true
let web = WKWebView(frame: win.contentView!.bounds, configuration: conf); win.contentView!.addSubview(web); win.orderFrontRegardless()
let off = Selector(("_setWindowOcclusionDetectionEnabled:")); if web.responds(to: off) { typealias F = @convention(c) (AnyObject, Selector, Bool) -> Void; unsafeBitCast(web.method(for: off), to: F.self)(web, off, false) }
web.load(URLRequest(url: url))
func finish(_ s: String) { print(s); exit(0) }
// 結果は窓に置き、こちらから見に行く。
let script = """
(async()=>{while(!window.__desk||!document.querySelector('.manuscript'))await new Promise(r=>setTimeout(r,50));await new Promise(r=>setTimeout(r,1500));window.__run=(0,eval)(code);window.__result=JSON.stringify(await window.__run)})().catch(e=>window.__result='ERR '+e);0
"""
let code = String(data: try! JSONSerialization.data(withJSONObject: [ops]), encoding: .utf8)!
DispatchQueue.main.asyncAfter(deadline: .now() + 3) { web.evaluateJavaScript("window.code=\(code)[0];" + script) { _, e in if let e { finish("ERR \(e)") } } }
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in web.evaluateJavaScript("window.__result ?? ''") { r, _ in if let r = r as? String, !r.isEmpty { finish(r) } } }
DispatchQueue.main.asyncAfter(deadline: .now() + 170) { finish("時間切れ") }
app.run()
