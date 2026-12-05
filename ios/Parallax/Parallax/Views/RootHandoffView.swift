import SwiftUI
import PhotosUI

/// Root camera-first container orchestrating the Parallax handoff flow:
/// Lock Reference -> Hand Off Phone -> Live Guidance -> Result Wipe.
struct RootHandoffView: View {
    @ObservedObject var viewModel: HandoffViewModel
    @State private var selectedReferenceItem: PhotosPickerItem?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            // Persistent live 60fps ARKit camera behind Lock & Guidance stages so session never drops.
            if viewModel.stage != .resultReview {
                ARCameraPreviewView(arManager: viewModel.arManager)
                    .ignoresSafeArea()
            }

            // Stage-specific foreground UI
            switch viewModel.stage {
            case .lockReference:
                lockReferenceHUD
                    .transition(.opacity)

            case .handOffPhone:
                HandoffCardView(viewModel: viewModel)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.98)))

            case .liveGuidance:
                GuidanceOverlayView(viewModel: viewModel)
                    .transition(.opacity)

            case .resultReview:
                ResultWipeView(viewModel: viewModel)
                    .transition(reduceMotion ? .opacity : .move(edge: .trailing).combined(with: .opacity))
            }

            // Camera permission fallback
            if viewModel.arManager.cameraPermissionDenied && viewModel.stage != .resultReview {
                cameraDeniedOverlay
            }

            // Subtle floating toast pill
            if let toast = viewModel.toastMessage {
                VStack {
                    Spacer()
                    Text(toast)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(AppTheme.textPrimary)
                        .appleGlassCapsule(horizontal: 18, vertical: 11)
                        .shadow(color: .black.opacity(0.35), radius: 16, y: 8)
                        .padding(.bottom, 128)
                }
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .allowsHitTesting(false)
            }
        }
        .onAppear {
            viewModel.onAppear()
        }
        .onDisappear {
            viewModel.onDisappear()
        }
        .onChange(of: selectedReferenceItem) { _, newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self),
                   let uiImage = UIImage(data: data) {
                    viewModel.lockReferenceFromLibrary(uiImage)
                }
                selectedReferenceItem = nil
            }
        }
        .sheet(isPresented: $viewModel.showSettingsSheet) {
            SettingsSheetView(viewModel: viewModel)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(28)
        }
        .sheet(isPresented: $viewModel.showWhyThisCueSheet) {
            WhyThisCueSheet(viewModel: viewModel)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .presentationCornerRadius(28)
        }
    }

    // MARK: - Stage 1: Lock Framing HUD

    private var lockReferenceHUD: some View {
        ZStack {
            if viewModel.showGrid {
                ViewfinderGridOverlay(isAligned: false, showCenterTarget: false)
                    .ignoresSafeArea()
            }

            // Soft eased top & bottom scrims so chrome stays crisp over any scene
            VStack(spacing: 0) {
                AppTheme.topScrim
                    .frame(height: 110)
                Spacer()
                AppTheme.bottomScrim
                    .frame(height: 220)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)

            VStack(spacing: 0) {
                // Minimal top bar
                HStack(spacing: 10) {
                    HStack(spacing: 8) {
                        ZStack {
                            Circle()
                                .fill(Color(hex: 0x06B6D4).opacity(0.28))
                                .frame(width: 22, height: 22)
                            Circle()
                                .fill(Color(hex: 0x06B6D4))
                                .frame(width: 13.2, height: 13.2)
                        }
                        .accessibilityHidden(true)

                        Text("Parallax")
                            .font(.system(size: 19, weight: .semibold, design: .default))
                            .tracking(-0.3)
                            .foregroundStyle(AppTheme.textPrimary)
                            .shadow(color: .black.opacity(0.35), radius: 6, y: 1)
                    }

                    if !viewModel.arManager.trackingHealth.isUsable {
                        HStack(spacing: 5) {
                            Circle()
                                .fill(AppTheme.warning)
                                .frame(width: 6, height: 6)
                            Text("Warming")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                        .appleGlassCapsule(horizontal: 10, vertical: 5)
                    }

                    Spacer()

                    Button {
                        withAnimation(AppMotion.snappy) {
                            viewModel.showGrid.toggle()
                        }
                    } label: {
                        Image(systemName: "grid")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(viewModel.showGrid ? AppTheme.textPrimary : AppTheme.textMuted)
                            .appleGlassCircle(size: 38)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                    .accessibilityLabel("Toggle viewfinder grid")

                    Button {
                        viewModel.showSettingsSheet = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCircle(size: 38)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                    .accessibilityLabel("Open settings")
                }
                .padding(.horizontal, 20)
                .padding(.top, 10)

                Spacer()

                // Quiet single-line guidance cue above shutter
                Text("Frame your shot, then lock")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(AppTheme.textPrimary.opacity(0.92))
                    .shadow(color: .black.opacity(0.45), radius: 8, y: 2)
                    .padding(.bottom, 22)

                // Apple Camera-style shutter dock
                HStack(alignment: .center) {
                    // Left: Photo Library picker
                    PhotosPicker(selection: $selectedReferenceItem, matching: .images) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(.ultraThinMaterial)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .fill(Color.black.opacity(0.22))
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .strokeBorder(AppTheme.hairline, lineWidth: 0.75)
                                )
                                .frame(width: 46, height: 46)
                            Image(systemName: "photo.on.rectangle")
                                .font(.system(size: 18, weight: .medium))
                                .foregroundStyle(AppTheme.textPrimary)
                        }
                    }
                    .buttonStyle(ApplePressButtonStyle())
                    .accessibilityLabel("Choose reference photo from Library")
                    .frame(maxWidth: .infinity)

                    // Center: Tactile Shutter / Lock Framing button
                    Button {
                        viewModel.lockReferenceFromLiveCamera()
                    } label: {
                        ZStack {
                            Circle()
                                .strokeBorder(Color.white.opacity(0.92), lineWidth: 3.5)
                                .frame(width: 76, height: 76)
                            Circle()
                                .fill(Color.white)
                                .frame(width: 63, height: 63)
                            Image(systemName: "lock.fill")
                                .font(.system(size: 22, weight: .semibold))
                                .foregroundStyle(Color.black)
                        }
                        .shadow(color: .black.opacity(0.32), radius: 14, y: 4)
                    }
                    .buttonStyle(ShutterPressButtonStyle())
                    .accessibilityLabel("Lock reference framing")
                    .frame(maxWidth: .infinity)

                    // Right: Subtle AR readiness indicator (keeps symmetry without visual noise)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(viewModel.arManager.trackingHealth.isUsable ? AppTheme.success : AppTheme.warning)
                            .frame(width: 6, height: 6)
                        Text("AR")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(AppTheme.textSecondary)
                    }
                    .appleGlassCapsule(horizontal: 12, vertical: 7)
                    .frame(maxWidth: .infinity)
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 26)
            }
        }
    }

    // MARK: - Camera Denied Fallback

    private var cameraDeniedOverlay: some View {
        VStack(spacing: 16) {
            Image(systemName: "camera.fill")
                .font(.system(size: 32, weight: .medium))
                .foregroundStyle(AppTheme.textPrimary)

            VStack(spacing: 6) {
                Text("Camera Access Needed")
                    .font(.headline.weight(.semibold))
                    .foregroundStyle(AppTheme.textPrimary)
                Text("Enable Camera in Settings for live AR guidance, or choose a reference photo from your Library.")
                    .font(.subheadline)
                    .foregroundStyle(AppTheme.textSecondary)
                    .multilineTextAlignment(.center)
            }

            HStack(spacing: 10) {
                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                } label: {
                    Text("Open Settings")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.black)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 11)
                        .background(Color.white)
                        .clipShape(Capsule())
                }
                .buttonStyle(ApplePressButtonStyle())

                PhotosPicker(selection: $selectedReferenceItem, matching: .images) {
                    Text("Choose Photo")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)
                        .appleGlassCapsule(horizontal: 18, vertical: 11)
                }
                .buttonStyle(ApplePressButtonStyle())
            }
        }
        .padding(24)
        .background(.ultraThinMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .strokeBorder(AppTheme.hairline, lineWidth: 0.75)
        )
        .padding(28)
    }
}
