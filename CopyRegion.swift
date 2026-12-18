import Foundation
import CoreGraphics
import ImageIO
import Vision

enum RegionError: Error { case invalidImage, invalidBox, encodeFailed }

func decode(_ bytes: Data) throws -> CGImage {
    guard let src = CGImageSourceCreateWithData(bytes as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(src, 0, nil),
          image.width * image.height <= 32_000_000 else { throw RegionError.invalidImage }
    return image
}

struct Line: Encodable {
    let text: String
    let x, y, w, h: Double
}

func detect(_ image: CGImage) throws -> Data {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans","en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let lines = (request.results ?? []).compactMap { item -> Line? in
        let box = item.boundingBox
        guard let text = item.topCandidates(1).first?.string, box.height > 0.012 else {return nil}
        // Vision 原点在左下方，预览和像素缓冲区都用左上方。
        return Line(text: text, x: box.minX, y: 1 - box.maxY, w: box.width, h: box.height)
    }
    return try JSONEncoder().encode(lines)
}

func png(_ context: CGContext) throws -> Data {
    let output = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(output, "public.png" as CFString, 1, nil),
          let image = context.makeImage() else {throw RegionError.encodeFailed}
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else {throw RegionError.encodeFailed}
    return output as Data
}

func process() throws -> Data {
    let args = CommandLine.arguments
    let base = try decode(Data(contentsOf: URL(fileURLWithPath: args[2])))
    if args[1] == "detect" {return try detect(base)}
    let coords = args.dropFirst(3).compactMap {Double($0)}
    guard coords.count == 4, coords.allSatisfy({ $0.isFinite && $0 >= 0 && $0 <= 1 }) else {throw RegionError.invalidBox}
    let w = base.width, h = base.height
    let left = Int(coords[0] * Double(w)), top = Int(coords[1] * Double(h))
    let right = min(w,Int(ceil((coords[0]+coords[2])*Double(w))))
    let bottom = min(h,Int(ceil((coords[1]+coords[3])*Double(h))))
    guard right > left, bottom > top else { throw RegionError.invalidBox }
    let area = CGRect(x: 0,y: 0,width: w,height: h)
    let color = base.colorSpace?.model == .rgb ? base.colorSpace! : CGColorSpaceCreateDeviceRGB()
    func canvas() throws -> CGContext {
        guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w*4,
            space: color, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw RegionError.invalidImage }
        return c
    }
    let result = try canvas()
    if args[1] == "mask" {
        result.setFillColor(red: 0,green: 0,blue: 0,alpha: 1)
        result.fill(area)
        result.clear(CGRect(x:left,y:h-bottom,width:right-left,height:bottom-top))
        return try png(result)
    }
    guard args[1] == "merge" else {throw RegionError.invalidBox}
    let edit = try decode(FileHandle.standardInput.readDataToEndOfFile())
    guard abs(Double(edit.width)/Double(edit.height)-Double(w)/Double(h)) < 0.025 else {throw RegionError.invalidImage}
    result.draw(base,in:area)
    let overlay = try canvas()
    overlay.interpolationQuality = .high
    overlay.draw(edit,in:area)
    let dst = result.data!.assumingMemoryBound(to: UInt8.self)
    let src = overlay.data!.assumingMemoryBound(to: UInt8.self)
    // 只混合框内像素，边界向内羽化，框外始终来自用户选择的那一版。
    let edge = max(1,min(min(w,h)/240,(bottom-top)/8))
    for y in top..<bottom {
        for x in left..<right {
            let a = min(edge,x-left+1,right-x,y-top+1,bottom-y)
            let offset = (y*w+x)*4
            for i in offset..<(offset+4) {
                dst[i] = UInt8((Int(src[i])*a + Int(dst[i])*(edge-a))/edge)
            }
        }
    }
    return try png(result)
}
do {
    FileHandle.standardOutput.write(try process())
} catch {
    FileHandle.standardError.write(Data(String(describing:error).utf8))
    exit(1)
}
