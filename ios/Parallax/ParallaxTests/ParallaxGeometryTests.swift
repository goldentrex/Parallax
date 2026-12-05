import XCTest
import simd
@testable import Parallax

final class ParallaxGeometryTests: XCTestCase {

    /// Prompt 3 synthetic fixture:
    /// Z_near = 0.60 m, Z_far = 1.20 m, d = -0.30 m, q = 1.50
    /// => S_near = 1.00, S_far = 1.20
    /// Must recover forward correction of 0.30 m (d = -0.30) and ~0.67x restore zoom.
    func testCalibratedSyntheticFixture() throws {
        let result = ParallaxGeometry.solveCalibratedPinhole(
            sNear: 1.00,
            sFar: 1.20,
            zNear: 0.60,
            zFar: 1.20
        )

        switch result {
        case .success(let estimate):
            XCTAssertEqual(estimate.forwardDisplacementMeters, -0.30, accuracy: 0.005)
            XCTAssertEqual(estimate.effectiveZoomRatio, 1.50, accuracy: 0.01)
            XCTAssertEqual(estimate.restoreZoomFactor, 1.0 / 1.50, accuracy: 0.01)
        case .failure(let err):
            XCTFail("Expected calibrated success, got failure: \(err.message)")
        }
    }

    func testBackUpAndZoomInCuesMoveCloser() {
        let near = LandmarkCorrespondence(
            label: "wooden chair",
            referenceBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 700, xmax: 400),
            trialBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 700, xmax: 400) // S_near = 1.00
        )
        let far = LandmarkCorrespondence(
            label: "window frame",
            referenceBox: NormalizedBox(ymin: 100, xmin: 400, ymax: 300, xmax: 600),
            trialBox: NormalizedBox(ymin: 80, xmin: 380, ymax: 320, xmax: 620) // S_far = 1.20
        )

        let analysis = ParallaxGeometry.analyze(
            near: near,
            far: far,
            calibration: CalibrationConfig(enabled: true, nearDepthMeters: 0.60, farDepthMeters: 1.20)
        )

        XCTAssertNotNil(analysis)
        XCTAssertEqual(analysis?.cue.direction, .moveCloser)
        XCTAssertEqual(analysis?.cue.source, .calibrated)
        XCTAssertEqual(analysis?.calibrated?.forwardDisplacementMeters ?? 0, -0.30, accuracy: 0.01)
    }

    func testSamePositionZoomInCuesZoomOut() {
        let near = LandmarkCorrespondence(
            label: "coffee mug",
            referenceBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 600, xmax: 300),
            trialBox: NormalizedBox(ymin: 485, xmin: 185, ymax: 615, xmax: 315) // S = 1.30
        )
        let far = LandmarkCorrespondence(
            label: "bookshelf",
            referenceBox: NormalizedBox(ymin: 100, xmin: 400, ymax: 200, xmax: 500),
            trialBox: NormalizedBox(ymin: 85, xmin: 385, ymax: 215, xmax: 515) // S = 1.30
        )

        let analysis = ParallaxGeometry.analyze(near: near, far: far)
        XCTAssertEqual(analysis?.cue.direction, .zoomOut)
    }

    func testNearEqualDepthsRejectedForCalibration() {
        let result = ParallaxGeometry.solveCalibratedPinhole(
            sNear: 1.00,
            sFar: 1.15,
            zNear: 1.00,
            zFar: 1.05
        )
        if case .success = result {
            XCTFail("Near-equal depths should be rejected")
        }
    }

    func testNearlyIdenticalShotReturnsHoldThere() {
        let near = LandmarkCorrespondence(
            label: "lamp",
            referenceBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 700, xmax: 350),
            trialBox: NormalizedBox(ymin: 502, xmin: 199, ymax: 703, xmax: 351)
        )
        let far = LandmarkCorrespondence(
            label: "doorway",
            referenceBox: NormalizedBox(ymin: 150, xmin: 500, ymax: 450, xmax: 700),
            trialBox: NormalizedBox(ymin: 149, xmin: 502, ymax: 451, xmax: 701)
        )

        let analysis = ParallaxGeometry.analyze(near: near, far: far)
        XCTAssertEqual(analysis?.cue.direction, .holdThere)
        XCTAssertTrue(analysis?.cue.isAligned ?? false)
    }

    func testARKitMoveCloserSignConvention() {
        // Reference is at world origin (0, 0, 0), looking down -Z.
        // Current camera stepped 0.40 m backward to world (0, 0, +0.40).
        // View matrix (T_cam_from_world) translates world points by (0, 0, -0.40).
        let refView = matrix_identity_float4x4
        var curView = matrix_identity_float4x4
        curView.columns.3 = SIMD4<Float>(0, 0, -0.40, 1)

        let delta = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0, 0, 0),
            referencePortraitViewMatrix: refView,
            currentPortraitViewMatrix: curView
        )

        // Reference is 0.40 m in front of current camera => forwardMeters = +0.40 => .moveCloser
        XCTAssertEqual(delta.forwardMeters, 0.40, accuracy: 0.001)
        XCTAssertEqual(delta.cue.direction, .moveCloser)
    }

    func testARKitStepRightSignConvention() {
        // Reference is at world (+0.30, 0, 0). Current camera is at origin looking down -Z.
        let identity = matrix_identity_float4x4
        let delta = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0.30, 0, 0),
            referencePortraitViewMatrix: identity,
            currentPortraitViewMatrix: identity
        )

        XCTAssertEqual(delta.rightMeters, 0.30, accuracy: 0.001)
        XCTAssertEqual(delta.cue.direction, .stepRight)
    }

    func testLocalizedGuidanceForAllFourLanguages() {
        let near = LandmarkCorrespondence(
            label: "lamp",
            referenceBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 700, xmax: 350),
            trialBox: NormalizedBox(ymin: 502, xmin: 199, ymax: 703, xmax: 351)
        )
        let far = LandmarkCorrespondence(
            label: "doorway",
            referenceBox: NormalizedBox(ymin: 150, xmin: 500, ymax: 450, xmax: 700),
            trialBox: NormalizedBox(ymin: 149, xmin: 502, ymax: 451, xmax: 701)
        )

        let en = ParallaxGeometry.analyze(near: near, far: far, language: .americanEnglish)
        let zh = ParallaxGeometry.analyze(near: near, far: far, language: .chinese)
        let fr = ParallaxGeometry.analyze(near: near, far: far, language: .french)
        let sg = ParallaxGeometry.analyze(near: near, far: far, language: .singlish)

        XCTAssertEqual(en?.cue.headline, "Hold there — framing matches!")
        XCTAssertTrue(zh?.cue.headline.contains("保持不动") ?? false)
        XCTAssertTrue(fr?.cue.headline.contains("Ne bougez plus") ?? false)
        XCTAssertTrue(sg?.cue.headline.contains("Steady lah") ?? false)

        // Verify ARKit live cues also localize
        let refView = matrix_identity_float4x4
        var curView = matrix_identity_float4x4
        curView.columns.3 = SIMD4<Float>(0, 0, -0.40, 1)

        let arZh = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0, 0, 0),
            referencePortraitViewMatrix: refView,
            currentPortraitViewMatrix: curView,
            language: .chinese
        )
        let arFr = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0, 0, 0),
            referencePortraitViewMatrix: refView,
            currentPortraitViewMatrix: curView,
            language: .french
        )
        let arSg = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0, 0, 0),
            referencePortraitViewMatrix: refView,
            currentPortraitViewMatrix: curView,
            language: .singlish
        )

        XCTAssertTrue(arZh.cue.headline.contains("往前走"))
        XCTAssertTrue(arFr.cue.headline.contains("Avancez"))
        XCTAssertTrue(arSg.cue.headline.contains("lah"))
    }

    func testOppositeAnchorShiftDoesNotReturnHoldThere() {
        let near = LandmarkCorrespondence(
            label: "lamp",
            referenceBox: NormalizedBox(ymin: 500, xmin: 200, ymax: 700, xmax: 350),
            trialBox: NormalizedBox(ymin: 500, xmin: 320, ymax: 700, xmax: 470) // +120 X
        )
        let far = LandmarkCorrespondence(
            label: "doorway",
            referenceBox: NormalizedBox(ymin: 150, xmin: 500, ymax: 450, xmax: 700),
            trialBox: NormalizedBox(ymin: 150, xmin: 380, ymax: 450, xmax: 580) // -120 X
        )

        let analysis = ParallaxGeometry.analyze(near: near, far: far)
        XCTAssertNotNil(analysis)
        XCTAssertFalse(analysis?.cue.isAligned ?? true)
        XCTAssertEqual(analysis?.cue.direction, .unclear)
    }

    func testARKitRollMisalignmentBlocksHoldThere() {
        // Same position and optical axis (-Z), but rolled 18 degrees around Z
        let refView = matrix_identity_float4x4
        let angle: Float = 18.0 * .pi / 180.0
        let c = cos(angle)
        let s = sin(angle)
        let curView = simd_float4x4(columns: (
            SIMD4<Float>(c, s, 0, 0),
            SIMD4<Float>(-s, c, 0, 0),
            SIMD4<Float>(0, 0, 1, 0),
            SIMD4<Float>(0, 0, 0, 1)
        ))

        let delta = ParallaxGeometry.arPoseDelta(
            referenceWorldPosition: SIMD3<Float>(0, 0, 0),
            referencePortraitViewMatrix: refView,
            currentPortraitViewMatrix: curView
        )

        XCTAssertFalse(delta.cue.isAligned)
        XCTAssertTrue(delta.cue.direction == .rollLeft || delta.cue.direction == .rollRight)
        XCTAssertGreaterThan(abs(delta.rollErrorDegrees), 15.0)
    }
}
