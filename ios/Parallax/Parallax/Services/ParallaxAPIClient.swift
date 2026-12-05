import Foundation
import UIKit

enum ParallaxAPIError: LocalizedError {
    case invalidBaseURL
    case encodingFailed
    case serverError(code: String, message: String, retryable: Bool)
    case httpError(status: Int, message: String)
    case networkError(Error)
    case cancelled

    var errorDescription: String? {
        switch self {
        case .invalidBaseURL:
            return "Server URL is invalid. Open Settings to configure your Parallax Cloud Run URL."
        case .encodingFailed:
            return "Could not prepare photo for upload."
        case .serverError(_, let message, _):
            return message
        case .httpError(let status, let message):
            return "Server error (\(status)): \(message)"
        case .networkError(let err):
            return "Could not reach Parallax server: \(err.localizedDescription)"
        case .cancelled:
            return "Request cancelled."
        }
    }
}

final class ParallaxAPIClient: Sendable {
    private let session: URLSession

    init(timeoutSeconds: TimeInterval = 40) {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = timeoutSeconds
        config.timeoutIntervalForResource = timeoutSeconds + 5
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        self.session = URLSession(configuration: config)
    }

    func checkHealth(baseURLString: String) async throws -> HealthResponse {
        guard let url = buildURL(base: baseURLString, path: "/api/health") else {
            throw ParallaxAPIError.invalidBaseURL
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = 10

        do {
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                throw ParallaxAPIError.httpError(status: code, message: "Health check failed")
            }
            return try JSONDecoder().decode(HealthResponse.self, from: data)
        } catch let err as ParallaxAPIError {
            throw err
        } catch is CancellationError {
            throw ParallaxAPIError.cancelled
        } catch let urlErr as URLError where urlErr.code == .cancelled {
            throw ParallaxAPIError.cancelled
        } catch {
            throw ParallaxAPIError.networkError(error)
        }
    }

    func comparePhotos(
        baseURLString: String,
        reference: UIImage,
        trial: UIImage
    ) async throws -> CompareSuccessResponse {
        guard let url = buildURL(base: baseURLString, path: "/api/compare") else {
            throw ParallaxAPIError.invalidBaseURL
        }

        // Normalize upright & resize off main thread for fast uploads over venue Wi-Fi / 5G
        let (refData, trialData) = try await Task.detached(priority: .userInitiated) {
            guard let r = Self.normalizedJPEG(from: reference, maxDimension: 1280, quality: 0.82),
                  let t = Self.normalizedJPEG(from: trial, maxDimension: 1280, quality: 0.82) else {
                throw ParallaxAPIError.encodingFailed
            }
            return (r, t)
        }.value

        try Task.checkCancellation()

        let boundary = "Boundary-\(UUID().uuidString)"
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        appendFilePart(to: &body, boundary: boundary, name: "reference", filename: "reference-upright.jpg", mime: "image/jpeg", data: refData)
        appendFilePart(to: &body, boundary: boundary, name: "trial", filename: "trial-upright.jpg", mime: "image/jpeg", data: trialData)
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)

        request.httpBody = body

        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw ParallaxAPIError.httpError(status: 0, message: "No HTTP response")
            }

            let decoder = JSONDecoder()
            if (200...299).contains(http.statusCode) {
                if let success = try? decoder.decode(CompareSuccessResponse.self, from: data) {
                    return success
                }
            }

            if let apiErr = try? decoder.decode(ApiErrorResponse.self, from: data) {
                throw ParallaxAPIError.serverError(
                    code: apiErr.code,
                    message: apiErr.message,
                    retryable: apiErr.retryable
                )
            }

            throw ParallaxAPIError.httpError(
                status: http.statusCode,
                message: "Unexpected response from server. Tap Retry."
            )
        } catch let err as ParallaxAPIError {
            throw err
        } catch is CancellationError {
            throw ParallaxAPIError.cancelled
        } catch let urlErr as URLError where urlErr.code == .cancelled {
            throw ParallaxAPIError.cancelled
        } catch {
            throw ParallaxAPIError.networkError(error)
        }
    }

    func fetchVoiceCue(
        baseURLString: String,
        cueId: String,
        language: GuidanceLanguage = .americanEnglish
    ) async throws -> Data {
        guard let url = buildURL(base: baseURLString, path: "/api/voice/cue") else {
            throw ParallaxAPIError.invalidBaseURL
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 12
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(
            withJSONObject: ["cueId": cueId, "language": language.rawValue]
        )

        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw ParallaxAPIError.httpError(status: 0, message: "Voice cue request failed")
            }
            if (200...299).contains(http.statusCode), !data.isEmpty {
                return data
            }
            if let apiErr = try? JSONDecoder().decode(ApiErrorResponse.self, from: data) {
                throw ParallaxAPIError.serverError(
                    code: apiErr.code,
                    message: apiErr.message,
                    retryable: apiErr.retryable
                )
            }
            throw ParallaxAPIError.httpError(status: http.statusCode, message: "Voice cue request failed")
        } catch let err as ParallaxAPIError {
            throw err
        } catch is CancellationError {
            throw ParallaxAPIError.cancelled
        } catch let urlErr as URLError where urlErr.code == .cancelled {
            throw ParallaxAPIError.cancelled
        } catch {
            throw ParallaxAPIError.networkError(error)
        }
    }

    private func buildURL(base: String, path: String) -> URL? {
        let trimmed = base.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed + path),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              let host = url.host,
              !host.isEmpty else {
            return nil
        }
        return url
    }

    private func appendFilePart(
        to body: inout Data,
        boundary: String,
        name: String,
        filename: String,
        mime: String,
        data: Data
    ) {
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: \(mime)\r\n\r\n".data(using: .utf8)!)
        body.append(data)
        body.append("\r\n".data(using: .utf8)!)
    }

    /// Renders any UIImage into an upright, EXIF-free JPEG scaled to `maxDimension`.
    nonisolated static func normalizedJPEG(
        from image: UIImage,
        maxDimension: CGFloat = 1280,
        quality: CGFloat = 0.82
    ) -> Data? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }

        let longest = max(size.width, size.height)
        let scale = longest > maxDimension ? (maxDimension / longest) : 1.0
        let targetSize = CGSize(
            width: max(1, (size.width * scale).rounded()),
            height: max(1, (size.height * scale).rounded())
        )

        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = true

        let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
        let rendered = renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: targetSize))
        }
        return rendered.jpegData(compressionQuality: quality)
    }
}
