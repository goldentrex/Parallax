import SwiftUI

@main
struct ParallaxApp: App {
    @StateObject private var viewModel = HandoffViewModel()

    var body: some Scene {
        WindowGroup {
            RootHandoffView(viewModel: viewModel)
                .preferredColorScheme(.dark)
                #if DEBUG
                .onAppear {
                    applyDebugLaunchArgumentsIfNeeded()
                }
                #endif
        }
    }

    #if DEBUG
    private func applyDebugLaunchArgumentsIfNeeded() {
        let args = ProcessInfo.processInfo.arguments
        guard let idx = args.firstIndex(of: "-uiTestStage"),
              args.indices.contains(idx + 1) else { return }
        let target = args[idx + 1]
        switch target {
        case "handoff":
            viewModel.lockReferenceFromLiveCamera()
        case "guidance":
            viewModel.lockReferenceFromLiveCamera()
            viewModel.beginLiveGuidance()
            Task { @MainActor in
                viewModel.arManager.livePoseDelta = ParallaxGeometry.ARPoseDelta(
                    rightMeters: 0.28,
                    upMeters: 0.04,
                    forwardMeters: 0.45,
                    totalDistanceMeters: 0.53,
                    yawErrorDegrees: 3.0,
                    pitchErrorDegrees: -1.0,
                    cue: GuidanceCue(
                        direction: .moveCloser,
                        headline: "Move 0.45 m closer",
                        detail: "Walk forward toward the subject",
                        spokenPhrase: "Take a step closer.",
                        isAligned: false,
                        source: .arkit
                    )
                )
            }
        case "guidanceAligned":
            viewModel.lockReferenceFromLiveCamera()
            viewModel.beginLiveGuidance()
            Task { @MainActor in
                viewModel.arManager.livePoseDelta = ParallaxGeometry.ARPoseDelta(
                    rightMeters: 0.01,
                    upMeters: 0.01,
                    forwardMeters: 0.02,
                    totalDistanceMeters: 0.02,
                    yawErrorDegrees: 0.5,
                    pitchErrorDegrees: 0.2,
                    cue: GuidanceCue(
                        direction: .holdThere,
                        headline: "Hold there — locked on!",
                        detail: "Exact viewpoint recovered. Tap shutter to take the photo.",
                        spokenPhrase: "Hold there",
                        isAligned: true,
                        source: .arkit
                    )
                )
            }
        case "result":
            viewModel.lockReferenceFromLiveCamera()
            viewModel.beginLiveGuidance()
            viewModel.captureTrialShot()
        default:
            break
        }
    }
    #endif
}
