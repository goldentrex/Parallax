import Foundation
import simd

// MARK: - Two-Depth & Calibrated Pinhole Geometry

struct CalibratedEstimate: Equatable, Sendable {
    /// Forward displacement of trial camera toward the scene (metres).
    /// Negative means trial camera is farther away than reference -> move forward by |d|.
    let forwardDisplacementMeters: Double
    /// Effective focal-length ratio q = f_trial / f_ref.
    /// To restore reference zoom at the restored position, apply 1/q relative to trial zoom.
    let effectiveZoomRatio: Double
    /// Factor to multiply trial zoom by to restore reference framing (1 / q).
    var restoreZoomFactor: Double { 1.0 / effectiveZoomRatio }
    /// Worst-case sensitivity shift under ±1.5% scale perturbation (metres).
    let maxPerturbationMeters: Double
}

struct GeometryAnalysis: Equatable, Sendable {
    let sNear: Double
    let sFar: Double
    /// Ratio S_near / S_far. < 1 means camera is farther back; > 1 means camera is closer.
    let depthScaleRatio: Double
    let centerShiftX: Double
    let centerShiftY: Double
    let cue: GuidanceCue
    let calibrated: CalibratedEstimate?
    let calibrationFallbackReason: String?
}

enum ParallaxGeometry {
    // Explicit thresholds tuned for two-depth handheld photography
    static let depthRatioThreshold: Double = 0.06
    static let zoomScaleThreshold: Double = 0.07
    static let centerShiftThreshold: Double = 70.0 // out of 1000 normalized units (7% of frame)
    static let minNearScale: Double = 0.15
    static let maxNearScale: Double = 6.0

    /// Computes apparent size S = trial / reference for a confirmed landmark correspondence.
    static func scaleRatio(for landmark: LandmarkCorrespondence) -> Double? {
        let refSize = landmark.referenceBox.diagonal
        let trialSize = landmark.trialBox.diagonal
        guard refSize > 1.0, trialSize > 1.0 else { return nil }
        let ratio = trialSize / refSize
        guard ratio.isFinite, ratio >= minNearScale, ratio <= maxNearScale else { return nil }
        return ratio
    }

    /// Evaluates qualitative and optional calibrated pinhole guidance from confirmed near & far landmarks.
    static func analyze(
        near: LandmarkCorrespondence,
        far: LandmarkCorrespondence,
        calibration: CalibrationConfig = CalibrationConfig()
    ) -> GeometryAnalysis? {
        guard let sNear = scaleRatio(for: near),
              let sFar = scaleRatio(for: far) else {
            return nil
        }

        let depthRatio = sNear / sFar
        let nearShiftX = near.trialBox.centerX - near.referenceBox.centerX
        let nearShiftY = near.trialBox.centerY - near.referenceBox.centerY
        let farShiftX = far.trialBox.centerX - far.referenceBox.centerX
        let farShiftY = far.trialBox.centerY - far.referenceBox.centerY
        let avgShiftX = (nearShiftX + farShiftX) * 0.5
        let avgShiftY = (nearShiftY + farShiftY) * 0.5

        var calibratedEstimate: CalibratedEstimate? = nil
        var fallbackReason: String? = nil

        if calibration.enabled {
            switch solveCalibratedPinhole(
                sNear: sNear,
                sFar: sFar,
                zNear: calibration.nearDepthMeters,
                zFar: calibration.farDepthMeters
            ) {
            case .success(let estimate):
                calibratedEstimate = estimate
            case .failure(let reason):
                fallbackReason = reason.message
            }
        }

        let cue = buildCue(
            sNear: sNear,
            sFar: sFar,
            depthRatio: depthRatio,
            avgShiftX: avgShiftX,
            avgShiftY: avgShiftY,
            calibrated: calibratedEstimate
        )

        return GeometryAnalysis(
            sNear: sNear,
            sFar: sFar,
            depthScaleRatio: depthRatio,
            centerShiftX: avgShiftX,
            centerShiftY: avgShiftY,
            cue: cue,
            calibrated: calibratedEstimate,
            calibrationFallbackReason: fallbackReason
        )
    }

    // MARK: - Calibrated Pinhole Solver

    struct CalibrationError: Error, Equatable {
        let message: String
    }

    /// Pinhole axial solver:
    /// S_i = q * Z_i / (Z_i - d)
    /// d = (S_near - S_far) / (S_near / Z_near - S_far / Z_far)
    /// q = S_near * (1 - d / Z_near)
    static func solveCalibratedPinhole(
        sNear: Double,
        sFar: Double,
        zNear: Double,
        zFar: Double
    ) -> Result<CalibratedEstimate, CalibrationError> {
        guard zNear.isFinite, zFar.isFinite, zNear >= 0.15, zFar > zNear else {
            return .failure(CalibrationError(message: "Far landmark must be farther than near landmark (≥ 0.15 m)."))
        }
        guard (zFar - zNear) >= 0.15, (zFar / zNear) >= 1.25 else {
            return .failure(CalibrationError(message: "Depth separation is too small for stable calibrated math."))
        }

        guard let (d, q) = rawPinhole(sNear: sNear, sFar: sFar, zNear: zNear, zFar: zFar) else {
            return .failure(CalibrationError(message: "Near-singular geometry; showing qualitative cue instead."))
        }

        guard d < zNear * 0.85, abs(d) <= 8.0, q >= 0.25, q <= 5.0 else {
            return .failure(CalibrationError(message: "Estimated displacement is outside plausible bounds."))
        }

        // Sensitivity check under ±1.5% measurement perturbation
        let eps = 0.015
        let perturbations = [
            rawPinhole(sNear: sNear * (1 + eps), sFar: sFar * (1 - eps), zNear: zNear, zFar: zFar),
            rawPinhole(sNear: sNear * (1 - eps), sFar: sFar * (1 + eps), zNear: zNear, zFar: zFar),
        ]

        var maxDelta = 0.0
        for p in perturbations {
            guard let (dp, _) = p else {
                return .failure(CalibrationError(message: "Estimate is too sensitive to small box noise."))
            }
            let diff = abs(dp - d)
            maxDelta = max(maxDelta, diff)
            // If meaningful motion (> 8cm) flips sign under 1.5% noise, reject calibrated metric
            if abs(d) > 0.08 && (dp * d < 0) {
                return .failure(CalibrationError(message: "Direction sign is unstable under box measurement noise."))
            }
        }

        if maxDelta > max(0.35, abs(d) * 0.65) {
            return .failure(CalibrationError(message: "Measurement uncertainty is too large for an exact distance."))
        }

        return .success(
            CalibratedEstimate(
                forwardDisplacementMeters: d,
                effectiveZoomRatio: q,
                maxPerturbationMeters: maxDelta
            )
        )
    }

    private static func rawPinhole(
        sNear: Double,
        sFar: Double,
        zNear: Double,
        zFar: Double
    ) -> (Double, Double)? {
        let denom = (sNear / zNear) - (sFar / zFar)
        guard abs(denom) > 1e-4 else { return nil }
        let d = (sNear - sFar) / denom
        let q = sNear * (1.0 - d / zNear)
        guard d.isFinite, q.isFinite, q > 0 else { return nil }
        return (d, q)
    }

    private static func buildCue(
        sNear: Double,
        sFar: Double,
        depthRatio: Double,
        avgShiftX: Double,
        avgShiftY: Double,
        calibrated: CalibratedEstimate?
    ) -> GuidanceCue {
        // 1. Calibrated metric cue if valid & significant
        if let cal = calibrated {
            let d = cal.forwardDisplacementMeters
            let zoomRestore = cal.restoreZoomFactor
            let needsMove = abs(d) >= 0.06
            let needsZoom = abs(zoomRestore - 1.0) >= 0.08

            if needsMove {
                let distStr = String(format: "%.2f m", abs(d))
                if d < 0 {
                    let detail = needsZoom
                        ? String(format: "Then adjust effective zoom to %.2f×", zoomRestore)
                        : "Walk straight toward the scene, then recheck."
                    return GuidanceCue(
                        direction: .moveCloser,
                        headline: "Move \(distStr) closer",
                        detail: detail,
                        spokenPhrase: needsZoom ? "Move closer, then zoom out a little." : "Move closer.",
                        isAligned: false,
                        source: .calibrated
                    )
                } else {
                    let detail = needsZoom
                        ? String(format: "Then adjust effective zoom to %.2f×", zoomRestore)
                        : "Step straight back from the scene, then recheck."
                    return GuidanceCue(
                        direction: .stepBack,
                        headline: "Step \(distStr) back",
                        detail: detail,
                        spokenPhrase: needsZoom ? "Step back, then zoom in a little." : "Step back.",
                        isAligned: false,
                        source: .calibrated
                    )
                }
            } else if needsZoom {
                let zoomStr = String(format: "%.2f×", zoomRestore)
                let zoomOut = zoomRestore < 1.0
                return GuidanceCue(
                    direction: zoomOut ? .zoomOut : .zoomIn,
                    headline: zoomOut ? "Zoom out to \(zoomStr)" : "Zoom in to \(zoomStr)",
                    detail: "Camera distance is already close to your reference.",
                    spokenPhrase: zoomOut ? "Zoom out a little." : "Zoom in a little.",
                    isAligned: false,
                    source: .calibrated
                )
            }
        }

        // 2. Qualitative two-depth parallax cue
        if depthRatio < (1.0 - depthRatioThreshold) {
            // Near shrank relative to far -> camera is farther away than reference
            let zoomedToCompensate = abs(sNear - 1.0) < 0.14
            return GuidanceCue(
                direction: .moveCloser,
                headline: "Move closer",
                detail: zoomedToCompensate
                    ? "You stepped back and zoomed in — walk closer, then zoom out."
                    : "Background grew relative to foreground. Walk closer to match perspective.",
                spokenPhrase: zoomedToCompensate
                    ? "Take a step closer, then zoom out a little."
                    : "Take one step closer.",
                isAligned: false,
                source: .gemini
            )
        }

        if depthRatio > (1.0 + depthRatioThreshold) {
            // Near grew relative to far -> camera is too close
            let zoomedOutToCompensate = abs(sNear - 1.0) < 0.14
            return GuidanceCue(
                direction: .stepBack,
                headline: "Step back",
                detail: zoomedOutToCompensate
                    ? "You stepped closer and zoomed out — step back, then zoom in."
                    : "Foreground grew relative to background. Step back to match perspective.",
                spokenPhrase: zoomedOutToCompensate
                    ? "Take a step back, then zoom in a little."
                    : "Take one step back.",
                isAligned: false,
                source: .gemini
            )
        }

        // 3. Similar scale change on both anchors -> pure zoom / crop difference
        let avgScale = (sNear + sFar) * 0.5
        if avgScale > (1.0 + zoomScaleThreshold) {
            return GuidanceCue(
                direction: .zoomOut,
                headline: "Zoom out a little",
                detail: "Distance looks good, but the current shot is zoomed in tighter.",
                spokenPhrase: "Zoom out a little.",
                isAligned: false,
                source: .gemini
            )
        }
        if avgScale < (1.0 - zoomScaleThreshold) {
            return GuidanceCue(
                direction: .zoomIn,
                headline: "Zoom in a little",
                detail: "Distance looks good, but the current shot is wider than reference.",
                spokenPhrase: "Zoom in a little.",
                isAligned: false,
                source: .gemini
            )
        }

        // 4. Scale matches — require overlay position agreement before saying "Hold there"
        if abs(avgShiftX) > centerShiftThreshold || abs(avgShiftY) > centerShiftThreshold {
            if abs(avgShiftX) >= abs(avgShiftY) {
                // If scene landmarks appear shifted to the RIGHT in trial, camera pointed/moved LEFT -> pan/step right
                let moveRight = avgShiftX < 0
                return GuidanceCue(
                    direction: moveRight ? .panRight : .panLeft,
                    headline: moveRight ? "Pan slightly right" : "Pan slightly left",
                    detail: "Distance matches — center the frame on the ghost overlay.",
                    spokenPhrase: moveRight ? "Pan slightly right." : "Pan slightly left.",
                    isAligned: false,
                    source: .gemini
                )
            } else {
                let tiltUp = avgShiftY > 0
                return GuidanceCue(
                    direction: tiltUp ? .tiltUp : .tiltDown,
                    headline: tiltUp ? "Tilt slightly up" : "Tilt slightly down",
                    detail: "Distance matches — align the vertical framing with the overlay.",
                    spokenPhrase: tiltUp ? "Tilt slightly up." : "Tilt slightly down.",
                    isAligned: false,
                    source: .gemini
                )
            }
        }

        return GuidanceCue(
            direction: .holdThere,
            headline: "Hold there — framing matches!",
            detail: "Near and far depth anchors align with your reference viewpoint.",
            spokenPhrase: "Hold there. Take the photo.",
            isAligned: true,
            source: .gemini
        )
    }

    // MARK: - ARKit 6-DoF Portrait Coordinate Delta

    struct ARPoseDelta: Equatable, Sendable {
        /// Reference position expressed in current portrait camera space:
        /// +X = right, +Y = up, -Z = forward (toward scene), +Z = backward.
        let rightMeters: Float
        let upMeters: Float
        let forwardMeters: Float // positive = move forward (closer)
        let totalDistanceMeters: Float
        /// Yaw error in degrees (+ = pan right to match reference)
        let yawErrorDegrees: Float
        /// Pitch error in degrees (+ = tilt up to match reference)
        let pitchErrorDegrees: Float
        let cue: GuidanceCue
    }

    /// Computes translation & orientation cues in the current portrait camera frame.
    /// `referencePortraitViewMatrix` and `currentPortraitViewMatrix` are `ARCamera.viewMatrix(for: .portrait)` (T_portraitCam_from_world).
    static func arPoseDelta(
        referenceWorldPosition: SIMD3<Float>,
        referencePortraitViewMatrix: simd_float4x4,
        currentPortraitViewMatrix: simd_float4x4
    ) -> ARPoseDelta {
        let refInCurrent = currentPortraitViewMatrix * SIMD4<Float>(referenceWorldPosition, 1.0)
        let right = refInCurrent.x
        let up = refInCurrent.y
        // In camera view space, -Z is forward into the scene, so forward displacement needed = -refInCurrent.z
        let forward = -refInCurrent.z
        let totalDist = simd_length(SIMD3<Float>(right, up, forward))

        // Relative rotation: map a vector from reference portrait camera space to current portrait camera space
        // V_cur * inv(V_ref) maps ref-camera coords -> cur-camera coords
        let relTransform = currentPortraitViewMatrix * simd_inverse(referencePortraitViewMatrix)
        let relRot = simd_float3x3(
            SIMD3<Float>(relTransform.columns.0.x, relTransform.columns.0.y, relTransform.columns.0.z),
            SIMD3<Float>(relTransform.columns.1.x, relTransform.columns.1.y, relTransform.columns.1.z),
            SIMD3<Float>(relTransform.columns.2.x, relTransform.columns.2.y, relTransform.columns.2.z)
        )
        // Reference optical axis (0, 0, -1) expressed in current portrait camera frame
        let refFwdInCur = relRot * SIMD3<Float>(0, 0, -1)
        let yawRad = atan2(refFwdInCur.x, -refFwdInCur.z)
        let pitchRad = atan2(refFwdInCur.y, hypot(refFwdInCur.x, -refFwdInCur.z))
        let yawDeg = yawRad * 180.0 / .pi
        let pitchDeg = pitchRad * 180.0 / .pi

        let posTol: Float = 0.08 // 8 cm
        let angleTol: Float = 6.0 // 6 degrees

        let cue: GuidanceCue
        if totalDist > posTol {
            let absF = abs(forward)
            let absR = abs(right)
            let absU = abs(up)

            if absF >= absR && absF >= absU {
                let cm = String(format: "%.2f m", absF)
                if forward > 0 {
                    cue = GuidanceCue(
                        direction: .moveCloser,
                        headline: "Move \(cm) closer",
                        detail: "Walk forward toward the subject",
                        spokenPhrase: "Take a step closer.",
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    cue = GuidanceCue(
                        direction: .stepBack,
                        headline: "Step \(cm) back",
                        detail: "Move backward from the subject",
                        spokenPhrase: "Take a step back.",
                        isAligned: false,
                        source: .arkit
                    )
                }
            } else if absR >= absU {
                let cm = String(format: "%.2f m", absR)
                if right > 0 {
                    cue = GuidanceCue(
                        direction: .stepRight,
                        headline: "Step \(cm) right",
                        detail: "Shift to your right",
                        spokenPhrase: "Step a little right.",
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    cue = GuidanceCue(
                        direction: .stepLeft,
                        headline: "Step \(cm) left",
                        detail: "Shift to your left",
                        spokenPhrase: "Step a little left.",
                        isAligned: false,
                        source: .arkit
                    )
                }
            } else {
                let cm = String(format: "%.0f cm", absU * 100)
                if up > 0 {
                    cue = GuidanceCue(
                        direction: .raiseCamera,
                        headline: "Raise phone \(cm)",
                        detail: "Lift the camera higher",
                        spokenPhrase: "Raise the phone slightly.",
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    cue = GuidanceCue(
                        direction: .lowerCamera,
                        headline: "Lower phone \(cm)",
                        detail: "Bring the camera lower",
                        spokenPhrase: "Lower the phone slightly.",
                        isAligned: false,
                        source: .arkit
                    )
                }
            }
        } else if abs(yawDeg) > angleTol || abs(pitchDeg) > angleTol {
            if abs(yawDeg) >= abs(pitchDeg) {
                let panRight = yawDeg > 0
                cue = GuidanceCue(
                    direction: panRight ? .panRight : .panLeft,
                    headline: panRight ? "Turn slightly right" : "Turn slightly left",
                    detail: "Position is locked — aim to match the ghost overlay",
                    spokenPhrase: panRight ? "Turn slightly right." : "Turn slightly left.",
                    isAligned: false,
                    source: .arkit
                )
            } else {
                let tiltUp = pitchDeg > 0
                cue = GuidanceCue(
                    direction: tiltUp ? .tiltUp : .tiltDown,
                    headline: tiltUp ? "Tilt slightly up" : "Tilt slightly down",
                    detail: "Position is locked — tilt to match the ghost overlay",
                    spokenPhrase: tiltUp ? "Tilt slightly up." : "Tilt slightly down.",
                    isAligned: false,
                    source: .arkit
                )
            }
        } else {
            cue = GuidanceCue(
                direction: .holdThere,
                headline: "Hold there — locked on!",
                detail: "Exact viewpoint recovered. Tap shutter to take the photo.",
                spokenPhrase: "Hold there. Take the photo.",
                isAligned: true,
                source: .arkit
            )
        }

        return ARPoseDelta(
            rightMeters: right,
            upMeters: up,
            forwardMeters: forward,
            totalDistanceMeters: totalDist,
            yawErrorDegrees: yawDeg,
            pitchErrorDegrees: pitchDeg,
            cue: cue
        )
    }
}
