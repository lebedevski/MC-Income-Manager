import UIKit
import Capacitor

class DingBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DingNativePlugin())
    }
}
