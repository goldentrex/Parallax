import Foundation
import SwiftUI
import Combine
import UIKit
import Photos

@MainActor
final class HandoffViewModel: ObservableObject {
    // MARK: - Published State
    @Published var stage: HandoffStage = .lockReference
    @Published var reference: ReferenceCapture?
    @Published var trials: [TrialCapture] = []
    @Published var selectedTrialIndex: Int = 0

    // Viewfinder controls
    @Published var ghostOpacity: Double = 0.34
    @Published var showGrid: Bool = true
    @Published var isPeekingReference: Bool = false

    // Gemini analysis state
    @Published var isAnalyzingGemini: Bool = false
    @Published var latestGeminiResult: CompareSuccessResponse?
    @Published var latestGeometry: GeometryAnalysis?
    @Published var geminiError: String?

    // Calibration & Settings
    @Published var calibration = CalibrationConfig()
    @Published var guidanceLanguage: GuidanceLanguage {
        didSet {
            UserDefaults.standard.set(guidanceLanguage.rawValue, forKey: Self.guidanceLanguageKey)
            if guidanceLanguage != oldValue {
                arManager.guidanceLanguage = guidanceLanguage
                voiceManager.language = guidanceLanguage
                reapplyCalibration()
            }
        }
    }
    @Published var serverBaseURL: String {
        didSet {
            UserDefaults.standard.set(serverBaseURL, forKey: Self.serverURLKey)
            if serverBaseURL != oldValue {
                serverHealth = nil
                serverHealthError = nil
            }
        }
    }
    @Published var serverHealth: HealthResponse?
    @Published var serverHealthError: String?
    @Published var isCheckingHealth: Bool = false

    // UI sheets & toasts
    @Published var showSettingsSheet: Bool = false
    @Published var showWhyThisCueSheet: Bool = false
    @Published var toastMessage: String?

    // Services
    let arManager = ARGuidanceManager()
    var voiceManager = VoiceCueManager()
    private let apiClient = ParallaxAPIClient()

    private var geminiTask: Task<Void, Never>?
    private var healthTask: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()
    private var wasAligned: Bool = false
    private var consecutiveAlignedFrames: Int = 0
    private let requiredAlignedFrames: Int = 3

    private static let serverURLKey = "parallax.serverBaseURL"
    private static let guidanceLanguageKey = "parallax.guidanceLanguage"
    static let defaultServerURL = "https://parallax-zwagwbd2oa-as.a.run.app"

    init() {
        let savedLangRaw = UserDefaults.standard.string(forKey: Self.guidanceLanguageKey) ?? ""
        let initialLanguage = GuidanceLanguage(rawValue: savedLangRaw) ?? .americanEnglish
        self.guidanceLanguage = initialLanguage
        self.arManager.guidanceLanguage = initialLanguage
        self.voiceManager.language = initialLanguage

        let saved = UserDefaults.standard.string(forKey: Self.serverURLKey)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if saved.isEmpty || saved.contains("localhost") || saved.contains("127.0.0.1") {
            self.serverBaseURL = Self.defaultServerURL
            UserDefaults.standard.set(Self.defaultServerURL, forKey: Self.serverURLKey)
        } else {
            self.serverBaseURL = saved
        }

        // Forward ARManager & VoiceManager changes so views stay reactive
        arManager.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)

        voiceManager.objectWillChange
            .sink { [weak self] _ in self?.objectWillChange.send() }
            .store(in: &cancellables)

        // Observe AR pose delta for haptics + optional voice cues
        arManager.$livePoseDelta
            .sink { [weak self] delta in
                guard let self, self.stage == .liveGuidance else { return }
                guard let delta else {
                    self.wasAligned = false
                    self.consecutiveAlignedFrames = 0
                    return
                }
                if delta.cue.isAligned {
                    self.consecutiveAlignedFrames += 1
                } else {
                    self.consecutiveAlignedFrames = 0
                    self.wasAligned = false
                }
                let stableAligned = self.consecutiveAlignedFrames >= self.requiredAlignedFrames
                if stableAligned && !self.wasAligned {
                    let gen = UINotificationFeedbackGenerator()
                    gen.notificationOccurred(.success)
                    self.wasAligned = true
                }
                // Speak AR cues via Gemini TTS when mapped, with instant on-device fallback.
                // Require consecutive aligned frames before speaking "Hold there" to avoid transient relocalization false positives.
                if self.voiceManager.isEnabled && (!delta.cue.isAligned || stableAligned) {
                    self.voiceManager.speakIfNeeded(
                        delta.cue.spokenPhrase,
                        cueId: delta.cue.direction.serverCueId,
                        serverBaseURL: self.serverBaseURL,
                        isAligned: delta.cue.isAligned
                    )
                }
            }
            .store(in: &cancellables)
    }

    // MARK: - Computed Helpers

    var currentTrial: TrialCapture? {
        guard trials.indices.contains(selectedTrialIndex) else { return trials.last }
        return trials[selectedTrialIndex]
    }

    /// Active guidance cue shown on the live viewfinder: prefers latest Gemini/Calibrated cue if fresh, or live ARKit cue.
    var activeGuidanceCue: GuidanceCue? {
        if let arCue = arManager.livePoseDelta?.cue {
            return arCue
        }
        return latestGeometry?.cue
    }

    // MARK: - Lifecycle

    func onAppear() {
        arManager.startSessionIfPermitted()
    }

    func onDisappear() {
        voiceManager.stopSpeaking()
        arManager.pauseSession()
    }

    // MARK: - Flow Actions

    func lockReferenceFromLiveCamera() {
        guard let capture = arManager.captureCurrentFrame() else {
            showToast("Camera warming up — try again in a moment.")
            return
        }

        let impact = UIImpactFeedbackGenerator(style: .medium)
        impact.impactOccurred()

        let ref = ReferenceCapture(
            image: capture.image,
            capturedAt: Date(),
            arPortraitViewMatrix: capture.portraitViewMatrix,
            arWorldPosition: capture.worldPosition,
            fromLiveCamera: true
        )
        setLockedReference(ref)
    }

    func lockReferenceFromLibrary(_ image: UIImage) {
        let impact = UIImpactFeedbackGenerator(style: .medium)
        impact.impactOccurred()

        let ref = ReferenceCapture(
            image: image,
            capturedAt: Date(),
            arPortraitViewMatrix: nil,
            arWorldPosition: nil,
            fromLiveCamera: false
        )
        setLockedReference(ref)
    }

    private func setLockedReference(_ ref: ReferenceCapture) {
        cancelGeminiTask()
        voiceManager.resetCueHistory()
        reference = ref
        trials = []
        selectedTrialIndex = 0
        latestGeminiResult = nil
        latestGeometry = nil
        geminiError = nil
        wasAligned = false
        consecutiveAlignedFrames = 0

        arManager.setReferencePose(
            worldPosition: ref.arWorldPosition,
            portraitViewMatrix: ref.arPortraitViewMatrix
        )
        withAnimation(.spring(response: 0.36, dampingFraction: 0.86)) {
            stage = .handOffPhone
        }
    }

    func beginLiveGuidance() {
        let impact = UIImpactFeedbackGenerator(style: .light)
        impact.impactOccurred()
        withAnimation(.spring(response: 0.34, dampingFraction: 0.86)) {
            stage = .liveGuidance
        }
    }

    func captureTrialShot() {
        guard let capture = arManager.captureCurrentFrame() else {
            showToast("Could not capture frame.")
            return
        }

        let impact = UIImpactFeedbackGenerator(style: .heavy)
        impact.impactOccurred()
        voiceManager.stopSpeaking()

        let shotNumber = trials.count + 1
        let trial = TrialCapture(
            image: capture.image,
            capturedAt: Date(),
            label: shotNumber == 1 ? "Shot 1" : "Retake \(shotNumber - 1)",
            arDisplacementMeters: arManager.livePoseDelta?.totalDistanceMeters,
            geminiResult: latestGeminiResult,
            geometryAnalysis: latestGeometry
        )

        trials.append(trial)
        selectedTrialIndex = trials.count - 1

        withAnimation(.spring(response: 0.34, dampingFraction: 0.86)) {
            stage = .resultReview
        }
    }

    func importTrialPhotoFromLibrary(_ image: UIImage) {
        let impact = UIImpactFeedbackGenerator(style: .medium)
        impact.impactOccurred()
        voiceManager.stopSpeaking()

        let shotNumber = trials.count + 1
        let trial = TrialCapture(
            image: image,
            capturedAt: Date(),
            label: shotNumber == 1 ? "Imported 1" : "Imported \(shotNumber)",
            arDisplacementMeters: nil,
            geminiResult: nil,
            geometryAnalysis: nil
        )
        trials.append(trial)
        selectedTrialIndex = trials.count - 1

        withAnimation(.spring(response: 0.34, dampingFraction: 0.86)) {
            stage = .resultReview
        }

        // Automatically run Gemini anchor check on imported trial photo!
        runGeminiCompare(trialImage: image, attachToTrialID: trial.id)
    }

    func checkFramingWithGeminiFromLiveCamera() {
        guard let capture = arManager.captureCurrentFrame() else {
            showToast("Camera not ready yet.")
            return
        }
        let impact = UIImpactFeedbackGenerator(style: .light)
        impact.impactOccurred()
        runGeminiCompare(trialImage: capture.image, attachToTrialID: nil)
    }

    func runGeminiOnCurrentTrial() {
        guard let trial = currentTrial else { return }
        runGeminiCompare(trialImage: trial.image, attachToTrialID: trial.id)
    }

    func retakeKeepingReference() {
        cancelGeminiTask()
        voiceManager.stopSpeaking()
        geminiError = nil
        withAnimation(.spring(response: 0.32, dampingFraction: 0.88)) {
            stage = .liveGuidance
        }
    }

    func resetAll() {
        cancelGeminiTask()
        voiceManager.resetCueHistory()
        reference = nil
        trials = []
        selectedTrialIndex = 0
        latestGeminiResult = nil
        latestGeometry = nil
        geminiError = nil
        wasAligned = false
        consecutiveAlignedFrames = 0
        arManager.setReferencePose(worldPosition: nil, portraitViewMatrix: nil)
        withAnimation(.spring(response: 0.32, dampingFraction: 0.88)) {
            stage = .lockReference
        }
    }

    func reapplyCalibration() {
        if let res = latestGeminiResult, res.matched,
           let near = res.nearLandmark, let far = res.farLandmark {
            latestGeometry = ParallaxGeometry.analyze(
                near: near,
                far: far,
                calibration: calibration,
                language: guidanceLanguage
            )
        }
        for i in trials.indices {
            if let res = trials[i].geminiResult, res.matched,
               let near = res.nearLandmark, let far = res.farLandmark {
                trials[i].geometryAnalysis = ParallaxGeometry.analyze(
                    near: near,
                    far: far,
                    calibration: calibration,
                    language: guidanceLanguage
                )
            }
        }
    }

    // MARK: - Gemini Network Call

    private func runGeminiCompare(trialImage: UIImage, attachToTrialID: UUID?) {
        guard let refImage = reference?.image else { return }

        cancelGeminiTask()
        isAnalyzingGemini = true
        geminiError = nil

        let url = serverBaseURL
        let currentCal = calibration
        let currentLang = guidanceLanguage

        geminiTask = Task { [weak self] in
            guard let self else { return }
            do {
                let response = try await apiClient.comparePhotos(
                    baseURLString: url,
                    reference: refImage,
                    trial: trialImage
                )
                guard !Task.isCancelled else { return }

                self.latestGeminiResult = response
                var computedGeometry: GeometryAnalysis? = nil

                if response.matched,
                   let near = response.nearLandmark,
                   let far = response.farLandmark {
                    computedGeometry = ParallaxGeometry.analyze(
                        near: near,
                        far: far,
                        calibration: currentCal,
                        language: currentLang
                    )
                }

                self.latestGeometry = computedGeometry
                self.isAnalyzingGemini = false

                if let targetID = attachToTrialID,
                   let idx = self.trials.firstIndex(where: { $0.id == targetID }) {
                    self.trials[idx].geminiResult = response
                    self.trials[idx].geometryAnalysis = computedGeometry
                }

                if let cue = computedGeometry?.cue {
                    let gen = UINotificationFeedbackGenerator()
                    gen.notificationOccurred(cue.isAligned ? .success : .warning)
                    if self.voiceManager.isEnabled {
                        self.voiceManager.speakIfNeeded(
                            cue.spokenPhrase,
                            cueId: cue.direction.serverCueId,
                            serverBaseURL: self.serverBaseURL,
                            isAligned: cue.isAligned,
                            force: true
                        )
                    }
                } else if !response.matched {
                    self.geminiError = response.explanation
                }
            } catch let apiErr as ParallaxAPIError {
                guard !Task.isCancelled else { return }
                if case .cancelled = apiErr { return }
                self.isAnalyzingGemini = false
                self.geminiError = apiErr.localizedDescription
            } catch {
                guard !Task.isCancelled else { return }
                self.isAnalyzingGemini = false
                self.geminiError = error.localizedDescription
            }
        }
    }

    func cancelGeminiTask() {
        geminiTask?.cancel()
        geminiTask = nil
        isAnalyzingGemini = false
    }

    // MARK: - Server Health & Save Photo

    func pingServerHealth() {
        healthTask?.cancel()
        isCheckingHealth = true
        serverHealthError = nil
        let url = serverBaseURL
        healthTask = Task { [weak self] in
            guard let self else { return }
            do {
                let health = try await apiClient.checkHealth(baseURLString: url)
                guard !Task.isCancelled else { return }
                self.serverHealth = health
                self.isCheckingHealth = false
            } catch let apiErr as ParallaxAPIError {
                guard !Task.isCancelled else { return }
                if case .cancelled = apiErr { return }
                self.serverHealth = nil
                self.serverHealthError = apiErr.localizedDescription
                self.isCheckingHealth = false
            } catch {
                guard !Task.isCancelled else { return }
                self.serverHealth = nil
                self.serverHealthError = error.localizedDescription
                self.isCheckingHealth = false
            }
        }
    }

    func saveCurrentTrialToPhotos() {
        guard let image = currentTrial?.image else { return }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { [weak self] status in
            Task { @MainActor in
                guard let self else { return }
                switch status {
                case .authorized, .limited:
                    UIImageWriteToSavedPhotosAlbum(image, nil, nil, nil)
                    let gen = UINotificationFeedbackGenerator()
                    gen.notificationOccurred(.success)
                    self.showToast("Saved photo to Photos Library")
                default:
                    self.showToast("Enable Photo Library access in iOS Settings to save.")
                }
            }
        }
    }

    func showToast(_ message: String) {
        withAnimation(.easeOut(duration: 0.2)) {
            toastMessage = message
        }
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_600_000_000)
            guard let self, self.toastMessage == message else { return }
            withAnimation(.easeIn(duration: 0.25)) {
                self.toastMessage = nil
            }
        }
    }
}
