import SwiftUI
import PhotosUI

/// Live camera viewfinder with translucent ghost reference, precision alignment reticle,
/// floating Dynamic Island-style guidance pill, and streamlined Apple Camera dock.
struct GuidanceOverlayView: View {
    @ObservedObject var viewModel: HandoffViewModel
    @State private var selectedTrialPhotoItem: PhotosPickerItem?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isAligned: Bool {
        viewModel.activeGuidanceCue?.isAligned ?? false
    }

    var body: some View {
        ZStack {
            // 1. Translucent Ghost Reference Overlay
            // Constrained via Color.clear.overlay + .clipped() so .scaledToFill() never
            // expands the parent ZStack wider than the screen bounds.
            if let refImage = viewModel.reference?.image {
                Color.clear
                    .overlay {
                        Image(uiImage: refImage)
                            .resizable()
                            .scaledToFill()
                    }
                    .clipped()
                    .ignoresSafeArea()
                    .opacity(viewModel.isPeekingReference ? 0.88 : viewModel.ghostOpacity)
                    .allowsHitTesting(false)
                    .animation(.easeOut(duration: 0.14), value: viewModel.isPeekingReference)
            }

            // 2. Subtle Rule-of-Thirds & Precision Reticle
            if viewModel.showGrid {
                ViewfinderGridOverlay(isAligned: isAligned, showCenterTarget: true)
                    .ignoresSafeArea()
            }

            // 3. Gemini Anchor Boxes (when matched)
            if let result = viewModel.latestGeminiResult,
               result.matched,
               let near = result.nearLandmark,
               let far = result.farLandmark,
               let refSize = viewModel.reference?.image.size {
                let sNearTag = viewModel.latestGeometry.map { String(format: "%.2f×", $0.sNear) }
                let sFarTag = viewModel.latestGeometry.map { String(format: "%.2f×", $0.sFar) }
                BoundingBoxOverlay(
                    imageSize: refSize,
                    contentMode: .fill,
                    items: [
                        AnchorBoxItem(id: "near", role: .near, label: near.label, box: near.trialBox, scaleTag: sNearTag),
                        AnchorBoxItem(id: "far", role: .far, label: far.label, box: far.trialBox, scaleTag: sFarTag),
                    ]
                )
                .ignoresSafeArea()
            }

            // 4. Eased Top & Bottom Scrims
            VStack(spacing: 0) {
                AppTheme.topScrim
                    .frame(height: 120)
                Spacer()
                AppTheme.bottomScrim
                    .frame(height: 240)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)

            // 5. Streamlined HUD
            VStack(spacing: 12) {
                topBar
                cuePill
                Spacer()
                bottomDock
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 22)
        }
        .onChange(of: selectedTrialPhotoItem) { _, newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self),
                   let uiImage = UIImage(data: data) {
                    viewModel.importTrialPhotoFromLibrary(uiImage)
                }
                selectedTrialPhotoItem = nil
            }
        }
    }

    // MARK: - Top Bar

    private var topBar: some View {
        HStack(spacing: 10) {
            Button {
                viewModel.resetAll()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(AppTheme.textPrimary)
                    .appleGlassCircle(size: 38)
            }
            .buttonStyle(ApplePressButtonStyle())
            .accessibilityLabel("Reset reference")

            if !viewModel.arManager.trackingHealth.isUsable {
                HStack(spacing: 5) {
                    Circle()
                        .fill(AppTheme.warning)
                        .frame(width: 6, height: 6)
                    Text(viewModel.arManager.trackingHealth.badgeText)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(AppTheme.textPrimary)
                        .lineLimit(1)
                }
                .appleGlassCapsule(horizontal: 10, vertical: 6)
            }

            Spacer()

            Button {
                withAnimation(AppMotion.snappy) {
                    viewModel.showGrid.toggle()
                }
            } label: {
                Image(systemName: "grid")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(viewModel.showGrid ? AppTheme.textPrimary : AppTheme.textMuted)
                    .appleGlassCircle(size: 38)
            }
            .buttonStyle(ApplePressButtonStyle())
            .accessibilityLabel("Toggle grid")

            Menu {
                ForEach(GuidanceLanguage.allCases) { lang in
                    Button {
                        viewModel.guidanceLanguage = lang
                    } label: {
                        if viewModel.guidanceLanguage == lang {
                            Label(lang.displayName, systemImage: "checkmark")
                        } else {
                            Text(lang.displayName)
                        }
                    }
                }
            } label: {
                Text(viewModel.guidanceLanguage.shortLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(AppTheme.textPrimary)
                    .appleGlassCircle(size: 38)
            }
            .accessibilityLabel("Guidance language: \(viewModel.guidanceLanguage.displayName)")

            Button {
                viewModel.voiceManager.isEnabled.toggle()
            } label: {
                Image(systemName: viewModel.voiceManager.isEnabled ? "speaker.wave.2.fill" : "speaker.slash.fill")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(viewModel.voiceManager.isEnabled ? AppTheme.textPrimary : AppTheme.textMuted)
                    .appleGlassCircle(size: 38)
            }
            .buttonStyle(ApplePressButtonStyle())
            .accessibilityLabel("Toggle voice cues")

            Button {
                viewModel.showSettingsSheet = true
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(AppTheme.textPrimary)
                    .appleGlassCircle(size: 38)
            }
            .buttonStyle(ApplePressButtonStyle())
            .accessibilityLabel("Open settings")
        }
    }

    // MARK: - Floating Guidance Pill

    @ViewBuilder
    private var cuePill: some View {
        if let err = viewModel.geminiError {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.caption)
                    .foregroundStyle(AppTheme.warning)
                Text(err)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(AppTheme.textPrimary)
                    .lineLimit(2)
                Spacer(minLength: 4)
                Button {
                    viewModel.geminiError = nil
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(AppTheme.textSecondary)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(.ultraThinMaterial)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(AppTheme.warning.opacity(0.4), lineWidth: 0.75)
            )
        }

        if let cue = viewModel.activeGuidanceCue {
            let iconTint = cue.isAligned ? AppTheme.success : AppTheme.near
            HStack(spacing: 12) {
                Image(systemName: iconForDirection(cue.direction))
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(iconTint)
                    .contentTransition(.symbolEffect(.replace))

                VStack(alignment: .leading, spacing: 2) {
                    Text(cue.headline)
                        .font(.system(size: 16, weight: .semibold))
                        .tracking(-0.2)
                        .foregroundStyle(AppTheme.textPrimary)
                        .lineLimit(1)

                    Text(cue.detail)
                        .font(.caption)
                        .foregroundStyle(AppTheme.textSecondary)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(
                        RoundedRectangle(cornerRadius: 20, style: .continuous)
                            .fill(cue.isAligned ? AppTheme.success.opacity(0.18) : Color.black.opacity(0.32))
                    )
            }
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(
                        cue.isAligned ? AppTheme.success.opacity(0.6) : AppTheme.hairline,
                        lineWidth: cue.isAligned ? 1.25 : 0.75
                    )
            )
            .shadow(color: .black.opacity(0.3), radius: 16, y: 6)
            .animation(reduceMotion ? .none : AppMotion.standard, value: cue.headline)
            .animation(reduceMotion ? .none : AppMotion.standard, value: cue.isAligned)
        } else if !viewModel.arManager.trackingHealth.isUsable {
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                    .tint(AppTheme.textPrimary)
                Text("Hold steady or tap AI Check")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(AppTheme.textPrimary)
            }
            .appleGlassCapsule(horizontal: 14, vertical: 8)
        }
    }

    // MARK: - Bottom Camera Dock

    private var bottomDock: some View {
        VStack(spacing: 18) {
            // Compact Ghost Opacity + Hold-to-Peek bar
            HStack(spacing: 12) {
                Image(systemName: "square.on.square")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(AppTheme.textSecondary)

                Slider(value: $viewModel.ghostOpacity, in: 0.0...0.75)
                    .tint(.white)

                Text("Peek")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(viewModel.isPeekingReference ? Color.black : AppTheme.textPrimary)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(viewModel.isPeekingReference ? Color.white : Color.white.opacity(0.14))
                    .clipShape(Capsule())
                    .scaleEffect(viewModel.isPeekingReference ? 0.95 : 1.0)
                    .animation(AppMotion.snappy, value: viewModel.isPeekingReference)
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { _ in
                                if !viewModel.isPeekingReference {
                                    viewModel.isPeekingReference = true
                                }
                            }
                            .onEnded { _ in
                                viewModel.isPeekingReference = false
                            }
                    )
            }
            .appleGlassCapsule(horizontal: 14, vertical: 7)

            // Primary Camera Shutter Row: AI Check | Shutter | Upload
            HStack(alignment: .center) {
                // Left: Gemini AI Check
                Button {
                    if viewModel.isAnalyzingGemini {
                        viewModel.cancelGeminiTask()
                    } else {
                        viewModel.checkFramingWithGeminiFromLiveCamera()
                    }
                } label: {
                    VStack(spacing: 6) {
                        Group {
                            if viewModel.isAnalyzingGemini {
                                ProgressView()
                                    .tint(AppTheme.textPrimary)
                            } else {
                                Image(systemName: "sparkles")
                                    .font(.system(size: 18, weight: .medium))
                                    .foregroundStyle(AppTheme.near)
                            }
                        }
                        .appleGlassCircle(size: 48, tint: viewModel.isAnalyzingGemini ? AppTheme.far : nil)

                        Text(viewModel.isAnalyzingGemini ? "Cancel" : "Check AI")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(AppTheme.textSecondary)
                    }
                }
                .buttonStyle(ApplePressButtonStyle())
                .accessibilityLabel(viewModel.isAnalyzingGemini ? "Cancel AI check" : "Check framing with Gemini AI")
                .frame(maxWidth: .infinity)

                // Center: Tactile Shutter Button
                Button {
                    viewModel.captureTrialShot()
                } label: {
                    ZStack {
                        Circle()
                            .strokeBorder(isAligned ? AppTheme.success : Color.white.opacity(0.92), lineWidth: 3.5)
                            .frame(width: 76, height: 76)
                        Circle()
                            .fill(isAligned ? AppTheme.success : Color.white)
                            .frame(width: 63, height: 63)
                    }
                    .shadow(color: .black.opacity(0.32), radius: 14, y: 4)
                    .animation(AppMotion.snappy, value: isAligned)
                }
                .buttonStyle(ShutterPressButtonStyle())
                .accessibilityLabel("Take photo")
                .frame(maxWidth: .infinity)

                // Right: Import Trial Photo
                PhotosPicker(selection: $selectedTrialPhotoItem, matching: .images) {
                    VStack(spacing: 6) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(.ultraThinMaterial)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .fill(Color.black.opacity(0.22))
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .strokeBorder(AppTheme.hairline, lineWidth: 0.75)
                                )
                                .frame(width: 48, height: 48)
                            Image(systemName: "photo.on.rectangle")
                                .font(.system(size: 18, weight: .medium))
                                .foregroundStyle(AppTheme.textPrimary)
                        }

                        Text("Library")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(AppTheme.textSecondary)
                    }
                }
                .buttonStyle(ApplePressButtonStyle())
                .accessibilityLabel("Import trial photo")
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func iconForDirection(_ direction: GuidanceDirection) -> String {
        switch direction {
        case .holdThere: return "checkmark.circle.fill"
        case .moveCloser: return "arrow.up.circle.fill"
        case .stepBack: return "arrow.down.circle.fill"
        case .stepLeft, .panLeft: return "arrow.left.circle.fill"
        case .stepRight, .panRight: return "arrow.right.circle.fill"
        case .raiseCamera, .tiltUp: return "arrow.up.to.line.circle.fill"
        case .lowerCamera, .tiltDown: return "arrow.down.to.line.circle.fill"
        case .zoomOut: return "minus.magnifyingglass"
        case .zoomIn: return "plus.magnifyingglass"
        case .rollLeft: return "arrow.counterclockwise.circle.fill"
        case .rollRight: return "arrow.clockwise.circle.fill"
        case .unclear: return "questionmark.circle.fill"
        }
    }
}

/// Hairline rule-of-thirds grid + optional subtle precision center reticle.
struct ViewfinderGridOverlay: View {
    let isAligned: Bool
    var showCenterTarget: Bool = true

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width
            let h = geo.size.height

            Path { path in
                path.move(to: CGPoint(x: w / 3, y: 0))
                path.addLine(to: CGPoint(x: w / 3, y: h))
                path.move(to: CGPoint(x: 2 * w / 3, y: 0))
                path.addLine(to: CGPoint(x: 2 * w / 3, y: h))
                path.move(to: CGPoint(x: 0, y: h / 3))
                path.addLine(to: CGPoint(x: w, y: h / 3))
                path.move(to: CGPoint(x: 0, y: 2 * h / 3))
                path.addLine(to: CGPoint(x: w, y: 2 * h / 3))
            }
            .stroke(Color.white.opacity(0.16), lineWidth: 0.5)

            if showCenterTarget {
                Circle()
                    .strokeBorder(
                        isAligned ? AppTheme.success : Color.white.opacity(0.38),
                        lineWidth: isAligned ? 2.0 : 1.0
                    )
                    .frame(width: isAligned ? 42 : 34, height: isAligned ? 42 : 34)
                    .position(x: w * 0.5, y: h * 0.5)
                    .animation(AppMotion.snappy, value: isAligned)

                Circle()
                    .fill(isAligned ? AppTheme.success : Color.white.opacity(0.85))
                    .frame(width: 4, height: 4)
                    .position(x: w * 0.5, y: h * 0.5)
            }
        }
        .allowsHitTesting(false)
    }
}
