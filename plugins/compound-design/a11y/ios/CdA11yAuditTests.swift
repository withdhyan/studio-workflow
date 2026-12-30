// cd-a11y-template: xcui v1
// compound-design accessibility audit for a native iOS surface (Xcode 15+, iOS 17+ simulator).
//
// Add this file to the app's UI test target. For each atlas row it launches the app with that row's invented launch
// arguments (the profile's ios.launch_arg_sets), runs XCUIApplication.performAccessibilityAudit(), and records every
// issue instead of failing on the first. It writes, at capture time (simulator processes can write host paths):
//   $CD_A11Y_OUT/xcui.json     cd_a11y v1 rows, the same shape the Flutter harness writes (a11y.native: xcui)
//   $CD_A11Y_OUT/device.json   the "xcui-audit" device check, merged (a11y.native: flutter lists it as pending-device)
// Inputs, through the scheme's test environment (TEST_RUNNER_ prefix when run by xcodebuild):
//   CD_A11Y_OUT    the results folder (the profile's a11y.results)
//   CD_A11Y_ROWS   JSON: {"<screen>--<state>": ["-launch", "args"], ...}, built from launch_arg_sets by the caller
//   CD_A11Y_REV    optional git HEAD sha (pass `git rev-parse HEAD` from the host; simulator has no git)
// Never run it against a live backend: the rows' launch arguments are the invented-data sets only.
import XCTest

final class CdA11yAuditTests: XCTestCase {
    private static let modality: [XCUIAccessibilityAuditType: String] = [
        .contrast: "contrast",
        .elementDetection: "labels",
        .hitRegion: "targets",
        .sufficientElementDescription: "labels",
        .dynamicType: "textscale",
        .textClipped: "textscale",
        .trait: "labels",
    ]

    func testAuditEveryRow() throws {
        let env = ProcessInfo.processInfo.environment
        guard let out = env["CD_A11Y_OUT"], let rowsJSON = env["CD_A11Y_ROWS"],
              let data = rowsJSON.data(using: .utf8),
              let rows = try JSONSerialization.jsonObject(with: data) as? [String: [String]] else {
            throw XCTSkip("CD_A11Y_OUT and CD_A11Y_ROWS are not set")
        }
        var results: [String: [String: Any]] = [:]
        var all: [[String: Any]] = []
        for (row, args) in rows.sorted(by: { $0.key < $1.key }) {
            let app = XCUIApplication()
            app.launchArguments = args
            app.launch()
            var byModality: [String: [[String: Any]]] = [:]
            try app.performAccessibilityAudit(for: .all) { issue in
                let m = Self.modality[issue.auditType] ?? "labels"
                let v: [String: Any] = [
                    "device": UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone",
                    "rule": "xcui-\(issue.auditType.rawValue)",
                    "severity": m == "contrast" || m == "targets" ? 3 : 2,
                    "detail": "\(issue.compactDescription) \(issue.element?.label ?? "")",
                ]
                byModality[m, default: []].append(v)
                all.append(["row": row].merging(v) { a, _ in a })
                return true // recorded, not thrown: every issue on the screen is collected
            }
            var r: [String: Any] = [:]
            for m in ["labels", "targets", "contrast", "textscale"] {
                let v = byModality[m] ?? []
                r[m] = ["status": v.isEmpty ? "pass" : "fail", "devices": ["simulator"], "violations": v]
            }
            for m in ["keyboard", "motion"] {
                r[m] = ["status": "n/a", "reason": "performAccessibilityAudit does not test \(m)"]
            }
            results[row] = r
            app.terminate()
        }
        let fm = FileManager.default
        try fm.createDirectory(atPath: out, withIntermediateDirectories: true)
        let stamp = ISO8601DateFormatter().string(from: Date())
        let rev = env["CD_A11Y_REV"].flatMap { $0.isEmpty ? nil : $0 }
        let doc: [String: Any] = ["cd_a11y": 1, "template": "xcui v1", "tool": "xcui", "rev": rev ?? NSNull(), "generated_at": stamp, "rows": results]
        try JSONSerialization.data(withJSONObject: doc, options: [.prettyPrinted, .sortedKeys])
            .write(to: URL(fileURLWithPath: out).appendingPathComponent("xcui.json"))
        let devicePath = URL(fileURLWithPath: out).appendingPathComponent("device.json")
        var device = (try? JSONSerialization.jsonObject(with: Data(contentsOf: devicePath))) as? [String: Any] ?? [:]
        var checks = device["checks"] as? [String: Any] ?? [:]
        checks["xcui-audit"] = ["status": all.isEmpty ? "pass" : "fail", "generated_at": stamp, "violations": all]
        device["checks"] = checks
        try JSONSerialization.data(withJSONObject: device, options: [.prettyPrinted, .sortedKeys]).write(to: devicePath)
    }
}
