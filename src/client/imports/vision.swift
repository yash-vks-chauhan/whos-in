// Invoked locally with a single image path. Only recognized lines go to stdout.
import Foundation
import Vision
import ImageIO

struct Line: Encodable {
    var text: String
    var confidence: Float
    var cropped: Bool
}
guard CommandLine.arguments.count == 2,
      let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, nil),
      CGImageSourceGetCount(source) == 1,
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= 32_000_000 / height,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(1) }
let orientation = CGImagePropertyOrientation(rawValue: info[kCGImagePropertyOrientation] as? UInt32 ?? 1) ?? .up
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
if #available(macOS 13, *) { request.automaticallyDetectsLanguage = true }

do {
    try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
    let regions = (request.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY }
    let lines = regions.map { region in
        let box = region.boundingBox
        let hit = region.topCandidates(1).first
        return Line(text: hit?.string ?? "", confidence: hit?.confidence ?? 0,
                    cropped: box.minX < 0.01 || box.minY < 0.01 || box.maxX > 0.99 || box.maxY > 0.99)
    }
    FileHandle.standardOutput.write(try JSONEncoder().encode(lines))
} catch { exit(1) }
