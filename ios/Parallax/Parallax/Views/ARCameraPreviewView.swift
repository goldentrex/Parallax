import SwiftUI
import ARKit

/// High-performance 60fps ARKit rear-camera preview with a clean Simulator fallback.
struct ARCameraPreviewView: View {
    @ObservedObject var arManager: ARGuidanceManager

    var body: some View {
        #if targetEnvironment(simulator)
        SimulatorCameraCanvas()
        #else
        ARSCNViewContainer(sceneView: arManager.sceneView)
        #endif
    }
}

private struct ARSCNViewContainer: UIViewRepresentable {
    let sceneView: ARSCNView

    func makeUIView(context: Context) -> ARSCNView {
        sceneView.backgroundColor = .black
        return sceneView
    }

    func updateUIView(_ uiView: ARSCNView, context: Context) {}
}

#if targetEnvironment(simulator)
private struct SimulatorCameraCanvas: View {
    var body: some View {
        ZStack {
            LinearGradient(
                colors: [Color(hex: 0x0B0F17), Color(hex: 0x151D2B), Color(hex: 0x0B0D10)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            VStack(spacing: 14) {
                RoundedRectangle(cornerRadius: 14)
                    .stroke(AppTheme.far.opacity(0.65), lineWidth: 2)
                    .background(AppTheme.far.opacity(0.10).clipShape(RoundedRectangle(cornerRadius: 14)))
                    .frame(width: 170, height: 96)
                    .overlay(
                        Text("FAR LANDMARK")
                            .font(.caption2.weight(.bold))
                            .tracking(1.1)
                            .foregroundStyle(AppTheme.far)
                    )
                    .offset(x: 24, y: -60)

                RoundedRectangle(cornerRadius: 16)
                    .stroke(AppTheme.near.opacity(0.75), lineWidth: 2)
                    .background(AppTheme.near.opacity(0.12).clipShape(RoundedRectangle(cornerRadius: 16)))
                    .frame(width: 110, height: 150)
                    .overlay(
                        Text("NEAR PROP")
                            .font(.caption2.weight(.bold))
                            .tracking(1.1)
                            .foregroundStyle(AppTheme.near)
                    )
                    .offset(x: -56, y: 20)
            }
        }
    }
}
#endif
