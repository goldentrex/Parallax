import Foundation
import AVFoundation

/// Fast, opt-in spoken camera cues backed by Gemini TTS (`/api/voice/cue`) with in-memory WAV cache
/// and instant on-device `AVSpeechSynthesizer` fallback for offline or unmapped AR cues.
@MainActor
final class VoiceCueManager: ObservableObject {
    @Published var isEnabled: Bool = false {
        didSet {
            if !isEnabled {
                stopSpeaking()
            } else {
                configureAudioSession()
            }
        }
    }

    private let synthesizer = AVSpeechSynthesizer()
    private let apiClient = ParallaxAPIClient(timeoutSeconds: 12)
    private var audioPlayer: AVAudioPlayer?
    private var wavCache: [String: Data] = [:]
    private var fetchTask: Task<Void, Never>?

    private var lastSpokenPhrase: String?
    private var lastSpokenCueId: String?
    private var lastServerBaseURL: String?
    private var lastSpokenTime: Date = .distantPast
    private let cooldownSeconds: TimeInterval = 2.4

    func speakIfNeeded(
        _ phrase: String,
        cueId: String? = nil,
        serverBaseURL: String? = nil,
        force: Bool = false
    ) {
        guard isEnabled, !phrase.isEmpty else { return }
        let now = Date()

        if !force {
            if phrase == lastSpokenPhrase && now.timeIntervalSince(lastSpokenTime) < 5.0 {
                return
            }
            if now.timeIntervalSince(lastSpokenTime) < cooldownSeconds {
                return
            }
        }

        stopSpeaking()
        lastSpokenPhrase = phrase
        lastSpokenCueId = cueId
        lastServerBaseURL = serverBaseURL
        lastSpokenTime = now

        playCue(phrase: phrase, cueId: cueId, serverBaseURL: serverBaseURL)
    }

    func replayLast() {
        guard let phrase = lastSpokenPhrase else { return }
        if !isEnabled {
            configureAudioSession()
        }
        stopSpeaking()
        playCue(phrase: phrase, cueId: lastSpokenCueId, serverBaseURL: lastServerBaseURL)
    }

    func stopSpeaking() {
        fetchTask?.cancel()
        fetchTask = nil
        if audioPlayer?.isPlaying == true {
            audioPlayer?.stop()
        }
        audioPlayer = nil
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    func resetCueHistory() {
        stopSpeaking()
        lastSpokenPhrase = nil
        lastSpokenCueId = nil
        lastSpokenTime = .distantPast
    }

    private func playCue(phrase: String, cueId: String?, serverBaseURL: String?) {
        if let cueId, let cachedWav = wavCache[cueId], playWav(cachedWav) {
            return
        }

        if let cueId, let baseURL = serverBaseURL, !baseURL.isEmpty {
            fetchTask = Task { [weak self] in
                guard let self else { return }
                do {
                    let wavData = try await self.apiClient.fetchVoiceCue(
                        baseURLString: baseURL,
                        cueId: cueId
                    )
                    guard !Task.isCancelled else { return }
                    self.wavCache[cueId] = wavData
                    if !self.playWav(wavData) {
                        self.speakLocally(phrase)
                    }
                } catch {
                    guard !Task.isCancelled else { return }
                    self.speakLocally(phrase)
                }
            }
            return
        }

        speakLocally(phrase)
    }

    @discardableResult
    private func playWav(_ data: Data) -> Bool {
        do {
            configureAudioSession()
            let player = try AVAudioPlayer(data: data)
            player.volume = 1.0
            player.prepareToPlay()
            audioPlayer = player
            return player.play()
        } catch {
            audioPlayer = nil
            return false
        }
    }

    private func speakLocally(_ phrase: String) {
        let utterance = AVSpeechUtterance(string: phrase)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
        utterance.rate = 0.52
        utterance.pitchMultiplier = 1.02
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
