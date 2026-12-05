import SwiftUI

/// Clean Apple-style handoff screen shown immediately after locking the reference framing.
struct HandoffCardView: View {
    @ObservedObject var viewModel: HandoffViewModel

    var body: some View {
        ZStack {
            // Soft ambient backdrop derived from the locked reference photo.
            // Constrained via Color.clear.overlay + .clipped() so .scaledToFill() never
            // expands the parent ZStack wider than the screen bounds.
            if let refImage = viewModel.reference?.image {
                Color.clear
                    .overlay {
                        Image(uiImage: refImage)
                            .resizable()
                            .scaledToFill()
                            .blur(radius: 36)
                    }
                    .clipped()
                    .overlay(Color.black.opacity(0.56))
                    .ignoresSafeArea()
            } else {
                AppTheme.background.ignoresSafeArea()
            }

            VStack(spacing: 0) {
                // Minimal top bar
                HStack {
                    Spacer()
                    Button {
                        viewModel.resetAll()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .appleGlassCircle(size: 36)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                    .accessibilityLabel("Cancel and reset framing")
                }
                .padding(.horizontal, 20)
                .padding(.top, 10)

                Spacer()

                // Floating reference card & concise copy
                if let ref = viewModel.reference {
                    VStack(spacing: 24) {
                        Image(uiImage: ref.image)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 216, height: 280)
                            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 24, style: .continuous)
                                    .strokeBorder(
                                        LinearGradient(
                                            colors: [Color.white.opacity(0.32), Color.white.opacity(0.08)],
                                            startPoint: .top,
                                            endPoint: .bottom
                                        ),
                                        lineWidth: 0.75
                                    )
                            )
                            .shadow(color: .black.opacity(0.5), radius: 32, y: 16)
                            .overlay(alignment: .bottomLeading) {
                                if ref.arWorldPosition != nil {
                                    HStack(spacing: 5) {
                                        Image(systemName: "arkit")
                                            .font(.caption2.weight(.semibold))
                                        Text("3D Locked")
                                            .font(.caption2.weight(.semibold))
                                    }
                                    .foregroundStyle(AppTheme.textPrimary)
                                    .appleGlassCapsule(horizontal: 10, vertical: 5)
                                    .padding(12)
                                }
                            }

                        VStack(spacing: 8) {
                            Text("Hand to your photographer")
                                .font(.system(size: 26, weight: .bold))
                                .tracking(-0.45)
                                .foregroundStyle(AppTheme.textPrimary)
                                .multilineTextAlignment(.center)

                            Text("Step into the frame. Parallax will guide them straight back to your exact spot.")
                                .font(.subheadline)
                                .foregroundStyle(AppTheme.textSecondary)
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 28)
                        }
                    }
                }

                Spacer()

                // Streamlined bottom actions
                VStack(spacing: 12) {
                    VStack(spacing: 0) {
                        HStack(spacing: 10) {
                            Image(systemName: viewModel.voiceManager.isEnabled ? "speaker.wave.2.fill" : "speaker.slash.fill")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(viewModel.voiceManager.isEnabled ? AppTheme.textPrimary : AppTheme.textMuted)
                                .frame(width: 22)
                            Text("Voice Cues")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(AppTheme.textPrimary)
                            Spacer()
                            Toggle("", isOn: $viewModel.voiceManager.isEnabled)
                                .labelsHidden()
                                .tint(AppTheme.success)
                        }
                        .padding(.horizontal, 18)
                        .padding(.vertical, 12)

                        Divider()
                            .overlay(AppTheme.hairline)
                            .padding(.horizontal, 16)

                        HStack(spacing: 10) {
                            Image(systemName: "globe")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(AppTheme.textPrimary)
                                .frame(width: 22)
                            Text("Guidance Language")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(AppTheme.textPrimary)
                            Spacer()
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
                                HStack(spacing: 5) {
                                    Text(viewModel.guidanceLanguage.displayName)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(AppTheme.textPrimary)
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(AppTheme.textSecondary)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.12))
                                .clipShape(Capsule())
                            }
                            .accessibilityLabel("Select guidance language")
                        }
                        .padding(.horizontal, 18)
                        .padding(.vertical, 11)
                    }
                    .background(.ultraThinMaterial)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(AppTheme.hairline, lineWidth: 0.75)
                    )

                    Button {
                        viewModel.beginLiveGuidance()
                    } label: {
                        Text("Start Guidance")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Color.black)
                            .frame(maxWidth: .infinity)
                            .frame(height: 54)
                            .background(Color.white)
                            .clipShape(Capsule())
                            .shadow(color: .black.opacity(0.28), radius: 16, y: 6)
                    }
                    .buttonStyle(ApplePressButtonStyle())
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 26)
            }
        }
    }
}
