import SwiftUI

/// Streamlined Apple Photos-inspired interactive Before/After wipe screen with
/// 1:1 finger tracking, glass divider handle, spring shot switcher, and tactile actions.
struct ResultWipeView: View {
    @ObservedObject var viewModel: HandoffViewModel
    @State private var wipeFraction: CGFloat = 0.5
    @State private var isDraggingWipe: Bool = false
    @State private var showAnchorBoxes: Bool = true
    @State private var lastHapticBucket: Int = 1 // 0 = left, 1 = mid, 2 = right
    @Namespace private var shotSwitcherNS

    var body: some View {
        ZStack {
            AppTheme.background.ignoresSafeArea()

            VStack(spacing: 0) {
                topBar
                wipeStage
                bottomBar
            }
        }
    }

    // MARK: - Top Bar

    private var topBar: some View {
        HStack(spacing: 10) {
            Button {
                viewModel.retakeKeepingReference()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 13, weight: .semibold))
                    Text("Retake")
                        .font(.subheadline.weight(.medium))
                }
                .foregroundStyle(AppTheme.textPrimary)
                .appleGlassCapsule(horizontal: 12, vertical: 8)
            }
            .buttonStyle(ApplePressButtonStyle())

            Spacer()

            // Animated segmented shot switcher if multiple shots exist
            if viewModel.trials.count > 1 {
                HStack(spacing: 2) {
                    ForEach(Array(viewModel.trials.enumerated()), id: \.element.id) { idx, shot in
                        let selected = idx == viewModel.selectedTrialIndex
                        Button {
                            withAnimation(AppMotion.snappy) {
                                viewModel.selectedTrialIndex = idx
                            }
                        } label: {
                            Text(shot.label)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(selected ? Color.black : AppTheme.textSecondary)
                                .padding(.horizontal, 11)
                                .padding(.vertical, 6)
                                .background {
                                    if selected {
                                        Capsule()
                                            .fill(Color.white)
                                            .matchedGeometryEffect(id: "activeShotPill", in: shotSwitcherNS)
                                    }
                                }
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .background(.ultraThinMaterial)
                .clipShape(Capsule())
                .overlay(Capsule().strokeBorder(AppTheme.hairline, lineWidth: 0.75))
            }

            Spacer()

            // Toggle Gemini anchor boxes
            Button {
                withAnimation(AppMotion.snappy) {
                    showAnchorBoxes.toggle()
                }
            } label: {
                Image(systemName: showAnchorBoxes ? "viewfinder.circle.fill" : "viewfinder.circle")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(showAnchorBoxes ? AppTheme.near : AppTheme.textMuted)
                    .appleGlassCircle(size: 36, tint: showAnchorBoxes ? AppTheme.near : nil)
            }
            .buttonStyle(ApplePressButtonStyle())
            .accessibilityLabel("Toggle anchor overlays")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }

    // MARK: - Interactive Wipe Stage

    private var wipeStage: some View {
        GeometryReader { geo in
            let stageWidth = max(1, geo.size.width)
            let splitX = stageWidth * wipeFraction

            ZStack {
                // Base layer: Trial (After)
                if let trialImg = viewModel.currentTrial?.image {
                    Image(uiImage: trialImg)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay {
                            if showAnchorBoxes,
                               let res = viewModel.currentTrial?.geminiResult,
                               res.matched,
                               let near = res.nearLandmark,
                               let far = res.farLandmark {
                                let sNearTag = viewModel.currentTrial?.geometryAnalysis.map { String(format: "%.2f×", $0.sNear) }
                                let sFarTag = viewModel.currentTrial?.geometryAnalysis.map { String(format: "%.2f×", $0.sFar) }
                                BoundingBoxOverlay(
                                    imageSize: trialImg.size,
                                    contentMode: .fit,
                                    items: [
                                        AnchorBoxItem(id: "t-near", role: .near, label: near.label, box: near.trialBox, scaleTag: sNearTag),
                                        AnchorBoxItem(id: "t-far", role: .far, label: far.label, box: far.trialBox, scaleTag: sFarTag),
                                    ]
                                )
                            }
                        }
                }

                // Clipped overlay: Reference (Before) on left side of divider
                if let refImg = viewModel.reference?.image {
                    Image(uiImage: refImg)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay {
                            if showAnchorBoxes,
                               let res = viewModel.currentTrial?.geminiResult,
                               res.matched,
                               let near = res.nearLandmark,
                               let far = res.farLandmark {
                                BoundingBoxOverlay(
                                    imageSize: refImg.size,
                                    contentMode: .fit,
                                    items: [
                                        AnchorBoxItem(id: "r-near", role: .near, label: near.label, box: near.referenceBox, scaleTag: nil),
                                        AnchorBoxItem(id: "r-far", role: .far, label: far.label, box: far.referenceBox, scaleTag: nil),
                                    ]
                                )
                            }
                        }
                        .mask(
                            HStack(spacing: 0) {
                                Rectangle().frame(width: splitX)
                                Spacer(minLength: 0)
                            }
                        )
                }

                // Minimal corner pills that gently fade if the divider passes beneath them
                VStack {
                    HStack {
                        Text("Reference")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCapsule(horizontal: 10, vertical: 5)
                            .opacity(wipeFraction > 0.16 ? 1 : 0)
                            .animation(.easeOut(duration: 0.15), value: wipeFraction > 0.16)

                        Spacer()

                        Text(viewModel.currentTrial?.label ?? "Shot")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCapsule(horizontal: 10, vertical: 5)
                            .opacity(wipeFraction < 0.84 ? 1 : 0)
                            .animation(.easeOut(duration: 0.15), value: wipeFraction < 0.84)
                    }
                    .padding(14)
                    Spacer()
                }
                .allowsHitTesting(false)

                // Crisp white vertical wipe hairline
                Rectangle()
                    .fill(Color.white.opacity(0.92))
                    .frame(width: 1.5)
                    .shadow(color: .black.opacity(0.55), radius: 4)
                    .position(x: splitX, y: geo.size.height * 0.5)
                    .allowsHitTesting(false)

                // Tactile glass drag handle
                ZStack {
                    Circle()
                        .fill(.ultraThinMaterial)
                        .overlay(Circle().fill(Color.black.opacity(0.25)))
                        .frame(width: 38, height: 38)
                        .overlay(Circle().strokeBorder(Color.white.opacity(0.65), lineWidth: 1))
                        .shadow(color: .black.opacity(0.45), radius: 10, y: 3)

                    Image(systemName: "chevron.left.chevron.right")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Color.white)
                }
                .scaleEffect(isDraggingWipe ? 1.12 : 1.0)
                .animation(AppMotion.snappy, value: isDraggingWipe)
                .position(x: splitX, y: geo.size.height * 0.5)
                .allowsHitTesting(false)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        if !isDraggingWipe { isDraggingWipe = true }
                        let clamped = min(max(value.location.x / stageWidth, 0.02), 0.98)
                        wipeFraction = clamped
                        triggerWipeHaptics(clamped)
                    }
                    .onEnded { _ in
                        isDraggingWipe = false
                    }
            )
        }
        .background(Color.black)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(AppTheme.hairlineSubtle, lineWidth: 0.75)
        )
        .padding(.horizontal, 12)
    }

    // MARK: - Bottom Bar

    private var bottomBar: some View {
        VStack(spacing: 14) {
            if let analysis = viewModel.currentTrial?.geometryAnalysis {
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(analysis.cue.headline)
                            .font(.headline.weight(.semibold))
                            .tracking(-0.2)
                            .foregroundStyle(analysis.cue.isAligned ? AppTheme.success : AppTheme.textPrimary)
                        Text(analysis.cue.detail)
                            .font(.caption)
                            .foregroundStyle(AppTheme.textSecondary)
                            .lineLimit(2)
                    }
                    Spacer()
                    Button {
                        viewModel.showWhyThisCueSheet = true
                    } label: {
                        Text("Details")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCapsule(horizontal: 12, vertical: 7)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                }
            } else if viewModel.isAnalyzingGemini {
                HStack(spacing: 10) {
                    ProgressView()
                        .controlSize(.small)
                        .tint(AppTheme.textPrimary)
                    Text("Analyzing framing with Gemini…")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(AppTheme.textPrimary)
                    Spacer()
                    Button("Cancel") {
                        viewModel.cancelGeminiTask()
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.textSecondary)
                }
            } else {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Slide to compare")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                        if let arDist = viewModel.currentTrial?.arDisplacementMeters {
                            Text(String(format: "Offset %.2f m from reference", arDist))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(AppTheme.textSecondary)
                        } else {
                            Text("Check near & far depth anchors with AI")
                                .font(.caption)
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                    }
                    Spacer()
                    Button {
                        viewModel.runGeminiOnCurrentTrial()
                    } label: {
                        Label("Analyze", systemImage: "sparkles")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCapsule(horizontal: 13, vertical: 8)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                }
            }

            if let err = viewModel.geminiError {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(AppTheme.warning)
                        .font(.caption)
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(AppTheme.textPrimary)
                        .lineLimit(2)
                    Spacer()
                    Button("Retry") {
                        viewModel.runGeminiOnCurrentTrial()
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AppTheme.near)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(AppTheme.warning.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            // Primary action pills
            HStack(spacing: 10) {
                Button {
                    viewModel.retakeKeepingReference()
                } label: {
                    Text("Retake")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .overlay(Capsule().strokeBorder(AppTheme.hairline, lineWidth: 0.75))
                }
                .buttonStyle(ApplePressButtonStyle())

                Button {
                    viewModel.saveCurrentTrialToPhotos()
                } label: {
                    Label("Save", systemImage: "square.and.arrow.down")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.black)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(Color.white)
                        .clipShape(Capsule())
                }
                .buttonStyle(ApplePressButtonStyle())
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 18)
    }

    private func triggerWipeHaptics(_ fraction: CGFloat) {
        let bucket: Int
        if fraction < 0.06 {
            bucket = 0
        } else if abs(fraction - 0.5) < 0.025 {
            bucket = 1
        } else if fraction > 0.94 {
            bucket = 2
        } else {
            return
        }
        if bucket != lastHapticBucket {
            lastHapticBucket = bucket
            let gen = UISelectionFeedbackGenerator()
            gen.selectionChanged()
        }
    }
}
