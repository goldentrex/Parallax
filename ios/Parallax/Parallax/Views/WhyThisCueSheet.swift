import SwiftUI

/// Native Apple-style "Details" sheet showing Gemini anchors, scale ratios,
/// and optional Calibrated Pinhole distance & zoom recovery.
struct WhyThisCueSheet: View {
    @ObservedObject var viewModel: HandoffViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let analysis = viewModel.currentTrial?.geometryAnalysis ?? viewModel.latestGeometry,
                       let gemini = viewModel.currentTrial?.geminiResult ?? viewModel.latestGeminiResult {

                        // Cue summary card
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(analysis.cue.source.rawValue)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(AppTheme.textSecondary)
                                Spacer()
                                Text(gemini.model)
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(AppTheme.textMuted)
                            }
                            Text(analysis.cue.headline)
                                .font(.title3.weight(.semibold))
                                .tracking(-0.3)
                                .foregroundStyle(AppTheme.textPrimary)
                            Text(gemini.explanation)
                                .font(.subheadline)
                                .foregroundStyle(AppTheme.textSecondary)
                        }
                        .padding(16)
                        .background(AppTheme.surfaceElevated)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(AppTheme.hairlineSubtle, lineWidth: 0.75)
                        )

                        // Scale measurements
                        HStack(spacing: 12) {
                            metricCard(
                                title: "Near Anchor",
                                subtitle: gemini.nearLandmark?.label ?? "—",
                                value: String(format: "%.2f×", analysis.sNear),
                                color: AppTheme.near
                            )
                            metricCard(
                                title: "Far Anchor",
                                subtitle: gemini.farLandmark?.label ?? "—",
                                value: String(format: "%.2f×", analysis.sFar),
                                color: AppTheme.far
                            )
                        }

                        // Depth ratio row
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Parallax Ratio")
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(AppTheme.textSecondary)
                                Text(String(format: "%.3f", analysis.depthScaleRatio))
                                    .font(.title3.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(AppTheme.textPrimary)
                            }
                            Spacer()
                            Text(analysis.depthScaleRatio < 0.94 ? "Farther back" : (analysis.depthScaleRatio > 1.06 ? "Too close" : "Matched depth"))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(AppTheme.textPrimary)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(Color.white.opacity(0.1))
                                .clipShape(Capsule())
                        }
                        .padding(14)
                        .background(AppTheme.surfaceElevated)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(AppTheme.hairlineSubtle, lineWidth: 0.75)
                        )

                        // Calibrated Pinhole Mode section
                        calibratedSection(analysis: analysis)
                    } else {
                        Text("Run AI analysis on a shot to inspect near and far depth anchor measurements.")
                            .font(.subheadline)
                            .foregroundStyle(AppTheme.textSecondary)
                            .padding()
                    }
                }
                .padding(16)
            }
            .background(AppTheme.surface)
            .navigationTitle("Framing Details")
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

    private func metricCard(title: String, subtitle: String, value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Circle()
                    .fill(color)
                    .frame(width: 7, height: 7)
                Text(title)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(AppTheme.textSecondary)
            }
            Text(value)
                .font(.title2.weight(.semibold).monospacedDigit())
                .foregroundStyle(AppTheme.textPrimary)
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(AppTheme.textMuted)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(AppTheme.surfaceElevated)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(AppTheme.hairlineSubtle, lineWidth: 0.75)
        )
    }

    private func calibratedSection(analysis: GeometryAnalysis) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Toggle(isOn: Binding(
                get: { viewModel.calibration.enabled },
                set: { newVal in
                    viewModel.calibration.enabled = newVal
                    viewModel.reapplyCalibration()
                }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Calibrated Pinhole Mode")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AppTheme.textPrimary)
                    Text("Use taped reference distances for exact distance & zoom")
                        .font(.caption)
                        .foregroundStyle(AppTheme.textSecondary)
                }
            }
            .tint(AppTheme.success)

            if viewModel.calibration.enabled {
                HStack(spacing: 10) {
                    depthStepper(
                        label: "Near (m)",
                        value: Binding(
                            get: { viewModel.calibration.nearDepthMeters },
                            set: { viewModel.calibration.nearDepthMeters = $0; viewModel.reapplyCalibration() }
                        ),
                        range: 0.20...5.00
                    )
                    depthStepper(
                        label: "Far (m)",
                        value: Binding(
                            get: { viewModel.calibration.farDepthMeters },
                            set: { viewModel.calibration.farDepthMeters = $0; viewModel.reapplyCalibration() }
                        ),
                        range: 0.40...20.00
                    )
                }

                if let cal = analysis.calibrated {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Correction")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(AppTheme.textSecondary)
                            let dir = cal.forwardDisplacementMeters < 0 ? "closer" : "back"
                            Text(String(format: "%.2f m %@", abs(cal.forwardDisplacementMeters), dir))
                                .font(.headline.weight(.semibold).monospacedDigit())
                                .foregroundStyle(AppTheme.success)
                        }
                        Spacer()
                        VStack(alignment: .trailing, spacing: 2) {
                            Text("Restore Zoom")
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(AppTheme.textSecondary)
                            Text(String(format: "%.2f×", cal.restoreZoomFactor))
                                .font(.headline.weight(.semibold).monospacedDigit())
                                .foregroundStyle(AppTheme.textPrimary)
                        }
                    }
                    .padding(12)
                    .background(AppTheme.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                } else if let reason = analysis.calibrationFallbackReason {
                    Text("Fallback to qualitative cue: \(reason)")
                        .font(.caption)
                        .foregroundStyle(AppTheme.warning)
                }
            }
        }
        .padding(14)
        .background(AppTheme.surfaceElevated)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(AppTheme.hairlineSubtle, lineWidth: 0.75)
        )
    }

    private func depthStepper(label: String, value: Binding<Double>, range: ClosedRange<Double>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption2.weight(.medium))
                .foregroundStyle(AppTheme.textSecondary)
            HStack {
                Text(String(format: "%.2f", value.wrappedValue))
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(AppTheme.textPrimary)
                Spacer()
                Stepper("", value: value, in: range, step: 0.10)
                    .labelsHidden()
            }
        }
        .padding(10)
        .background(AppTheme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
