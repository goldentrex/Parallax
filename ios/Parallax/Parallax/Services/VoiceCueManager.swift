import Foundation
import AVFoundation

/// Natural, human-paced spoken camera cues backed by Gemini TTS (`/api/voice/cue`)
/// with in-memory WAV caching and on-device `AVSpeechSynthesizer` fallback.
///
/// Flow guarantees:
/// 1. Never cuts off a sentence mid-speech when the photographer moves.
/// 2. Requires live movement cues to stay stable briefly before speaking so transient
///    jitter doesn't trigger rapid-fire instructions.
/// 3. Tracks the latest stable cue while speaking ("latest-wins") and seamlessly flows
///    into it after a short natural breathing pause once the current sentence finishes.
@MainActor
final class VoiceCueManager: NSObject, ObservableObject {
    @Published var isEnabled: Bool = false {
        didSet {
            if !isEnabled {
                stopSpeaking()
            } else {
                configureAudioSession()
            }
        }
    }

    @Published var language: GuidanceLanguage = .americanEnglish {
        didSet {
            if language != oldValue {
                stopSpeaking()
                lastSpokenCueKey = nil
                lastSpokenFinishedAt = .distantPast
                pendingCue = nil
                candidateCueKey = nil
            }
        }
    }

    private struct QueuedCue: Equatable {
        let key: String
        let phrase: String
        let cueId: String?
        let serverBaseURL: String?
        let isAligned: Bool
    }

    private let synthesizer = AVSpeechSynthesizer()
    private let apiClient = ParallaxAPIClient(timeoutSeconds: 12)
    private var audioPlayer: AVAudioPlayer?
    private var wavCache: [String: Data] = [:]
    private var fetchTask: Task<Void, Never>?
    private var postSpeechTask: Task<Void, Never>?

    private var isSpeakingOrFetching: Bool = false
    private var pendingCue: QueuedCue?

    // Stability / debounce tracking for live 20Hz ARKit updates
    private var candidateCueKey: String?
    private var candidateSince: Date = .distantPast

    private var lastSpokenCue: QueuedCue?
    private var lastSpokenCueKey: String?
    private var lastSpokenFinishedAt: Date = .distantPast

    /// Natural breathing pause after one sentence finishes before starting the next.
    private let interUtterancePauseSeconds: TimeInterval = 0.45
    /// Minimum time a new live movement cue must stay consistent before being spoken.
    private let movementStabilitySeconds: TimeInterval = 0.38
    /// Faster confirmation when the photographer hits the aligned "Hold there" spot.
    private let alignedStabilitySeconds: TimeInterval = 0.20
    /// Minimum pause before repeating the exact same instruction if the user hasn't finished moving.
    private let sameCueRepeatSeconds: TimeInterval = 4.8

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    func speakIfNeeded(
        _ phrase: String,
        cueId: String? = nil,
        serverBaseURL: String? = nil,
        isAligned: Bool = false,
        force: Bool = false
    ) {
        guard isEnabled, !phrase.isEmpty else { return }
        let now = Date()
        let key = "\(language.rawValue):\(cueId ?? phrase)"
        let incoming = QueuedCue(
            key: key,
            phrase: phrase,
            cueId: cueId,
            serverBaseURL: serverBaseURL,
            isAligned: isAligned
        )

        if !force {
            // Require live movement cues to stay steady briefly so mid-step jitter doesn't chatter.
            if candidateCueKey != key {
                candidateCueKey = key
                candidateSince = now
                return
            }
            let requiredStability = isAligned ? alignedStabilitySeconds : movementStabilitySeconds
            if now.timeIntervalSince(candidateSince) < requiredStability {
                return
            }
        } else {
            candidateCueKey = key
            candidateSince = now
        }

        // If Gemini is currently fetching or speaking a sentence, NEVER cut it off.
        // Instead, remember the latest stable cue so we flow straight into it once finished.
        if isSpeakingOrFetching {
            if incoming.key != lastSpokenCueKey {
                pendingCue = incoming
            } else {
                // Photographer is still on the same instruction we are already speaking; no need to queue a duplicate.
                pendingCue = nil
            }
            return
        }

        // Avoid nagging with the exact same cue too quickly (and don't repeat "Hold there" while already aligned).
        if !force && incoming.key == lastSpokenCueKey {
            if isAligned {
                return
            }
            if now.timeIntervalSince(lastSpokenFinishedAt) < sameCueRepeatSeconds {
                return
            }
        }

        // Respect a short human breathing pause between consecutive sentences.
        let sinceLastFinished = now.timeIntervalSince(lastSpokenFinishedAt)
        if !force && sinceLastFinished < interUtterancePauseSeconds {
            pendingCue = incoming
            schedulePendingFlush(delay: interUtterancePauseSeconds - sinceLastFinished)
            return
        }

        startSpeaking(incoming)
    }

    func replayLast() {
        guard let last = lastSpokenCue else { return }
        if !isEnabled {
            configureAudioSession()
        }
        stopSpeaking()
        startSpeaking(last)
    }

    func stopSpeaking() {
        fetchTask?.cancel()
        fetchTask = nil
        postSpeechTask?.cancel()
        postSpeechTask = nil
        pendingCue = nil
        isSpeakingOrFetching = false
        if audioPlayer?.isPlaying == true {
            audioPlayer?.stop()
        }
        audioPlayer?.delegate = nil
        audioPlayer = nil
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    func resetCueHistory() {
        stopSpeaking()
        lastSpokenCue = nil
        lastSpokenCueKey = nil
        lastSpokenFinishedAt = .distantPast
        candidateCueKey = nil
        candidateSince = .distantPast
    }

    private func startSpeaking(_ cue: QueuedCue) {
        postSpeechTask?.cancel()
        postSpeechTask = nil
        pendingCue = nil
        isSpeakingOrFetching = true
        lastSpokenCue = cue
        lastSpokenCueKey = cue.key

        let lang = language
        if let cueId = cue.cueId {
            let cacheKey = "\(lang.rawValue):\(cueId)"
            if let cachedWav = wavCache[cacheKey], playWav(cachedWav) {
                return
            }

            if let baseURL = cue.serverBaseURL, !baseURL.isEmpty {
                fetchTask = Task { [weak self] in
                    guard let self else { return }
                    do {
                        let wavData = try await self.apiClient.fetchVoiceCue(
                            baseURLString: baseURL,
                            cueId: cueId,
                            language: lang
                        )
                        guard !Task.isCancelled else { return }
                        self.wavCache[cacheKey] = wavData
                        if !self.playWav(wavData) {
                            self.speakLocally(cue.phrase, language: lang)
                        }
                    } catch {
                        guard !Task.isCancelled else { return }
                        self.speakLocally(cue.phrase, language: lang)
                    }
                }
                return
            }
        }

        speakLocally(cue.phrase, language: lang)
    }

    private func handleUtteranceFinished() {
        isSpeakingOrFetching = false
        lastSpokenFinishedAt = Date()
        audioPlayer?.delegate = nil
        audioPlayer = nil

        guard isEnabled, pendingCue != nil else { return }
        schedulePendingFlush(delay: interUtterancePauseSeconds)
    }

    private func schedulePendingFlush(delay: TimeInterval) {
        postSpeechTask?.cancel()
        let clampedDelay = max(0.05, delay)
        postSpeechTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(clampedDelay * 1_000_000_000))
            guard !Task.isCancelled, let self else { return }
            guard self.isEnabled, !self.isSpeakingOrFetching else { return }
            guard let next = self.pendingCue else { return }
            self.pendingCue = nil

            // Skip if the latest queued cue ended up identical to what we just finished saying.
            if next.key == self.lastSpokenCueKey {
                return
            }
            self.startSpeaking(next)
        }
    }

    @discardableResult
    private func playWav(_ data: Data) -> Bool {
        do {
            configureAudioSession()
            let player = try AVAudioPlayer(data: data)
            player.delegate = self
            player.volume = 1.0
            player.prepareToPlay()
            audioPlayer = player
            if player.play() {
                return true
            }
            audioPlayer?.delegate = nil
            audioPlayer = nil
            return false
        } catch {
            audioPlayer?.delegate = nil
            audioPlayer = nil
            return false
        }
    }

    private func speakLocally(_ phrase: String, language: GuidanceLanguage) {
        configureAudioSession()
        let utterance = AVSpeechUtterance(string: phrase)
        utterance.voice =
            AVSpeechSynthesisVoice(language: language.avSpeechLanguageCode)
            ?? AVSpeechSynthesisVoice(language: "en-US")
        utterance.rate = 0.50
        utterance.pitchMultiplier = 1.0
        utterance.volume = 1.0
        synthesizer.speak(utterance)
    }

    private func configureAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try session.setActive(true)
        } catch {
            // Non-fatal: speech still degrades gracefully
        }
    }
}

extension VoiceCueManager: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            self?.handleUtteranceFinished()
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in
            self?.handleUtteranceFinished()
        }
    }
}

extension VoiceCueManager: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            self?.handleUtteranceFinished()
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor [weak self] in
            // Only clear speaking state if we didn't already transition to a new utterance
            if self?.audioPlayer?.isPlaying != true {
                self?.isSpeakingOrFetching = false
            }
        }
    }
}
