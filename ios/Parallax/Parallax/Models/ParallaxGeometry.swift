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
    static let centerShiftThreshold: Double = 65.0 // out of 1000 normalized units (6.5% of frame)
    static let minAnchorIoUForClose: Double = 0.55
    static let minNearScale: Double = 0.15
    static let maxNearScale: Double = 6.0

    static func computeBoxIoU(_ a: NormalizedBox, _ b: NormalizedBox) -> Double {
        let interYmin = max(a.ymin, b.ymin)
        let interXmin = max(a.xmin, b.xmin)
        let interYmax = min(a.ymax, b.ymax)
        let interXmax = min(a.xmax, b.xmax)
        let interH = max(0.0, interYmax - interYmin)
        let interW = max(0.0, interXmax - interXmin)
        let interArea = interW * interH
        let areaA = a.width * a.height
        let areaB = b.width * b.height
        let union = areaA + areaB - interArea
        return union > 0 ? interArea / union : 0
    }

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
        calibration: CalibrationConfig = CalibrationConfig(),
        language: GuidanceLanguage = .americanEnglish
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
        let maxAnchorShift = max(hypot(nearShiftX, nearShiftY), hypot(farShiftX, farShiftY))
        let meanIoU = (computeBoxIoU(near.referenceBox, near.trialBox) + computeBoxIoU(far.referenceBox, far.trialBox)) * 0.5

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
            maxAnchorShift: maxAnchorShift,
            meanIoU: meanIoU,
            calibrated: calibratedEstimate,
            language: language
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
        maxAnchorShift: Double,
        meanIoU: Double,
        calibrated: CalibratedEstimate?,
        language: GuidanceLanguage
    ) -> GuidanceCue {
        // 1. Calibrated metric cue if valid & significant
        if let cal = calibrated {
            let d = cal.forwardDisplacementMeters
            let zoomRestore = cal.restoreZoomFactor
            let needsMove = abs(d) >= 0.06
            let needsZoom = abs(zoomRestore - 1.0) >= 0.08

            if needsMove {
                let distStr = String(format: "%.2f m", abs(d))
                let zoomStr = String(format: "%.2f×", zoomRestore)
                if d < 0 {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Move \(distStr) closer"
                        detail = needsZoom
                            ? "Then adjust effective zoom to \(zoomStr)"
                            : "Walk straight toward the scene, then recheck."
                        spoken = needsZoom ? "Move closer, then zoom out a little." : "Move closer."
                    case .chinese:
                        headline = "往前走 \(distStr)"
                        detail = needsZoom
                            ? "然后将变焦调至 \(zoomStr)"
                            : "朝拍摄对象走近一点，再重新检查。"
                        spoken = needsZoom ? "往前走一小步，再稍微缩小变焦。" : "往前走一小步。"
                    case .french:
                        headline = "Avancez de \(distStr)"
                        detail = needsZoom
                            ? "Puis réglez le zoom sur \(zoomStr)"
                            : "Avancez vers le sujet, puis revérifiez."
                        spoken = needsZoom ? "Avancez un peu, puis dézoomez légèrement." : "Avancez un peu."
                    case .singlish:
                        headline = "Walk closer \(distStr) lah"
                        detail = needsZoom
                            ? "Then adjust zoom to \(zoomStr) lah"
                            : "Walk straight forward a bit, then check again."
                        spoken = needsZoom ? "Step closer a bit, then zoom out slightly lah." : "Step forward a bit lah."
                    }
                    return GuidanceCue(
                        direction: .moveCloser,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .calibrated
                    )
                } else {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Step \(distStr) back"
                        detail = needsZoom
                            ? "Then adjust effective zoom to \(zoomStr)"
                            : "Step straight back from the scene, then recheck."
                        spoken = needsZoom ? "Step back, then zoom in a little." : "Step back."
                    case .chinese:
                        headline = "往后退 \(distStr)"
                        detail = needsZoom
                            ? "然后将变焦调至 \(zoomStr)"
                            : "向后退一步，再重新检查。"
                        spoken = needsZoom ? "往后退一小步，再稍微放大变焦。" : "往后退一小步。"
                    case .french:
                        headline = "Reculez de \(distStr)"
                        detail = needsZoom
                            ? "Puis réglez le zoom sur \(zoomStr)"
                            : "Reculez droit derrière vous, puis revérifiez."
                        spoken = needsZoom ? "Reculez un peu, puis zoomez légèrement." : "Reculez un peu."
                    case .singlish:
                        headline = "Step back \(distStr) lah"
                        detail = needsZoom
                            ? "Then adjust zoom to \(zoomStr) lah"
                            : "Step straight back a bit, then check again."
                        spoken = needsZoom ? "Step back a bit, then zoom in slightly lah." : "Step back a bit lah."
                    }
                    return GuidanceCue(
                        direction: .stepBack,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .calibrated
                    )
                }
            } else if needsZoom {
                let zoomStr = String(format: "%.2f×", zoomRestore)
                let zoomOut = zoomRestore < 1.0
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = zoomOut ? "Zoom out to \(zoomStr)" : "Zoom in to \(zoomStr)"
                    detail = "Camera distance is already close to your reference."
                    spoken = zoomOut ? "Zoom out a little." : "Zoom in a little."
                case .chinese:
                    headline = zoomOut ? "缩小变焦至 \(zoomStr)" : "放大变焦至 \(zoomStr)"
                    detail = "当前距离已接近参考位置。"
                    spoken = zoomOut ? "稍微缩小一点。" : "稍微放大一点。"
                case .french:
                    headline = zoomOut ? "Dézoomez à \(zoomStr)" : "Zoomez à \(zoomStr)"
                    detail = "La distance est déjà proche de votre référence."
                    spoken = zoomOut ? "Dézoomez un peu." : "Zoomez un peu."
                case .singlish:
                    headline = zoomOut ? "Zoom out to \(zoomStr) lah" : "Zoom in to \(zoomStr) lah"
                    detail = "Your distance already ngam with reference."
                    spoken = zoomOut ? "Zoom out a bit lah." : "Zoom in a bit lah."
                }
                return GuidanceCue(
                    direction: zoomOut ? .zoomOut : .zoomIn,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .calibrated
                )
            }
        }

        // 2. Qualitative two-depth parallax cue
        if depthRatio < (1.0 - depthRatioThreshold) {
            // Near shrank relative to far -> camera is farther away than reference
            let zoomedToCompensate = abs(sNear - 1.0) < 0.14
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = "Move closer"
                detail = zoomedToCompensate
                    ? "You stepped back and zoomed in — walk closer, then zoom out."
                    : "Background grew relative to foreground. Walk closer to match perspective."
                spoken = zoomedToCompensate
                    ? "Take a step closer, then zoom out a little."
                    : "Take one step closer."
            case .chinese:
                headline = "往前走近一点"
                detail = zoomedToCompensate
                    ? "你退后并放大了画面 — 请走近一点，再稍微缩小变焦。"
                    : "背景相对前景变大了。请走近一点以匹配透视。"
                spoken = zoomedToCompensate
                    ? "往前走一小步，再稍微缩小变焦。"
                    : "往前走一小步。"
            case .french:
                headline = "Approchez-vous"
                detail = zoomedToCompensate
                    ? "Vous avez reculé en zoomant — avancez, puis dézoomez."
                    : "L'arrière-plan a grossi par rapport au premier plan. Avancez pour retrouver la perspective."
                spoken = zoomedToCompensate
                    ? "Avancez un peu, puis dézoomez légèrement."
                    : "Faites un petit pas en avant."
            case .singlish:
                headline = "Move closer a bit lah"
                detail = zoomedToCompensate
                    ? "You stand too far and zoom in — walk closer, then zoom out."
                    : "Background looks bigger than foreground. Walk closer to match angle."
                spoken = zoomedToCompensate
                    ? "Step closer a bit, then zoom out slightly lah."
                    : "Step forward a bit lah."
            }
            return GuidanceCue(
                direction: .moveCloser,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
                isAligned: false,
                source: .gemini
            )
        }

        if depthRatio > (1.0 + depthRatioThreshold) {
            // Near grew relative to far -> camera is too close
            let zoomedOutToCompensate = abs(sNear - 1.0) < 0.14
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = "Step back"
                detail = zoomedOutToCompensate
                    ? "You stepped closer and zoomed out — step back, then zoom in."
                    : "Foreground grew relative to background. Step back to match perspective."
                spoken = zoomedOutToCompensate
                    ? "Take a step back, then zoom in a little."
                    : "Take one step back."
            case .chinese:
                headline = "往后退一点"
                detail = zoomedOutToCompensate
                    ? "你走近并缩小了画面 — 请后退一点，再稍微放大变焦。"
                    : "前景相对背景变大了。请后退一点以匹配透视。"
                spoken = zoomedOutToCompensate
                    ? "往后退一小步，再稍微放大变焦。"
                    : "往后退一小步。"
            case .french:
                headline = "Reculez un peu"
                detail = zoomedOutToCompensate
                    ? "Vous avez avancé en dézoomant — reculez, puis zoomez."
                    : "Le premier plan a grossi par rapport au fond. Reculez pour retrouver la perspective."
                spoken = zoomedOutToCompensate
                    ? "Reculez un peu, puis zoomez légèrement."
                    : "Faites un petit pas en arrière."
            case .singlish:
                headline = "Step back a bit lah"
                detail = zoomedOutToCompensate
                    ? "You too close and zoom out — step back, then zoom in."
                    : "Foreground looks too big already. Step back to match angle."
                spoken = zoomedOutToCompensate
                    ? "Step back a bit, then zoom in slightly lah."
                    : "Step back a bit lah."
            }
            return GuidanceCue(
                direction: .stepBack,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
                isAligned: false,
                source: .gemini
            )
        }

        // 3. Similar scale change on both anchors -> pure zoom / crop difference
        let avgScale = (sNear + sFar) * 0.5
        if avgScale > (1.0 + zoomScaleThreshold) {
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = "Zoom out a little"
                detail = "Distance looks good, but the current shot is zoomed in tighter."
                spoken = "Zoom out a little."
            case .chinese:
                headline = "稍微缩小一点"
                detail = "距离合适，但当前画面放大了。"
                spoken = "稍微缩小一点。"
            case .french:
                headline = "Dézoomez un peu"
                detail = "La distance est bonne, mais le cadrage est trop serré."
                spoken = "Dézoomez un peu."
            case .singlish:
                headline = "Zoom out a bit lah"
                detail = "Distance okay already, just zoomed in too close."
                spoken = "Zoom out a bit lah."
            }
            return GuidanceCue(
                direction: .zoomOut,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
                isAligned: false,
                source: .gemini
            )
        }
        if avgScale < (1.0 - zoomScaleThreshold) {
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = "Zoom in a little"
                detail = "Distance looks good, but the current shot is wider than reference."
                spoken = "Zoom in a little."
            case .chinese:
                headline = "稍微放大一点"
                detail = "距离合适，但当前画面比参考更广。"
                spoken = "稍微放大一点。"
            case .french:
                headline = "Zoomez un peu"
                detail = "La distance est bonne, mais le cadrage est plus large que la référence."
                spoken = "Zoomez un peu."
            case .singlish:
                headline = "Zoom in a bit lah"
                detail = "Distance okay already, just a bit too wide."
                spoken = "Zoom in a bit lah."
            }
            return GuidanceCue(
                direction: .zoomIn,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
                isAligned: false,
                source: .gemini
            )
        }

        // 4. Scale matches — require both center agreement AND anchor IoU overlap before saying "Hold there"
        let isPositionAligned = maxAnchorShift <= centerShiftThreshold && meanIoU >= minAnchorIoUForClose
        if !isPositionAligned {
            // If near and far anchors shifted in opposite directions so avgShift ≈ 0 (e.g., lateral sidestep or mismatch),
            // do not emit a false "Hold there" or a bogus 0% pan cue.
            if hypot(avgShiftX, avgShiftY) < 15.0 {
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = "Align with ghost overlay"
                    detail = "Near and far landmarks shifted in opposite directions — step back into line and recheck."
                    spoken = "Line up with the reference overlay."
                case .chinese:
                    headline = "请对准参考半透明图"
                    detail = "前景与背景参照物偏移方向相反，请调整站位后重试。"
                    spoken = "请先对准参考图。"
                case .french:
                    headline = "Alignez sur le calque"
                    detail = "Les repères se sont décalés en sens opposés — repositionnez-vous et revérifiez."
                    spoken = "Alignez-vous sur le calque de référence."
                case .singlish:
                    headline = "Line up with ghost outline"
                    detail = "Foreground and background shifted opposite ways — adjust spot and check again."
                    spoken = "Line up with the ghost outline first lah."
                }
                return GuidanceCue(
                    direction: .unclear,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .gemini
                )
            }
            if abs(avgShiftX) >= abs(avgShiftY) {
                // If scene landmarks appear shifted to the RIGHT in trial, camera pointed/moved LEFT -> pan/step right
                let moveRight = avgShiftX < 0
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = moveRight ? "Pan slightly right" : "Pan slightly left"
                    detail = "Distance matches — center the frame on the ghost overlay."
                    spoken = moveRight ? "Pan slightly right." : "Pan slightly left."
                case .chinese:
                    headline = moveRight ? "镜头稍微往右移" : "镜头稍微往左移"
                    detail = "距离已对齐 — 请对准半透明参考框居中。"
                    spoken = moveRight ? "镜头稍微往右移。" : "镜头稍微往左移。"
                case .french:
                    headline = moveRight ? "Visez légèrement à droite" : "Visez légèrement à gauche"
                    detail = "Distance bonne — alignez le cadre sur le calque."
                    spoken = moveRight ? "Visez légèrement à droite." : "Visez légèrement à gauche."
                case .singlish:
                    headline = moveRight ? "Aim a bit right lah" : "Aim a bit left lah"
                    detail = "Distance ngam — line up with the ghost outline."
                    spoken = moveRight ? "Aim a bit more right lah." : "Aim a bit more left lah."
                }
                return GuidanceCue(
                    direction: moveRight ? .panRight : .panLeft,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .gemini
                )
            } else {
                let tiltUp = avgShiftY > 0
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = tiltUp ? "Tilt slightly up" : "Tilt slightly down"
                    detail = "Distance matches — align the vertical framing with the overlay."
                    spoken = tiltUp ? "Tilt slightly up." : "Tilt slightly down."
                case .chinese:
                    headline = tiltUp ? "镜头稍微往上抬" : "镜头稍微往下压"
                    detail = "距离已对齐 — 请调整上下角度对准参考框。"
                    spoken = tiltUp ? "镜头稍微往上抬。" : "镜头稍微往下压。"
                case .french:
                    headline = tiltUp ? "Inclinez légèrement vers le haut" : "Inclinez légèrement vers le bas"
                    detail = "Distance bonne — ajustez la hauteur sur le calque."
                    spoken = tiltUp ? "Inclinez légèrement vers le haut." : "Inclinez légèrement vers le bas."
                case .singlish:
                    headline = tiltUp ? "Tilt up a bit lah" : "Tilt down a bit lah"
                    detail = "Distance ngam — match the height with the ghost outline."
                    spoken = tiltUp ? "Tilt up a bit lah." : "Tilt down a bit lah."
                }
                return GuidanceCue(
                    direction: tiltUp ? .tiltUp : .tiltDown,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .gemini
                )
            }
        }

        let (headline, detail, spoken): (String, String, String)
        switch language {
        case .americanEnglish:
            headline = "Hold there — framing matches!"
            detail = "Near and far depth anchors align with your reference viewpoint."
            spoken = "Hold there. Take the photo."
        case .chinese:
            headline = "保持不动 — 构图已对齐！"
            detail = "前景与背景参照物已与参考机位吻合。"
            spoken = "保持不动，可以拍了。"
        case .french:
            headline = "Ne bougez plus — cadrage parfait !"
            detail = "Les repères proche et lointain correspondent à la référence."
            spoken = "Ne bougez plus. Prenez la photo."
        case .singlish:
            headline = "Steady lah — chio already!"
            detail = "Foreground and background match your reference spot."
            spoken = "Steady lah, hold there! Can snap already."
        }

        return GuidanceCue(
            direction: .holdThere,
            headline: headline,
            detail: detail,
            spokenPhrase: spoken,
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
        /// Roll error in degrees (+ = roll clockwise to level with reference)
        let rollErrorDegrees: Float
        let cue: GuidanceCue

        init(
            rightMeters: Float,
            upMeters: Float,
            forwardMeters: Float,
            totalDistanceMeters: Float,
            yawErrorDegrees: Float,
            pitchErrorDegrees: Float,
            rollErrorDegrees: Float = 0,
            cue: GuidanceCue
        ) {
            self.rightMeters = rightMeters
            self.upMeters = upMeters
            self.forwardMeters = forwardMeters
            self.totalDistanceMeters = totalDistanceMeters
            self.yawErrorDegrees = yawErrorDegrees
            self.pitchErrorDegrees = pitchErrorDegrees
            self.rollErrorDegrees = rollErrorDegrees
            self.cue = cue
        }
    }

    /// Computes translation & orientation cues in the current portrait camera frame.
    /// `referencePortraitViewMatrix` and `currentPortraitViewMatrix` are `ARCamera.viewMatrix(for: .portrait)` (T_portraitCam_from_world).
    static func arPoseDelta(
        referenceWorldPosition: SIMD3<Float>,
        referencePortraitViewMatrix: simd_float4x4,
        currentPortraitViewMatrix: simd_float4x4,
        language: GuidanceLanguage = .americanEnglish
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
        // Reference optical axis (0, 0, -1) and up axis (0, 1, 0) expressed in current portrait camera frame
        let refFwdInCur = relRot * SIMD3<Float>(0, 0, -1)
        let refUpInCur = relRot * SIMD3<Float>(0, 1, 0)
        let yawRad = atan2(refFwdInCur.x, -refFwdInCur.z)
        let pitchRad = atan2(refFwdInCur.y, hypot(refFwdInCur.x, -refFwdInCur.z))
        let rollRad = atan2(refUpInCur.x, refUpInCur.y)
        let yawDeg = yawRad * 180.0 / .pi
        let pitchDeg = pitchRad * 180.0 / .pi
        let rollDeg = rollRad * 180.0 / .pi

        let posTol: Float = 0.08 // 8 cm
        let angleTol: Float = 6.0 // 6 degrees
        let rollTol: Float = 6.0 // 6 degrees

        let cue: GuidanceCue
        if totalDist > posTol {
            let absF = abs(forward)
            let absR = abs(right)
            let absU = abs(up)

            if absF >= absR && absF >= absU {
                let meters = String(format: "%.2f m", absF)
                if forward > 0 {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Move \(meters) closer"
                        detail = "Walk forward toward the subject"
                        spoken = "Take a step closer."
                    case .chinese:
                        headline = "往前走 \(meters)"
                        detail = "朝拍摄对象走近一点"
                        spoken = "往前走一小步。"
                    case .french:
                        headline = "Avancez de \(meters)"
                        detail = "Marchez vers le sujet"
                        spoken = "Faites un petit pas en avant."
                    case .singlish:
                        headline = "Walk closer \(meters) lah"
                        detail = "Move forward toward the subject"
                        spoken = "Step forward a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .moveCloser,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Step \(meters) back"
                        detail = "Move backward from the subject"
                        spoken = "Take a step back."
                    case .chinese:
                        headline = "往后退 \(meters)"
                        detail = "远离拍摄对象一点"
                        spoken = "往后退一小步。"
                    case .french:
                        headline = "Reculez de \(meters)"
                        detail = "Éloignez-vous du sujet"
                        spoken = "Faites un petit pas en arrière."
                    case .singlish:
                        headline = "Step back \(meters) lah"
                        detail = "Move backward from the subject"
                        spoken = "Step back a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .stepBack,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                }
            } else if absR >= absU {
                let meters = String(format: "%.2f m", absR)
                if right > 0 {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Step \(meters) right"
                        detail = "Shift to your right"
                        spoken = "Step a little right."
                    case .chinese:
                        headline = "向右移 \(meters)"
                        detail = "往右边移动一点"
                        spoken = "往右移一小步。"
                    case .french:
                        headline = "Décalez de \(meters) à droite"
                        detail = "Déplacez-vous vers la droite"
                        spoken = "Décalez-vous légèrement à droite."
                    case .singlish:
                        headline = "Shift right \(meters) lah"
                        detail = "Move to your right a bit"
                        spoken = "Shift right a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .stepRight,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Step \(meters) left"
                        detail = "Shift to your left"
                        spoken = "Step a little left."
                    case .chinese:
                        headline = "向左移 \(meters)"
                        detail = "往左边移动一点"
                        spoken = "往左移一小步。"
                    case .french:
                        headline = "Décalez de \(meters) à gauche"
                        detail = "Déplacez-vous vers la gauche"
                        spoken = "Décalez-vous légèrement à gauche."
                    case .singlish:
                        headline = "Shift left \(meters) lah"
                        detail = "Move to your left a bit"
                        spoken = "Shift left a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .stepLeft,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                }
            } else {
                let cm = String(format: "%.0f cm", absU * 100)
                if up > 0 {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Raise phone \(cm)"
                        detail = "Lift the camera higher"
                        spoken = "Raise the phone slightly."
                    case .chinese:
                        headline = "手机抬高 \(cm)"
                        detail = "把相机往上抬高一点"
                        spoken = "手机稍微抬高一点。"
                    case .french:
                        headline = "Montez de \(cm)"
                        detail = "Levez l'appareil plus haut"
                        spoken = "Montez légèrement le téléphone."
                    case .singlish:
                        headline = "Raise phone \(cm) lah"
                        detail = "Lift the phone higher a bit"
                        spoken = "Lift the phone up a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .raiseCamera,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                } else {
                    let (headline, detail, spoken): (String, String, String)
                    switch language {
                    case .americanEnglish:
                        headline = "Lower phone \(cm)"
                        detail = "Bring the camera lower"
                        spoken = "Lower the phone slightly."
                    case .chinese:
                        headline = "手机放低 \(cm)"
                        detail = "把相机往下放低一点"
                        spoken = "手机稍微放低一点。"
                    case .french:
                        headline = "Baissez de \(cm)"
                        detail = "Descendez l'appareil plus bas"
                        spoken = "Baissez légèrement le téléphone."
                    case .singlish:
                        headline = "Lower phone \(cm) lah"
                        detail = "Bring the phone lower a bit"
                        spoken = "Lower the phone a bit lah."
                    }
                    cue = GuidanceCue(
                        direction: .lowerCamera,
                        headline: headline,
                        detail: detail,
                        spokenPhrase: spoken,
                        isAligned: false,
                        source: .arkit
                    )
                }
            }
        } else if abs(yawDeg) > angleTol || abs(pitchDeg) > angleTol {
            if abs(yawDeg) >= abs(pitchDeg) {
                let panRight = yawDeg > 0
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = panRight ? "Turn slightly right" : "Turn slightly left"
                    detail = "Position is locked — aim to match the ghost overlay"
                    spoken = panRight ? "Turn slightly right." : "Turn slightly left."
                case .chinese:
                    headline = panRight ? "镜头稍微往右转" : "镜头稍微往左转"
                    detail = "站位已锁定 — 转动镜头对准参考图"
                    spoken = panRight ? "镜头稍微往右移。" : "镜头稍微往左移。"
                case .french:
                    headline = panRight ? "Tournez légèrement à droite" : "Tournez légèrement à gauche"
                    detail = "Position verrouillée — alignez sur le calque"
                    spoken = panRight ? "Visez légèrement à droite." : "Visez légèrement à gauche."
                case .singlish:
                    headline = panRight ? "Aim a bit right lah" : "Aim a bit left lah"
                    detail = "Spot locked — turn phone to match ghost outline"
                    spoken = panRight ? "Aim a bit more right lah." : "Aim a bit more left lah."
                }
                cue = GuidanceCue(
                    direction: panRight ? .panRight : .panLeft,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .arkit
                )
            } else {
                let tiltUp = pitchDeg > 0
                let (headline, detail, spoken): (String, String, String)
                switch language {
                case .americanEnglish:
                    headline = tiltUp ? "Tilt slightly up" : "Tilt slightly down"
                    detail = "Position is locked — tilt to match the ghost overlay"
                    spoken = tiltUp ? "Tilt slightly up." : "Tilt slightly down."
                case .chinese:
                    headline = tiltUp ? "镜头稍微往上抬" : "镜头稍微往下压"
                    detail = "站位已锁定 — 俯仰镜头对准参考图"
                    spoken = tiltUp ? "镜头稍微往上抬。" : "镜头稍微往下压。"
                case .french:
                    headline = tiltUp ? "Inclinez légèrement vers le haut" : "Inclinez légèrement vers le bas"
                    detail = "Position verrouillée — inclinez sur le calque"
                    spoken = tiltUp ? "Inclinez légèrement vers le haut." : "Inclinez légèrement vers le bas."
                case .singlish:
                    headline = tiltUp ? "Tilt up a bit lah" : "Tilt down a bit lah"
                    detail = "Spot locked — tilt phone to match ghost outline"
                    spoken = tiltUp ? "Tilt up a bit lah." : "Tilt down a bit lah."
                }
                cue = GuidanceCue(
                    direction: tiltUp ? .tiltUp : .tiltDown,
                    headline: headline,
                    detail: detail,
                    spokenPhrase: spoken,
                    isAligned: false,
                    source: .arkit
                )
            }
        } else if abs(rollDeg) > rollTol {
            let rollRight = rollDeg > 0
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = rollRight ? "Level phone slightly right" : "Level phone slightly left"
                detail = "Position and aim are locked — level the horizon to match reference"
                spoken = rollRight ? "Tilt phone level to the right." : "Tilt phone level to the left."
            case .chinese:
                headline = rollRight ? "手机稍微向右回正" : "手机稍微向左回正"
                detail = "机位与方向已锁定 — 请将画面水平回正"
                spoken = rollRight ? "手机稍微向右回正。" : "手机稍微向左回正。"
            case .french:
                headline = rollRight ? "Redressez légèrement à droite" : "Redressez légèrement à gauche"
                detail = "Position verrouillée — mettez l'horizon de niveau"
                spoken = rollRight ? "Redressez légèrement à droite." : "Redressez légèrement à gauche."
            case .singlish:
                headline = rollRight ? "Level phone right a bit lah" : "Level phone left a bit lah"
                detail = "Spot locked — straighten the phone to match ghost outline"
                spoken = rollRight ? "Straighten phone right a bit lah." : "Straighten phone left a bit lah."
            }
            cue = GuidanceCue(
                direction: rollRight ? .rollRight : .rollLeft,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
                isAligned: false,
                source: .arkit
            )
        } else {
            let (headline, detail, spoken): (String, String, String)
            switch language {
            case .americanEnglish:
                headline = "Hold there — locked on!"
                detail = "Exact viewpoint recovered. Tap shutter to take the photo."
                spoken = "Hold there. Take the photo."
            case .chinese:
                headline = "保持不动 — 机位已锁定！"
                detail = "已还原参考机位，点击快门即可拍摄。"
                spoken = "保持不动，可以拍了。"
            case .french:
                headline = "Ne bougez plus — verrouillé !"
                detail = "Angle exact retrouvé. Appuyez pour prendre la photo."
                spoken = "Ne bougez plus. Prenez la photo."
            case .singlish:
                headline = "Steady lah — locked on!"
                detail = "Exact spot matched already. Press shutter now!"
                spoken = "Steady lah, hold there! Can snap already."
            }
            cue = GuidanceCue(
                direction: .holdThere,
                headline: headline,
                detail: detail,
                spokenPhrase: spoken,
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
            rollErrorDegrees: rollDeg,
            cue: cue
        )
    }
}
