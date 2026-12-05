import SwiftUI

/// Settings sheet for configuring the Parallax Cloud Run / local server URL and Calibrated defaults.
struct SettingsSheetView: View {
    @ObservedObject var viewModel: HandoffViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(HandoffViewModel.defaultServerURL, text: $viewModel.serverBaseURL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .font(.subheadline.monospaced())

                    if viewModel.serverBaseURL != HandoffViewModel.defaultServerURL {
                        Button("Reset to Cloud Run Default") {
                            viewModel.serverBaseURL = HandoffViewModel.defaultServerURL
                            viewModel.pingServerHealth()
                        }
                        .font(.subheadline)
                        .foregroundStyle(AppTheme.near)
                    }

                    Button {
                        viewModel.pingServerHealth()
                    } label: {
                        HStack {
                            Text("Test Server Connection")
                            Spacer()
                            if viewModel.isCheckingHealth {
                                ProgressView()
                            } else {
                                Image(systemName: "bolt.horizontal.circle.fill")
                                    .foregroundStyle(AppTheme.near)
                            }
                        }
                    }

                    if let health = viewModel.serverHealth {
                        VStack(alignment: .leading, spacing: 4) {
                            Label("Connected (\(health.milestone ?? "OK"))", systemImage: "checkmark.circle.fill")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(AppTheme.success)
                            if let model = health.visionModel {
                                Text("Vision model: \(model)")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(AppTheme.textMuted)
                            }
                            if let ttsModel = health.ttsModel {
                                Text("Voice model: \(ttsModel)")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(AppTheme.textMuted)
                            }
                        }
                    } else if let err = viewModel.serverHealthError {
                        Label(err, systemImage: "exclamationmark.triangle.fill")
                            .font(.caption)
                            .foregroundStyle(AppTheme.warning)
                    }
                } header: {
                    Text("Parallax Cloud Run Server")
                } footer: {
                    Text("Standalone mode: your iPhone connects directly over Wi-Fi or cellular to Google Cloud Run for Gemini vision and voice cues. Photos are never stored.")
                }

                Section {
                    Toggle("Enable Calibrated Pinhole Mode", isOn: Binding(
                        get: { viewModel.calibration.enabled },
                        set: { viewModel.calibration.enabled = $0; viewModel.reapplyCalibration() }
                    ))
                    .tint(AppTheme.success)

                    if viewModel.calibration.enabled {
                        Stepper(
                            String(format: "Near anchor depth: %.2f m", viewModel.calibration.nearDepthMeters),
                            value: Binding(
                                get: { viewModel.calibration.nearDepthMeters },
                                set: { viewModel.calibration.nearDepthMeters = $0; viewModel.reapplyCalibration() }
                            ),
                            in: 0.20...5.00,
                            step: 0.10
                        )
                        Stepper(
                            String(format: "Far anchor depth: %.2f m", viewModel.calibration.farDepthMeters),
                            value: Binding(
                                get: { viewModel.calibration.farDepthMeters },
                                set: { viewModel.calibration.farDepthMeters = $0; viewModel.reapplyCalibration() }
                            ),
                            in: 0.40...20.00,
                            step: 0.10
                        )
                    }
                } header: {
                    Text("Calibrated Geometry (Optional)")
                } footer: {
                    Text("Measure the taped distance from your reference camera position to the near and far static landmarks.")
                }

                Section {
                    Toggle("Spoken voice cues", isOn: $viewModel.voiceManager.isEnabled)
                        .tint(AppTheme.success)

                    Picker("Guidance Language", selection: $viewModel.guidanceLanguage) {
                        ForEach(GuidanceLanguage.allCases) { lang in
                            Text(lang.displayName).tag(lang)
                        }
                    }
                } header: {
                    Text("Audio & Language Guidance")
                } footer: {
                    Text("Applies to on-screen cues and spoken voice guidance (American English, Chinese, French, and Singlish).")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
