import SwiftUI

struct AnchorBoxItem: Identifiable {
    let id: String
    let role: Role
    let label: String
    let box: NormalizedBox
    let scaleTag: String?

    enum Role {
        case near
        case far

        var color: Color {
            switch self {
            case .near: return AppTheme.near
            case .far: return AppTheme.far
            }
        }

        var badge: String {
            switch self {
            case .near: return "NEAR"
            case .far: return "FAR"
            }
        }
    }
}

/// Draws Gemini [0, 1000] normalized bounding boxes accurately mapped onto the rendered image rect.
struct BoundingBoxOverlay: View {
    let imageSize: CGSize
    let contentMode: ContentMode
    let items: [AnchorBoxItem]

    var body: some View {
        GeometryReader { geo in
            let frame = renderedImageRect(imageSize: imageSize, in: geo.size, contentMode: contentMode)
            ForEach(items) { item in
                let rect = boxRect(item.box, in: frame)
                ZStack(alignment: .topLeading) {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(item.role.color.opacity(0.9), lineWidth: 1.75)
                        .background(
                            item.role.color.opacity(0.08)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        )
                        .frame(width: rect.width, height: rect.height)
                        .position(x: rect.midX, y: rect.midY)

                    // Refined translucent label pill
                    let placeInside = rect.minY < 32
                    HStack(spacing: 5) {
                        Circle()
                            .fill(item.role.color)
                            .frame(width: 6, height: 6)
                        Text(item.label)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(AppTheme.textPrimary)
                            .lineLimit(1)
                        if let scaleTag = item.scaleTag {
                            Text(scaleTag)
                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                .foregroundStyle(item.role.color)
                        }
                    }
                    .appleGlassCapsule(horizontal: 9, vertical: 4)
                    .position(
                        x: min(max(rect.minX + 70, 76), geo.size.width - 76),
                        y: placeInside ? (rect.minY + 18) : (rect.minY - 16)
                    )
                }
            }
        }
        .allowsHitTesting(false)
    }

    private func boxRect(_ box: NormalizedBox, in imageRect: CGRect) -> CGRect {
        let x = imageRect.minX + (box.xmin / 1000.0) * imageRect.width
        let y = imageRect.minY + (box.ymin / 1000.0) * imageRect.height
        let w = max(8, ((box.xmax - box.xmin) / 1000.0) * imageRect.width)
        let h = max(8, ((box.ymax - box.ymin) / 1000.0) * imageRect.height)
        return CGRect(x: x, y: y, width: w, height: h)
    }

    private func renderedImageRect(imageSize: CGSize, in container: CGSize, contentMode: ContentMode) -> CGRect {
        guard imageSize.width > 0, imageSize.height > 0, container.width > 0, container.height > 0 else {
            return CGRect(origin: .zero, size: container)
        }
        let scaleX = container.width / imageSize.width
        let scaleY = container.height / imageSize.height
        let scale = (contentMode == .fill) ? max(scaleX, scaleY) : min(scaleX, scaleY)
        let w = imageSize.width * scale
        let h = imageSize.height * scale
        let x = (container.width - w) * 0.5
        let y = (container.height - h) * 0.5
        return CGRect(x: x, y: y, width: w, height: h)
    }
}
