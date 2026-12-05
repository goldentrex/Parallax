import Foundation
import ARKit
import SceneKit
import CoreImage
import UIKit
import AVFoundation

enum TrackingHealth: Equatable {
    case normal
    case limited(String)
    case unavailable(String)
    case simulated

    var isUsable: Bool {
        switch self {
        case .normal, .simulated: return true
        case .limited, .unavailable: return false
        }
    }

    var badgeText: String {
        switch self {
        case .normal: return "ARKit Locked"
        case .limited(let msg): return msg
        case .unavailable(let msg): return msg
        case .simulated: return "Simulator Mode"
        }
    }
}

@MainActor
final class ARGuidanceManager: NSObject, ObservableObject {
    @Published var trackingHealth: TrackingHealth = .unavailable("Starting camera…")
    @Published var cameraPermissionDenied: Bool = false
    @Published var livePoseDelta: ParallaxGeometry.ARPoseDelta?
    @Published var sessionRunning: Bool = false
    var guidanceLanguage: GuidanceLanguage = .americanEnglish

    let sceneView: ARSCNView = {
        let view = ARSCNView(frame: .zero)
        view.automaticallyUpdatesLighting = false
        view.antialiasingMode = .none
        view.preferredFramesPerSecond = 60
        view.contentMode = .scaleAspectFill
        return view
    }()

    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private var referenceWorldPos: SIMD3<Float>?
    private var referencePortraitViewMatrix: simd_float4x4?
    private var lastUIUpdateTime: CFTimeInterval = 0
    private let uiUpdateInterval: CFTimeInterval = 1.0 / 20.0 // 20Hz HUD updates, 60fps camera feed

    override init() {
        super.init()
        sceneView.session.delegate = self
    }

    func startSessionIfPermitted() {
        #if targetEnvironment(simulator)
        trackingHealth = .simulated
        sessionRunning = true
        return
        #else
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            cameraPermissionDenied = false
            runARSession(resetTracking: false)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                Task { @MainActor in
                    guard let self else { return }
                    self.cameraPermissionDenied = !granted
                    if granted {
                        self.runARSession(resetTracking: true)
                    } else {
                        self.trackingHealth = .unavailable("Camera permission denied")
                    }
                }
            }
        case .denied, .restricted:
            cameraPermissionDenied = true
            trackingHealth = .unavailable("Camera permission denied")
        @unknown default:
            cameraPermissionDenied = true
        }
        #endif
    }

    func runARSession(resetTracking: Bool) {
        #if targetEnvironment(simulator)
        trackingHealth = .simulated
        sessionRunning = true
        return
        #else
        guard ARWorldTrackingConfiguration.isSupported else {
            trackingHealth = .unavailable("ARKit not supported on this device")
            return
        }
        let config = ARWorldTrackingConfiguration()
        config.worldAlignment = .gravity
        config.isAutoFocusEnabled = true
        config.videoFormat = Self.preferredVideoFormat()

        let options: ARSession.RunOptions = resetTracking ? [.resetTracking, .removeExistingAnchors] : []
        sceneView.session.run(config, options: options)
        sessionRunning = true
        #endif
    }

    func pauseSession() {
        #if !targetEnvironment(simulator)
        sceneView.session.pause()
        #endif
        sessionRunning = false
    }

    func setReferencePose(worldPosition: SIMD3<Float>?, portraitViewMatrix: simd_float4x4?) {
        self.referenceWorldPos = worldPosition
        self.referencePortraitViewMatrix = portraitViewMatrix
        if worldPosition == nil {
            self.livePoseDelta = nil
        }
    }

    /// Captures an instant, upright portrait UIImage and current AR pose from the live ARFrame.
    func captureCurrentFrame() -> (image: UIImage, worldPosition: SIMD3<Float>?, portraitViewMatrix: simd_float4x4?)? {
        #if targetEnvironment(simulator)
        let img = Self.makeSimulatorDemoFrame(variant: referenceWorldPos == nil ? 0 : 1)
        let identity = matrix_identity_float4x4
        return (img, SIMD3<Float>(0, 0, 0), identity)
        #else
        guard let frame = sceneView.session.currentFrame else { return nil }
        guard let image = renderPortraitImage(from: frame.capturedImage) else { return nil }
        let camTransform = frame.camera.transform
        let worldPos = SIMD3<Float>(camTransform.columns.3.x, camTransform.columns.3.y, camTransform.columns.3.z)
        let viewMatrix = frame.camera.viewMatrix(for: .portrait)
        return (image, worldPos, viewMatrix)
        #endif
    }

    private func renderPortraitImage(from pixelBuffer: CVPixelBuffer) -> UIImage? {
        // ARKit back camera sensor is landscape-right; rotating .right yields upright portrait
        let ciImage = CIImage(cvPixelBuffer: pixelBuffer).oriented(.right)
        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent) else {
            return nil
        }
        return UIImage(cgImage: cgImage, scale: 1.0, orientation: .up)
    }

    private static func preferredVideoFormat() -> ARConfiguration.VideoFormat {
        // Prefer 1080p 60fps rear camera format for crisp stills + butter-smooth viewfinder
        let formats = ARWorldTrackingConfiguration.supportedVideoFormats
        if let f1080_60 = formats.first(where: {
            $0.captureDevicePosition == .back &&
            Int($0.imageResolution.width) == 1920 &&
            $0.framesPerSecond == 60
        }) {
            return f1080_60
        }
        if let f60 = formats.first(where: { $0.captureDevicePosition == .back && $0.framesPerSecond == 60 }) {
            return f60
        }
        return formats.first ?? ARWorldTrackingConfiguration().videoFormat
    }

    #if targetEnvironment(simulator)
    /// Generates a clean synthetic test photo with near & far geometric props for Simulator previews.
    static func makeSimulatorDemoFrame(variant: Int) -> UIImage {
        let size = CGSize(width: 900, height: 1200)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { ctx in
            let cg = ctx.cgContext
            let bgColors = [UIColor(red: 0.06, green: 0.08, blue: 0.12, alpha: 1).cgColor,
                            UIColor(red: 0.11, green: 0.15, blue: 0.22, alpha: 1).cgColor]
            if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: bgColors as CFArray, locations: [0, 1]) {
                cg.drawLinearGradient(grad, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            }

            // Far landmark (amber frame) — scales up by 1.20x in variant 1
            let farScale: CGFloat = variant == 0 ? 1.0 : 1.20
            let farW: CGFloat = 240 * farScale
            let farH: CGFloat = 150 * farScale
            let farRect = CGRect(x: size.width * 0.52 - farW * 0.5, y: 260 - farH * 0.5, width: farW, height: farH)
            UIColor(red: 0.98, green: 0.75, blue: 0.15, alpha: 0.25).setFill()
            UIColor(red: 0.98, green: 0.75, blue: 0.15, alpha: 0.9).setStroke()
            let farPath = UIBezierPath(roundedRect: farRect, cornerRadius: 12)
            farPath.lineWidth = 4
            farPath.fill()
            farPath.stroke()

            // Near landmark (cyan pillar) — stays ~1.0x in variant 1
            let nearRect = CGRect(x: 130, y: 660, width: 170, height: 260)
            UIColor(red: 0.13, green: 0.83, blue: 0.93, alpha: 0.25).setFill()
            UIColor(red: 0.13, green: 0.83, blue: 0.93, alpha: 0.95).setStroke()
            let nearPath = UIBezierPath(roundedRect: nearRect, cornerRadius: 14)
            nearPath.lineWidth = 4
            nearPath.fill()
            nearPath.stroke()
        }
    }
    #endif
}

extension ARGuidanceManager: ARSessionDelegate {
    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = CACurrentMediaTime()
        let trackingState = frame.camera.trackingState
        let currentViewMatrix = frame.camera.viewMatrix(for: .portrait)

        Task { @MainActor [weak self] in
            guard let self else { return }
            guard now - self.lastUIUpdateTime >= self.uiUpdateInterval else { return }
            self.lastUIUpdateTime = now

            switch trackingState {
            case .normal:
                if self.trackingHealth != .normal {
                    self.trackingHealth = .normal
                }
                if let refPos = self.referenceWorldPos,
                   let refView = self.referencePortraitViewMatrix {
                    self.livePoseDelta = ParallaxGeometry.arPoseDelta(
                        referenceWorldPosition: refPos,
                        referencePortraitViewMatrix: refView,
                        currentPortraitViewMatrix: currentViewMatrix,
                        language: self.guidanceLanguage
                    )
                }
            case .limited(let reason):
                let msg: String
                switch reason {
                case .initializing: msg = "Initializing AR…"
                case .excessiveMotion: msg = "Move slower"
                case .insufficientFeatures: msg = "Point at textured scene"
                case .relocalizing: msg = "Reacquiring space…"
                @unknown default: msg = "Tracking limited"
                }
                self.trackingHealth = .limited(msg)
                self.livePoseDelta = nil
            case .notAvailable:
                self.trackingHealth = .unavailable("Tracking unavailable")
                self.livePoseDelta = nil
            }
        }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor [weak self] in
            self?.trackingHealth = .unavailable("Session interrupted")
            self?.livePoseDelta = nil
        }
    }

    nonisolated func sessionInterruptionEnded(_ session: ARSession) {
        Task { @MainActor [weak self] in
            self?.trackingHealth = .limited("Reacquiring space…")
        }
    }
}
