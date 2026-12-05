import Foundation
import UIKit
import simd

// MARK: - API DTOs (matching src/shared/types.ts)

struct NormalizedBox: Codable, Equatable, Sendable {
    let ymin: Double
    let xmin: Double
    let ymax: Double
    let xmax: Double

    var width: Double { max(0, xmax - xmin) }
    var height: Double { max(0, ymax - ymin) }
    var centerX: Double { (xmin + xmax) * 0.5 }
    var centerY: Double { (ymin + ymax) * 0.5 }
    var diagonal: Double { hypot(width, height) }
}

struct LandmarkCorrespondence: Codable, Equatable, Sendable {
    let label: String
    let referenceBox: NormalizedBox
    let trialBox: NormalizedBox
}

struct ImageDimensions: Codable, Equatable, Sendable {
    let width: Int
    let height: Int
}

struct CompareSuccessResponse: Codable, Equatable, Sendable {
    let ok: Bool
    let matched: Bool
    let explanation: String
    let model: String
    let backend: String
    let referenceImage: ImageDimensions
    let trialImage: ImageDimensions
    let nearLandmark: LandmarkCorrespondence?
    let farLandmark: LandmarkCorrespondence?
    let validationNotes: [String]?
}

struct ApiErrorResponse: Codable, Equatable, Sendable {
    let ok: Bool
    let code: String
    let message: String
    let retryable: Bool
}

struct HealthResponse: Codable, Equatable, Sendable {
    let ok: Bool
    let service: String?
    let milestone: String?
    let backend: String?
    let visionModel: String?
    let ttsModel: String?
}

// MARK: - Guidance Language

enum GuidanceLanguage: String, CaseIterable, Identifiable, Codable, Sendable {
    case americanEnglish = "en-US"
    case chinese = "zh-CN"
    case french = "fr-FR"
    case singlish = "en-SG"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .americanEnglish: return "English (US)"
        case .chinese: return "中文"
        case .french: return "Français"
        case .singlish: return "Singlish"
        }
    }

    var shortLabel: String {
        switch self {
        case .americanEnglish: return "US"
        case .chinese: return "中文"
        case .french: return "FR"
        case .singlish: return "SG"
        }
    }

    /// BCP-47 tag used by on-device AVSpeechSynthesizer fallback.
    var avSpeechLanguageCode: String {
        rawValue
    }
}

// MARK: - App State Models

enum HandoffStage: Equatable {
    case lockReference
    case handOffPhone
    case liveGuidance
    case resultReview
}

enum GuidanceDirection: String, Equatable, Sendable {
    case holdThere
    case moveCloser
    case stepBack
    case stepLeft
    case stepRight
    case raiseCamera
    case lowerCamera
    case zoomOut
    case zoomIn
    case panLeft
    case panRight
    case tiltUp
    case tiltDown
    case rollLeft
    case rollRight
    case unclear

    /// Maps to the approved server-side `/api/voice/cue` allowlist (Gemini 3.8 TTS).
    var serverCueId: String? {
        switch self {
        case .holdThere: return "HOLD_CLOSE"
        case .moveCloser: return "MOVE_CLOSER"
        case .stepBack: return "MOVE_BACK"
        case .zoomOut: return "ZOOM_OUT"
        case .zoomIn: return "ZOOM_IN"
        case .panLeft: return "REFRAME_LEFT"
        case .panRight: return "REFRAME_RIGHT"
        case .tiltUp: return "REFRAME_UP"
        case .tiltDown: return "REFRAME_DOWN"
        case .unclear: return "UNCLEAR_MISSING_ANCHOR"
        case .stepLeft, .stepRight, .raiseCamera, .lowerCamera, .rollLeft, .rollRight:
            return nil
        }
    }
}

struct GuidanceCue: Equatable, Sendable {
    let direction: GuidanceDirection
    let headline: String
    let detail: String
    let spokenPhrase: String
    let isAligned: Bool
    let source: CueSource

    enum CueSource: String, Equatable, Sendable {
        case arkit = "ARKit Live"
        case gemini = "Gemini Anchors"
        case calibrated = "Calibrated Pinhole"
    }
}

struct ReferenceCapture: Identifiable {
    let id = UUID()
    let image: UIImage
    let capturedAt: Date
    let arPortraitViewMatrix: simd_float4x4?
    let arWorldPosition: SIMD3<Float>?
    let fromLiveCamera: Bool
}

struct TrialCapture: Identifiable {
    let id = UUID()
    let image: UIImage
    let capturedAt: Date
    let label: String
    let arDisplacementMeters: Float?
    var geminiResult: CompareSuccessResponse?
    var geometryAnalysis: GeometryAnalysis?
}

struct CalibrationConfig: Equatable, Sendable {
    var enabled: Bool = false
    var nearDepthMeters: Double = 0.60
    var farDepthMeters: Double = 1.20
}
