import Foundation
import ScreenCaptureKit
import ImageIO
import CoreGraphics
import UniformTypeIdentifiers

// Enumerate metadata only. Never take a display screenshot.
let browsers: Set<String> = ["com.google.Chrome","com.google.Chrome.canary","com.google.Chrome.beta","org.chromium.Chromium","com.apple.Safari","com.microsoft.edgemac","com.brave.Browser","org.mozilla.firefox","company.thebrowser.Browser","com.vivaldi.Vivaldi"]
// Chrome's installed Meet app can show just "Google Meet" or the event name.
let meetAppID = "com.google.Chrome.app.kjgfgldnnfoeklkmfkjfagphfepbbdan"
func matchesMeet(_ bundleID: String, _ title: String) -> Bool {
    if bundleID == meetAppID { return !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    guard browsers.contains(bundleID) || bundleID.hasPrefix("com.google.Chrome.app.") else { return false }
    return title.range(of: #"^(?:\(\d+\) )?(?:Google )?Meet\s+[-–—·|:]\s+\S"#, options: .regularExpression) != nil
}
func windowName(_ w: SCWindow) -> String {
    let title = w.title ?? "Meet"
    guard w.owningApplication?.bundleIdentifier == meetAppID else { return title }
    return title == "Google Meet" ? "Google Meet (app)" : "Google Meet (app) · " + title
}
func eligible(_ w: SCWindow) -> Bool {
    guard let app = w.owningApplication, let title = w.title,
          w.windowLayer == 0, w.isOnScreen, w.frame.width > 360, w.frame.height > 240 else { return false }
    return matchesMeet(app.bundleIdentifier, title)
}
func candidates() async throws -> [SCWindow] {
    try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true).windows.filter(eligible)
}
// Chrome toggles audio badges while the same call is open. Keep the
// process, window ID and exact call code bound, including for existing keys.
func stableKey(_ value: String) -> String {
    value.replacingOccurrences(
        of: #"^([0-9]+:[0-9]+:(?:(?:Google )?Meet\s+[-–—·|:]\s+[a-z]{3}-[a-z]{4}-[a-z]{3}|Google Meet))\s+[🔊🔇🔉🔈]\uFE0F?\s*$"#,
        with: "$1", options: .regularExpression)
}
func identity(_ w: SCWindow) -> String {
    stableKey("\(w.owningApplication?.processID ?? 0):\(w.windowID):\(w.title ?? "")")
}
func fail(_ code:Int32) -> Never { exit(code) }
func perform() async throws {
    guard CGPreflightScreenCaptureAccess() else { fail(12) }
    let windows = try await candidates()
    if CommandLine.arguments.count == 1 {
        let results = windows.map { ["key":identity($0),"name":windowName($0)] }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:results))
        return
    }
    let key = stableKey(CommandLine.arguments[1])
    guard let w = windows.first(where:{identity($0)==key}) else { fail(13) }
    let filter = SCContentFilter(desktopIndependentWindow:w)
    let config = SCStreamConfiguration()
    config.showsCursor = false
    config.ignoreShadowsSingleWindow = true
    let scale = min(1440/w.frame.width, 1000/w.frame.height, 2.0)
    config.width = Int(w.frame.width * scale)
    config.height = Int(w.frame.height * scale)
    let image = try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:config)
    guard try await candidates().contains(where:{identity($0)==key}) else { fail(13) }
    let data = NSMutableData()
    guard let dst = CGImageDestinationCreateWithData(data,UTType.jpeg.identifier as CFString,1,nil) else { fail(14) }
    CGImageDestinationAddImage(dst,image,[kCGImageDestinationLossyCompressionQuality:0.82] as CFDictionary)
    guard CGImageDestinationFinalize(dst) else { fail(14) }
    FileHandle.standardOutput.write(data as Data)
}
// Initialize the WindowServer connection on the main thread before
// ScreenCaptureKit builds a desktop-independent window filter on macOS 27.
guard CGMainDisplayID() != kCGNullDirectDisplay else { fail(14) }
Task {
    do { try await perform(); exit(0) } catch { fail(14) }
}
dispatchMain()
