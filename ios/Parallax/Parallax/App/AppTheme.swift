import SwiftUI

/// Refined Apple-native visual system for Parallax:
/// restraint, native translucent materials, eased scrims, tactile spring motion, and clear hierarchy.
enum AppTheme {
    // MARK: - Core Surfaces (Apple Camera / Photos dark canvas)
    static let background = Color.black
    static let surface = Color(hex: 0x111317)
    static let surfaceElevated = Color(hex: 0x1C1F26)
    static let hairline = Color.white.opacity(0.14)
    static let hairlineSubtle = Color.white.opacity(0.08)

    // MARK: - Typography Ink
    static let textPrimary = Color.white
    static let textSecondary = Color.white.opacity(0.72)
    static let textMuted = Color.white.opacity(0.52)

    // MARK: - Semantic & Optical Accents
    /// Foreground (Near) static anchor — Refined Ice Cyan
    static let near = Color(hex: 0x5AC8FA)
    /// Background (Far) static anchor — Warm Amber
    static let far = Color(hex: 0xFFD60A)
    /// Primary interactive accent — Apple System Blue / Cyan
    static let accent = Color(hex: 0x0A84FF)
    static let accentStrong = Color(hex: 0x0066D6)

    static let success = Color(hex: 0x30D158)
    static let warning = Color(hex: 0xFFD60A)
    static let danger = Color(hex: 0xFF453A)

    /// Eased bottom scrim gradient (extra color stops along an ease curve so no hard edge is visible).
    static let bottomScrim = LinearGradient(
        stops: [
            .init(color: Color.black.opacity(0.0), location: 0.0),
            .init(color: Color.black.opacity(0.08), location: 0.25),
            .init(color: Color.black.opacity(0.28), location: 0.55),
            .init(color: Color.black.opacity(0.58), location: 0.82),
            .init(color: Color.black.opacity(0.78), location: 1.0),
        ],
        startPoint: .top,
        endPoint: .bottom
    )

    /// Eased top scrim gradient for subtle legibility over bright camera scenes.
    static let topScrim = LinearGradient(
        stops: [
            .init(color: Color.black.opacity(0.52), location: 0.0),
            .init(color: Color.black.opacity(0.22), location: 0.5),
            .init(color: Color.black.opacity(0.0), location: 1.0),
        ],
        startPoint: .top,
        endPoint: .bottom
    )
}

// MARK: - Apple Fluid Motion Presets

enum AppMotion {
    /// Critically damped default UI spring — crisp, zero unnecessary overshoot.
    static let standard = Animation.spring(response: 0.34, dampingFraction: 0.92)
    /// Snappy micro-interaction spring for press states, toggles, and reticles.
    static let snappy = Animation.spring(response: 0.24, dampingFraction: 0.84)
    /// Slightly expressive spring for celebratory alignment lock or stage cards.
    static let gentle = Animation.spring(response: 0.42, dampingFraction: 0.86)
}

// MARK: - Tactile Button Styles (Respond on Press-Down)

/// Instant pointer-down scale feedback following Apple & Emil Kowalski's design-engineering rules.
struct ApplePressButtonStyle: ButtonStyle {
    var pressedScale: CGFloat = 0.96

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? pressedScale : 1.0)
            .opacity(configuration.isPressed ? 0.88 : 1.0)
            .animation(.spring(response: 0.2, dampingFraction: 0.85), value: configuration.isPressed)
    }
}

/// Camera shutter button style with tactile compression.
struct ShutterPressButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.91 : 1.0)
            .animation(.spring(response: 0.18, dampingFraction: 0.8), value: configuration.isPressed)
    }
}

// MARK: - Translucent Glass Chrome Helpers

extension View {
    /// Apple-style translucent capsule/circle chrome that respects Reduce Transparency.
    func appleGlassCircle(size: CGFloat = 40, tint: Color? = nil) -> some View {
        modifier(AppleGlassCircleModifier(size: size, tint: tint))
    }

    func appleGlassCapsule(horizontal: CGFloat = 14, vertical: CGFloat = 8) -> some View {
        modifier(AppleGlassCapsuleModifier(horizontal: horizontal, vertical: vertical))
    }
}

private struct AppleGlassCircleModifier: ViewModifier {
    let size: CGFloat
    let tint: Color?
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        content
            .frame(width: size, height: size)
            .background {
                if reduceTransparency {
                    Circle().fill(Color(hex: 0x1C1F26, alpha: 0.94))
                } else {
                    Circle()
                        .fill(.ultraThinMaterial)
                        .overlay(Circle().fill((tint ?? Color.black).opacity(tint == nil ? 0.22 : 0.18)))
                }
            }
            .clipShape(Circle())
            .overlay(
                Circle()
                    .strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.26), Color.white.opacity(0.06)],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
            )
    }
}

private struct AppleGlassCapsuleModifier: ViewModifier {
    let horizontal: CGFloat
    let vertical: CGFloat
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, horizontal)
            .padding(.vertical, vertical)
            .background {
                if reduceTransparency {
                    Capsule().fill(Color(hex: 0x1C1F26, alpha: 0.94))
                } else {
                    Capsule()
                        .fill(.ultraThinMaterial)
                        .overlay(Capsule().fill(Color.black.opacity(0.24)))
                }
            }
            .clipShape(Capsule())
            .overlay(
                Capsule()
                    .strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.24), Color.white.opacity(0.06)],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
            )
    }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: alpha)
    }
}
