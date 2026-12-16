import Foundation
import UIKit
import AVFoundation
import WebKit
import Capacitor
import CryptoKit
import Security

@objc(DingNativePlugin)
public class DingNativePlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    public let identifier = "DingNativePlugin"
    public let jsName = "DingNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSpeaking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNeteaseLogin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAlive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setIdleTimerDisabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureEncrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secureDecrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCookies", returnType: CAPPluginReturnPromise)
    ]

    private let synthesizer = AVSpeechSynthesizer()
    private var pendingSpeakCall: CAPPluginCall?

    public override func load() {
        synthesizer.delegate = self
    }

    @objc func speak(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let rateInput = call.getFloat("rate") ?? 1.05
        let volumeInput = call.getFloat("volume") ?? 1.0

        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            call.resolve()
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers, .mixWithOthers])
                try session.setActive(true)
            } catch {
                // Proceed even if audio session category fails
            }

            if self.synthesizer.isSpeaking {
                self.synthesizer.stopSpeaking(at: .immediate)
            }

            let utterance = AVSpeechUtterance(string: text)
            utterance.voice = AVSpeechSynthesisVoice(language: "zh-CN")
            let mappedRate = AVSpeechUtteranceDefaultSpeechRate * max(0.7, min(1.5, rateInput))
            utterance.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, mappedRate))
            utterance.volume = max(0.1, min(1.0, volumeInput))

            self.pendingSpeakCall?.resolve()
            self.pendingSpeakCall = call
            self.synthesizer.speak(utterance)
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        pendingSpeakCall?.resolve()
        pendingSpeakCall = nil
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        pendingSpeakCall?.resolve()
        pendingSpeakCall = nil
    }

    @objc func stopSpeaking(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.synthesizer.stopSpeaking(at: .immediate)
            call.resolve()
        }
    }

    @objc func openNeteaseLogin(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let rootVC = self.bridge?.viewController else {
                call.reject("无法获取当前视图控制器")
                return
            }

            let loginVC = NeteaseLoginViewController { cookie in
                if let cookie = cookie, !cookie.isEmpty {
                    call.resolve(["cookie": cookie])
                } else {
                    call.reject("已取消登录")
                }
            }
            let nav = UINavigationController(rootViewController: loginVC)
            nav.modalPresentationStyle = .pageSheet
            rootVC.present(nav, animated: true)
        }
    }

    @objc func setKeepAlive(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = enabled
            call.resolve()
        }
    }

    /* ---------------- 记住密码：Keychain 里的对称密钥 + AES/GCM ---------------- */

    private static let secureKeyService = "io.github.lebedevski.mccash.secure"
    private static let secureKeyAccount = "password-key"

    private func secureKey() -> SymmetricKey? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.secureKeyService,
            kSecAttrAccount as String: Self.secureKeyAccount,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
           let data = item as? Data {
            return SymmetricKey(data: data)
        }
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        let keyData = Data(bytes)
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.secureKeyService,
            kSecAttrAccount as String: Self.secureKeyAccount,
            kSecValueData as String: keyData,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        SecItemDelete(add as CFDictionary)
        guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { return nil }
        return SymmetricKey(data: keyData)
    }

    /// 读取 WKWebView 里 163.com 的 cookie（网页登录后的整套 cookie）
    @objc func getCookies(_ call: CAPPluginCall) {
        let urlString = call.getString("url") ?? "https://mcdev.webapp.163.com/"
        let host = URL(string: urlString)?.host ?? "mcdev.webapp.163.com"
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            let matched = cookies.filter { cookie in
                let domain = cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain
                return !cookie.value.isEmpty && (host == domain || host.hasSuffix("." + domain))
            }
            let header = matched.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
            call.resolve(["cookies": header])
        }
    }
    /// 原生 HTTP：显式带 Cookie 并返回 Set-Cookie（Android 侧同理）
    @objc func httpRequest(_ call: CAPPluginCall) {
        guard let urlStr = call.getString("url"), let url = URL(string: urlStr) else {
            call.reject("缺少 url")
            return
        }
        if !(urlStr.hasPrefix("https://mc-launcher.webapp.163.com/") || urlStr.hasPrefix("https://dl.reg.163.com/")) {
            call.reject("仅允许请求网易官方接口")
            return
        }
        let method = (call.getString("method") ?? "GET").uppercased()
        var req = URLRequest(url: url)
        req.httpMethod = method == "POST" ? "POST" : "GET"
        req.timeoutInterval = 20
        req.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
        req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", forHTTPHeaderField: "User-Agent")
        if let cookie = call.getString("cookieHeader"), !cookie.isEmpty {
            req.setValue(cookie, forHTTPHeaderField: "Cookie")
        }
        if method == "POST" {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = (call.getString("body") ?? "").data(using: .utf8)
        }
        URLSession.shared.dataTask(with: req) { data, response, error in
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            let http = response as? HTTPURLResponse
            var cookies: [String] = []
            if let headers = http?.allHeaderFields {
                for (k, v) in headers {
                    if let key = k as? String, key.lowercased() == "set-cookie", let val = v as? String {
                        cookies.append(val)
                    }
                }
            }
            call.resolve([
                "status": http?.statusCode ?? 0,
                "body": String(data: data ?? Data(), encoding: .utf8) ?? "",
                "setCookies": cookies
            ])
        }.resume()
    }
    @objc func secureEncrypt(_ call: CAPPluginCall) {
        guard let key = secureKey(),
              let plain = call.getString("plain"),
              let data = plain.data(using: .utf8),
              let sealed = try? AES.GCM.seal(data, using: key),
              let combined = sealed.combined else {
            call.reject("加密失败")
            return
        }
        call.resolve(["data": combined.base64EncodedString()])
    }

    @objc func secureDecrypt(_ call: CAPPluginCall) {
        guard let key = secureKey(),
              let cipherText = call.getString("cipher"),
              let combined = Data(base64Encoded: cipherText),
              let box = try? AES.GCM.SealedBox(combined: combined),
              let opened = try? AES.GCM.open(box, using: key),
              let plain = String(data: opened, encoding: .utf8) else {
            call.reject("解密失败")
            return
        }
        call.resolve(["data": plain])
    }
    @objc func setIdleTimerDisabled(_ call: CAPPluginCall) {
        let disabled = call.getBool("disabled") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = disabled
            call.resolve()
        }
    }
}

private final class NeteaseLoginViewController: UIViewController, WKNavigationDelegate {
    private let onComplete: (String?) -> Void
    private var webView: WKWebView!
    private var timer: Timer?
    private var initialCookie: String?
    private var pollTicks = 0
    private var completed = false

    init(onComplete: @escaping (String?) -> Void) {
        self.onComplete = onComplete
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "登录网易开发者平台"
        view.backgroundColor = .systemBackground

        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "取消",
            style: .plain,
            target: self,
            action: #selector(handleCancel)
        )

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        view.addSubview(webView)

        readSessionAndHeader { [weak self] existing, _ in
            self?.initialCookie = existing
        }

        if let url = URL(string: "https://mcdev.webapp.163.com/#/login/") {
            webView.load(URLRequest(url: url))
        }

        timer = Timer.scheduledTimer(withTimeInterval: 0.8, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            self.pollTicks += 1
            self.checkCookies()
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        timer?.invalidate()
        timer = nil
        if isBeingDismissed && !completed {
            completed = true
            onComplete(nil)
        }
    }

    @objc private func handleCancel() {
        finish(with: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        checkCookies()
    }

    private func readSessionAndHeader(_ completion: @escaping (String?, String) -> Void) {
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
            let matched = cookies.filter { cookie in
                cookie.domain.contains("163.com") && !cookie.value.isEmpty
            }
            let sess = matched.first { $0.name == "NTES_SESS" }?.value
            var map = [String: String]()
            for cookie in matched { map[cookie.name] = cookie.value }
            let header = map.map { "\($0.key)=\($0.value)" }.joined(separator: "; ")
            completion(sess, header)
        }
    }

    private func checkCookies() {
        guard !completed else { return }
        readSessionAndHeader { [weak self] sess, header in
            guard let self = self, let found = sess, !found.isEmpty, !self.completed else { return }
            let urlStr = self.webView.url?.absoluteString ?? ""
            let leftLogin = !urlStr.contains("#/login")
            let changed = self.initialCookie != found
            if changed || (leftLogin && self.pollTicks >= 2) {
                // 返回整套 cookie（含 P_INFO / S_INFO），外层用它就能稳定保持登录
                self.finish(with: header.isEmpty ? "NTES_SESS=\(found)" : header)
            }
        }
    }

    private func finish(with cookie: String?) {
        guard !completed else { return }
        completed = true
        timer?.invalidate()
        timer = nil
        dismiss(animated: true) { [onComplete] in
            onComplete(cookie)
        }
    }
}
