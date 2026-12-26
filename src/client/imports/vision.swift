// Invoked locally with an image path and an optional --fast retry.
import Foundation
import Vision
import ImageIO
import CoreML

struct Line: Encodable {
    var text: String
    var confidence: Float
    var cropped: Bool
}
let fast = CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "--fast"
guard CommandLine.arguments.count == 2 || fast else { exit(1) }
let input = CommandLine.arguments[1]
let sourceRef = input == "-" ? CGImageSourceCreateWithData(FileHandle.standardInput.readDataToEndOfFile() as CFData, nil)
    : CGImageSourceCreateWithURL(URL(fileURLWithPath: input) as CFURL, nil)
guard let source = sourceRef,
      CGImageSourceGetCount(source) == 1,
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= 32_000_000 / height,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(1) }
let orientation = CGImagePropertyOrientation(rawValue: info[kCGImagePropertyOrientation] as? UInt32 ?? 1) ?? .up
let request = VNRecognizeTextRequest()
request.recognitionLevel = fast ? .fast : .accurate
request.usesLanguageCorrection = false
if #available(macOS 13, *), !fast { request.automaticallyDetectsLanguage = true }

do {
    // The linked local model can be using the accelerator. For a single
    // screenshot prefer an available CPU on each supported Vision stage.
    if #available(macOS 14, *) {
        for (stage, devices) in try request.supportedComputeStageDevices {
            for device in devices {
                if case .cpu = device {
                    request.setComputeDevice(device, for: stage)
                    break
                }
            }
        }
    } else {
        request.usesCPUOnly = true
    }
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
