import UIKit
import WebKit
import CoreLocation
import AVFoundation

/// TruckRoute als iPhone-app: de web-app in een WKWebView, met GPS en spraak van iOS zelf,
/// zodat de navigatie ook doorloopt als het scherm uit staat.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = WebViewController()
        window?.makeKeyAndVisible()
        return true
    }
}

/// Voorkomt een geheugenlek tussen WKUserContentController en de controller.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(c, didReceive: m)
    }
}

final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate,
                               CLLocationManagerDelegate, AVSpeechSynthesizerDelegate {
    /// Online versie: updates komen vanzelf binnen. Zonder internet valt de app terug op de ingebouwde kopie.
    static let remote = URL(string: "https://wishgod2.github.io/truckroute/")!

    private var webView: WKWebView!
    private let location = CLLocationManager()
    private let speech = AVSpeechSynthesizer()
    private var usedFallback = false
    private var wantsGps = false

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let ucc = WKUserContentController()
        ucc.add(WeakHandler(self), name: "truckroute")
        // JavaScript-fouten doorsturen naar het iOS-logboek (handig bij testen).
        let hook = """
        (function(){var post=function(t){try{window.webkit.messageHandlers.truckroute.postMessage({type:'log',text:String(t)})}catch(e){}};
        window.addEventListener('error',function(e){post('error: '+e.message+' @'+e.filename+':'+e.lineno)});
        window.addEventListener('unhandledrejection',function(e){post('rejection: '+(e.reason&&e.reason.message||e.reason))});
        var ce=console.error;console.error=function(){post('console.error: '+Array.prototype.join.call(arguments,' '));ce.apply(console,arguments)};})();
        """
        ucc.addUserScript(WKUserScript(source: hook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = ucc

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.07, green: 0.08, blue: 0.11, alpha: 1)
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        location.activityType = .automotiveNavigation
        location.pausesLocationUpdatesAutomatically = false
        speech.delegate = self
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .voicePrompt,
                                                         options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
        // Voor tests kan een ander adres worden meegegeven: -startURL https://...
        let start = UserDefaults.standard.string(forKey: "startURL").flatMap(URL.init(string:)) ?? Self.remote
        webView.load(URLRequest(url: start, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 12))
    }

    // MARK: Ingebouwde kopie als er geen internet is
    private func loadFallback() {
        guard !usedFallback,
              let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "www") else { return }
        usedFallback = true
        webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("[TruckRoute] laden mislukt: %@", error.localizedDescription)
        loadFallback()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        NSLog("[TruckRoute] pagina geladen: %@", webView.url?.absoluteString ?? "?")
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { loadFallback() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // Links naar andere sites (zoals TomTom) openen in Safari.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, action.targetFrame?.isMainFrame == true,
           url.scheme == "https", url.host != Self.remote.host {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
    // Foutpagina (bijv. 404) van de online versie? Dan de ingebouwde kopie gebruiken.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            NSLog("[TruckRoute] pagina gaf fout %d", http.statusCode)
            decisionHandler(.cancel)
            DispatchQueue.main.async { self.loadFallback() }
            return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }
        return nil
    }

    // MARK: Berichten van de web-app
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "startGps": startGps()
        case "speak": if let text = body["text"] as? String { say(text, prio: (body["prio"] as? String) ?? "turn") }
        case "nav": setNavigating((body["on"] as? Bool) ?? false)
        case "log": NSLog("[TruckRoute web] %@", (body["text"] as? String) ?? "")
        default: break
        }
    }

    private func startGps() {
        wantsGps = true
        switch location.authorizationStatus {
        case .notDetermined: location.requestWhenInUseAuthorization()
        case .denied, .restricted: send("window.__nativeGpsError && window.__nativeGpsError(1)")
        default: location.startUpdatingLocation()
        }
    }

    private func setNavigating(_ on: Bool) {
        UIApplication.shared.isIdleTimerDisabled = on
        location.allowsBackgroundLocationUpdates = on
        location.showsBackgroundLocationIndicator = on
    }

    // MARK: Locatie
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            if wantsGps { manager.startUpdatingLocation() }
        case .denied, .restricted:
            send("window.__nativeGpsError && window.__nativeGpsError(1)")
        default: break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last, l.horizontalAccuracy >= 0 else { return }
        let heading = l.course >= 0 ? String(l.course) : "null"
        let speed = l.speed >= 0 ? String(l.speed) : "null"
        send("window.__nativePos && window.__nativePos({lon:\(l.coordinate.longitude),lat:\(l.coordinate.latitude),heading:\(heading),speed:\(speed),acc:\(l.horizontalAccuracy)})")
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func send(_ js: String) {
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: Spraak
    /// Wachtrij: een afslag ("turn") onderbreekt meldingen ("info"), maar nooit een andere afslag.
    private var queue: [String] = []
    private func say(_ text: String, prio: String) {
        if prio == "info" && queue.count >= 2 { return }
        if prio == "turn" && !queue.isEmpty && queue.allSatisfy({ $0 == "info" }) {
            queue.removeAll()
            speech.stopSpeaking(at: .immediate)
        }
        let u = AVSpeechUtterance(string: text)
        u.voice = AVSpeechSynthesisVoice(language: "nl-NL")
        try? AVAudioSession.sharedInstance().setActive(true)
        queue.append(prio)
        speech.speak(u) // AVSpeechSynthesizer zet zinnen zelf achter elkaar
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        if !queue.isEmpty { queue.removeFirst() }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        if !queue.isEmpty { queue.removeFirst() }
        if !synthesizer.isSpeaking {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}
