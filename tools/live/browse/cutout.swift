// Cuts the subject out of a picture and tells how deep each part of it is, with macOS's own recogniser
// and a small depth model, on this computer. It stays running, because loading takes longer than working.
//
// Pictures come off the web, so it runs without a network and may write in one folder only, see
// cutout.mjs. In: a line of JSON, { id, file, folder, at: [x, y] or null }, `at` in parts of the picture.
// It writes <folder>/look-1.jpg, <folder>/1.figure and <folder>/cut.png. Out: a line of JSON for each.
import CoreGraphics
import CoreML
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

struct Tile: Decodable { let file: String?; let color: [Double] }
struct Sheet: Decodable { let name: String; let across: Int; let size: Int; let tiles: [Tile] }
struct Ask: Decodable { let id: String; let file: String; let folder: String; let at: [Double]?; let sheet: Sheet? }
struct Fault: Error { let text: String; init(_ t: String) { text = t } }

/// Corners of the grid that lie inside the subject. Each makes about four triangles.
let CORNERS = 2600.0
let LONGEST_SIDE = 120.0
let TEXTURE = 1024.0
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

struct Picture {
    let image: CGImage
    let w: Int, h: Int
    /// Four floats a pixel, colour not multiplied by alpha.
    var px: [Float]
    var clear = false

    init(_ file: String, longest: Int = 1400) throws {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: longest, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: file) as CFURL, nil),
              let made = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { throw Fault("That picture can't be read.") }
        w = made.width; h = made.height
        guard w >= 16, h >= 16 else { throw Fault("That picture is too small.") }
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        guard let c = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Fault("That picture can't be read.") }
        c.draw(made, in: CGRect(x: 0, y: 0, width: w, height: h))
        px = [Float](repeating: 0, count: w * h * 4)
        var holes = 0
        for i in 0..<w * h {
            let a = Float(bytes[i * 4 + 3])
            if a < 128 { holes += 1 }
            for k in 0..<3 { px[i * 4 + k] = a > 0 ? min(255, Float(bytes[i * 4 + k]) * 255 / a) : 255 }
            px[i * 4 + 3] = a / 255
        }
        clear = holes * 50 > w * h
        image = made
    }
}

final class Cutter {
    let depth: MLModel?
    init(model: String?) {
        guard let model else { depth = nil; return }
        let c = MLModelConfiguration()
        c.computeUnits = .all
        depth = try? MLModel(contentsOf: URL(fileURLWithPath: model), configuration: c)
    }

    /// How much of the subject each pixel is, and how that was found.
    func mask(_ p: Picture, at: [Double]?) -> ([Float], String) {
        if p.clear { return ((0..<p.w * p.h).map { p.px[$0 * 4 + 3] }, "its own") }
        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: p.image)
        if (try? handler.perform([request])) != nil, let seen = request.results?.first, !seen.allInstances.isEmpty {
            var which = seen.allInstances
            // Of several things, the one they point at.
            if let at, at.count == 2, which.count > 1 {
                let b = seen.instanceMask
                CVPixelBufferLockBaseAddress(b, .readOnly)
                let x = min(max(Int(at[0] * Double(CVPixelBufferGetWidth(b))), 0), CVPixelBufferGetWidth(b) - 1), y = min(max(Int(at[1] * Double(CVPixelBufferGetHeight(b))), 0), CVPixelBufferGetHeight(b) - 1)
                let n = Int(CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self)[y * CVPixelBufferGetBytesPerRow(b) + x])
                CVPixelBufferUnlockBaseAddress(b, .readOnly)
                if n > 0 { which = IndexSet(integer: n) }
            }
            if let b = try? seen.generateScaledMaskForImage(forInstances: which, from: handler) {
                CVPixelBufferLockBaseAddress(b, .readOnly)
                defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
                let bw = CVPixelBufferGetWidth(b), bh = CVPixelBufferGetHeight(b), row = CVPixelBufferGetBytesPerRow(b) / 4
                let f = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: Float.self)
                var m = [Float](repeating: 0, count: p.w * p.h)
                for y in 0..<p.h { for x in 0..<p.w { m[y * p.w + x] = f[(y * bh / p.h) * row + x * bw / p.w] } }
                return (m, "found")
            }
        }
        return plain(p) ?? ([Float](repeating: 1, count: p.w * p.h), "all of it")
    }

    /// A drawing on a plain ground has no foreground to a recogniser of photographs: what the edge of the
    /// picture's own colour reaches from outside is the ground.
    func plain(_ p: Picture) -> ([Float], String)? {
        var edge: [Int] = []
        for x in 0..<p.w { edge.append(x); edge.append((p.h - 1) * p.w + x) }
        for y in 0..<p.h { edge.append(y * p.w); edge.append(y * p.w + p.w - 1) }
        var mean: [Float] = [0, 0, 0]
        for i in edge { for k in 0..<3 { mean[k] += p.px[i * 4 + k] / Float(edge.count) } }
        func off(_ i: Int) -> Float { max(abs(p.px[i * 4] - mean[0]), abs(p.px[i * 4 + 1] - mean[1]), abs(p.px[i * 4 + 2] - mean[2])) }
        guard edge.filter({ off($0) < 22 }).count * 10 > edge.count * 8 else { return nil }
        var m = [Float](repeating: 1, count: p.w * p.h)
        var todo = edge.filter { off($0) < 30 }
        for i in todo { m[i] = 0 }
        while let i = todo.popLast() {
            let x = i % p.w, y = i / p.w
            for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && ny >= 0 && nx < p.w && ny < p.h {
                let j = ny * p.w + nx
                if m[j] == 1 && off(j) < 30 { m[j] = 0; todo.append(j) }
            }
        }
        let inside = m.reduce(0, +) / Float(m.count)
        return inside > 0.01 && inside < 0.97 ? (m, "drawn") : nil
    }

    /// The recogniser often opens a gap between two bars only halfway. What a gap reaches that has the plain
    /// background's own colour is background too. It starts at gaps, never at the outline: there a white
    /// thing on a white ground would be eaten away.
    func open(_ m: inout [Float], _ p: Picture) {
        let n = p.w * p.h, whole = CGRect(x: 0, y: 0, width: p.w, height: p.h)
        let tw = max(8, p.w / 8), th = max(8, p.h / 8)
        let ground = fill(p, inner(m.map { 1 - $0 }, p.w, p.h, max(1, max(p.w, p.h) / 300)), whole, tw, th)
        func off(_ i: Int) -> Float {
            let j = (min(i / p.w * th / p.h, th - 1) * tw + min(i % p.w * tw / p.w, tw - 1)) * 3
            return max(abs(p.px[i * 4] - ground[j]), abs(p.px[i * 4 + 1] - ground[j + 1]), abs(p.px[i * 4 + 2] - ground[j + 2]))
        }
        // Plain, or its colour says nothing.
        let clear = stride(from: 0, to: n, by: 7).filter { m[$0] < 0.02 }.map(off).sorted()
        guard clear.count > 200, clear[clear.count * 9 / 10] < 12 else { return }
        let near = max(12, clear[clear.count * 9 / 10] * 2)

        var seen = m.map { $0 >= 0.5 }, gaps: [Int] = []
        for i in 0..<n where !seen[i] {
            var part = [i], at = 0, edge = false
            seen[i] = true
            while at < part.count {
                let x = part[at] % p.w, y = part[at] / p.w
                at += 1
                if x == 0 || y == 0 || x == p.w - 1 || y == p.h - 1 { edge = true }
                for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && ny >= 0 && nx < p.w && ny < p.h && !seen[ny * p.w + nx] {
                    seen[ny * p.w + nx] = true; part.append(ny * p.w + nx)
                }
            }
            if !edge { gaps += part }
        }
        var gone = [Bool](repeating: false, count: n), count = 0
        while let i = gaps.popLast() {
            guard i % p.w > 0 && i % p.w < p.w - 1 && i >= p.w && i < n - p.w else { continue }
            for j in [i - 1, i + 1, i - p.w, i + p.w] where m[j] >= 0.5 && !gone[j] && off(j) < near { gone[j] = true; count += 1; gaps.append(j) }
        }
        guard count * 5 < m.filter({ $0 >= 0.5 }).count * 2 else { return }
        for i in 0..<n where gone[i] { m[i] = 0 }
    }

    /// How near each place of a part of the picture is. Larger is nearer; only the order means anything.
    func depths(_ image: CGImage, _ box: CGRect) -> (w: Int, h: Int, v: [Float])? {
        guard let depth, let part = image.cropping(to: box), let input = depth.modelDescription.inputDescriptionsByName.first,
              let shape = input.value.imageConstraint,
              let value = try? MLFeatureValue(cgImage: part, constraint: shape, options: [.cropAndScale: VNImageCropAndScaleOption.scaleFill.rawValue]),
              let out = try? depth.prediction(from: MLDictionaryFeatureProvider(dictionary: [input.key: value])),
              let name = depth.modelDescription.outputDescriptionsByName.keys.first, let b = out.featureValue(for: name)?.imageBufferValue else { return nil }
        CVPixelBufferLockBaseAddress(b, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
        let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b), row = CVPixelBufferGetBytesPerRow(b)
        var v = [Float](repeating: 0, count: w * h)
        let base = CVPixelBufferGetBaseAddress(b)!
        for y in 0..<h {
            let line = (base + y * row).assumingMemoryBound(to: Float16.self)
            for x in 0..<w { v[y * w + x] = Float(line[x]) }
        }
        return (w, h, v)
    }

    /// The pictures of a model side by side in one, from the top left, each with its colour over it.
    func join(_ s: Sheet, _ ask: Ask) throws -> [String: Any] {
        guard s.across > 0, s.size >= s.across, s.size <= 4096, let c = CGContext(data: nil, width: s.size, height: s.size, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Fault("Its pictures don't fit.") }
        c.interpolationQuality = .high
        let side = s.size / s.across
        for (i, tile) in s.tiles.enumerated() {
            let box = CGRect(x: i % s.across * side, y: s.size - (i / s.across + 1) * side, width: side, height: side)
            c.setFillColor(CGColor(gray: 1, alpha: 1)); c.fill(box)
            if let file = tile.file, !file.contains("/") { c.draw(try Picture(ask.folder + "/" + file, longest: side).image, in: box) }
            guard tile.color.count == 3 else { continue }
            c.setBlendMode(.multiply)
            c.setFillColor(CGColor(colorSpace: sRGB, components: tile.color.map { CGFloat($0) } + [1])!); c.fill(box)
            c.setBlendMode(.normal)
        }
        guard let image = c.makeImage(), let to = CGImageDestinationCreateWithURL(URL(fileURLWithPath: ask.folder + "/" + s.name) as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw Fault("Its pictures can't be joined.") }
        CGImageDestinationAddImage(to, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(to) else { throw Fault("Its pictures can't be joined.") }
        return ["id": ask.id, "ok": true]
    }

    func run(_ ask: Ask) throws -> [String: Any] {
        if let sheet = ask.sheet { return try join(sheet, ask) }
        let t0 = now()
        let p = try Picture(ask.file)
        let t1 = now()
        var (m, how) = mask(p, at: ask.at)
        if how == "found" { open(&m, p) }
        let t2 = now()

        var x0 = p.w, y0 = p.h, x1 = -1, y1 = -1, area = 0.0
        for y in 0..<p.h { for x in 0..<p.w where m[y * p.w + x] > 0.5 { x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y); area += 1 } }
        guard x1 > x0 + 3, y1 > y0 + 3 else { throw Fault("There is nothing in that picture to take out.") }
        let bw = Double(x1 - x0 + 1), bh = Double(y1 - y0 + 1)
        let cell = max(sqrt(area / CORNERS), max(bw, bh) / LONGEST_SIDE)
        // One empty corner on each side closes the outline.
        let gw = Int((bw / cell).rounded(.up)) + 3, gh = Int((bh / cell).rounded(.up)) + 3
        let left = Double(x0) + (bw - Double(gw - 1) * cell) / 2, top = Double(y0) + (bh - Double(gh - 1) * cell) / 2

        func average(_ gx: Int, _ gy: Int) -> Float {
            let cx = left + Double(gx) * cell, cy = top + Double(gy) * cell, r = max(cell / 2, 0.5)
            var sum: Float = 0, n: Float = 0
            for y in Int((cy - r).rounded(.down))...Int((cy + r).rounded(.down)) { for x in Int((cx - r).rounded(.down))...Int((cx + r).rounded(.down)) {
                n += 1
                if x >= 0 && y >= 0 && x < p.w && y < p.h { sum += m[y * p.w + x] }
            } }
            return sum / n
        }
        var grid = [Float](repeating: 0, count: gw * gh)
        for y in 1..<gh - 1 { for x in 1..<gw - 1 { grid[y * gw + x] = average(x, y) } }
        dropCrumbs(&grid, gw, gh)

        // Around the subject as well, because a model judges depth better with something behind it.
        let room = 0.12 * max(bw, bh)
        let around = CGRect(x: left - room, y: top - room, width: Double(gw) * cell + 2 * room, height: Double(gh) * cell + 2 * room).intersection(CGRect(x: 0, y: 0, width: p.w, height: p.h)).integral
        var relief = [Float](repeating: 0.5, count: gw * gh), strength: Float = 0
        if let d = depths(p.image, around) {
            var known = [Bool](repeating: false, count: gw * gh)
            for y in 0..<gh { for x in 0..<gw where grid[y * gw + x] > 0.5 {
                let u = (left + Double(x) * cell - around.minX) / around.width * Double(d.w), v = (top + Double(y) * cell - around.minY) / around.height * Double(d.h)
                relief[y * gw + x] = d.v[min(max(Int(v), 0), d.h - 1) * d.w + min(max(Int(u), 0), d.w - 1)]
                // At the very edge half of it is what lies behind.
                known[y * gw + x] = [(-1, 0), (1, 0), (0, -1), (0, 1)].allSatisfy { grid[(y + $0.1) * gw + x + $0.0] > 0.5 }
            } }
            if !known.contains(true) { known = grid.map { $0 > 0.5 } }
            spread(&relief, &known, gw, gh)
            let inside = (0..<gw * gh).filter { grid[$0] > 0.5 }.map { relief[$0] }.sorted(), all = d.v.sorted()
            let low = inside[inside.count * 2 / 100], high = inside[inside.count * 98 / 100]
            let span = max(all[all.count * 98 / 100] - all[all.count * 2 / 100], 0.0001)
            strength = min(1, max(high - low, 0) / span * 1.15)
            for i in relief.indices { relief[i] = min(max((relief[i] - low) / max(high - low, 0.0001), 0), 1) }
        }
        let t3 = now()

        // What the solid wears: the picture in front, and beside it a soft and smaller one for the back.
        let area2 = CGRect(x: left, y: top, width: Double(gw - 1) * cell, height: Double(gh - 1) * cell)
        let k = min(1, TEXTURE / max(area2.width, area2.height))
        let tw = max(16, Int(area2.width * k) / 8 * 8), th = max(16, Int(area2.height * k) / 8 * 8)
        let filled = fill(p, inner(m, p.w, p.h, max(2, Int(0.0035 * max(bw, bh)))), area2, tw, th)
        let qw = tw / 4, qh = th / 4, gap = 8, aw = tw + gap + qw
        let soft = blur(shrink(filled, tw, th, qw, qh), qw, qh, max(2, max(qw, qh) / 26))
        var atlas = [UInt8](repeating: 255, count: aw * th * 4)
        for y in 0..<th { for x in 0..<aw {
            let from: (Int, [Float]) = x < tw + gap / 2 ? (y * tw + min(x, tw - 1), filled) : (min(y, qh - 1) * qw + max(0, x - tw - gap), soft)
            for c in 0..<3 { atlas[(y * aw + x) * 4 + c] = UInt8(min(max(from.1[from.0 * 3 + c], 0), 255)) }
        } }
        try save(atlas, aw, th, alpha: false, to: ask.folder + "/look-1.jpg")

        var out = Data()
        func put<T>(_ v: T) { withUnsafeBytes(of: v) { out.append(contentsOf: $0) } }
        let name = Array("look-1.jpg".utf8)
        put(UInt32(0x46525842)); put(UInt32(1)); put(UInt32(name.count)); out.append(contentsOf: name)
        while out.count % 4 != 0 { out.append(0) }
        put(UInt32(gw)); put(UInt32(gh)); put(strength)
        let W = Float(aw), H = Float(th)
        for v in [0.5 / W, 0.5 / H, (Float(tw) - 0.5) / W, 1 - 0.5 / H, (Float(tw + gap) + 0.5) / W, 0.5 / H, 1 - 0.5 / W, (Float(qh) - 0.5) / H] { put(Float(v)) }
        out.append(contentsOf: grid.map { UInt8(min(max($0, 0), 1) * 255) })
        out.append(contentsOf: relief.map { UInt8(min(max($0, 0), 1) * 255) })
        try out.write(to: URL(fileURLWithPath: ask.folder + "/1.figure"), options: .atomic)
        let t4 = now()

        let labels = classify(p.image, around)
        let t5 = now()
        // For a model that makes a whole thing of it: the subject alone.
        var cut = [UInt8](repeating: 0, count: tw * th * 4)
        for y in 0..<th { for x in 0..<tw {
            let sx = min(max(Int(area2.minX + (Double(x) + 0.5) / k), 0), p.w - 1), sy = min(max(Int(area2.minY + (Double(y) + 0.5) / k), 0), p.h - 1)
            let a = min(max(m[sy * p.w + sx], 0), 1)
            for c in 0..<3 { cut[(y * tw + x) * 4 + c] = UInt8(min(max(filled[(y * tw + x) * 3 + c] * a, 0), 255)) }
            cut[(y * tw + x) * 4 + 3] = UInt8(a * 255)
        } }
        try save(cut, tw, th, alpha: true, to: ask.folder + "/cut.png")
        return [
            "id": ask.id, "ok": true, "how": how, "labels": labels, "depth": strength > 0, "grid": [gw, gh],
            "subject": [Double(x0) / Double(p.w), Double(y0) / Double(p.h), bw / Double(p.w), bh / Double(p.h)], "picture": [p.w, p.h],
            "ms": ["read": t1 - t0, "mask": t2 - t1, "depth": t3 - t2, "write": t4 - t3, "labels": t5 - t4, "all": now() - t0].mapValues { ($0 * 10).rounded() / 10 },
        ]
    }

    /// The first picture after a start takes seconds, so that is a grey one nobody waits for.
    func warm() {
        guard let c = CGContext(data: nil, width: 640, height: 480, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
        c.setFillColor(CGColor(gray: 0.8, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
        c.setFillColor(CGColor(red: 0.7, green: 0.2, blue: 0.2, alpha: 1)); c.fillEllipse(in: CGRect(x: 200, y: 120, width: 240, height: 240))
        guard let image = c.makeImage() else { return }
        _ = try? VNImageRequestHandler(cgImage: image).perform([VNGenerateForegroundInstanceMaskRequest(), VNClassifyImageRequest()])
        _ = depths(image, CGRect(x: 0, y: 0, width: 640, height: 480))
    }

    /// What it shows, in words from the recogniser's own fixed list.
    func classify(_ image: CGImage, _ box: CGRect) -> [String] {
        guard let part = image.cropping(to: box) else { return [] }
        let request = VNClassifyImageRequest()
        guard (try? VNImageRequestHandler(cgImage: part).perform([request])) != nil else { return [] }
        return (request.results ?? []).filter { $0.confidence > 0.25 }.prefix(8).map { $0.identifier }
    }
}

/// Takes away bits that are less than a fiftieth of the largest.
func dropCrumbs(_ g: inout [Float], _ w: Int, _ h: Int) {
    var of = [Int](repeating: -1, count: g.count), sizes: [Int] = []
    for i in g.indices where g[i] > 0.5 && of[i] < 0 {
        var todo = [i], n = 0
        of[i] = sizes.count
        while let j = todo.popLast() {
            n += 1
            for k in [j - 1, j + 1, j - w, j + w] where k >= 0 && k < g.count && g[k] > 0.5 && of[k] < 0 { of[k] = sizes.count; todo.append(k) }
        }
        sizes.append(n)
    }
    guard let most = sizes.max() else { return }
    for i in g.indices where of[i] >= 0 && sizes[of[i]] * 50 < most { g[i] = 0 }
}

/// Fills in what isn't known from what is known beside it.
func spread(_ v: inout [Float], _ known: inout [Bool], _ w: Int, _ h: Int) {
    var edge = known.indices.filter { known[$0] }
    while !edge.isEmpty {
        var next: [Int: (Float, Float)] = [:]
        for i in edge {
            let x = i % w, y = i / w
            for (nx, ny) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] where nx >= 0 && ny >= 0 && nx < w && ny < h && !known[ny * w + nx] {
                let was = next[ny * w + nx] ?? (0, 0)
                next[ny * w + nx] = (was.0 + v[i], was.1 + 1)
            }
        }
        for (i, s) in next { v[i] = s.0 / s.1; known[i] = true }
        edge = Array(next.keys)
    }
}

/// How much each pixel's colour can be trusted to be the subject's: beside the edge it is half the
/// background's. A thin thing has nothing else, so there it counts a little.
func inner(_ m: [Float], _ w: Int, _ h: Int, _ r: Int) -> [Float] {
    var a = m, b = m
    for (count, length, step, line) in [(h, w, 1, w), (w, h, w, 1)] {
        for i in 0..<count { for j in 0..<length {
            var least: Float = 1
            for k in max(0, j - r)...min(length - 1, j + r) { least = min(least, a[i * line + k * step]) }
            b[i * line + j * step] = least
        } }
        swap(&a, &b)
    }
    for i in a.indices { a[i] = max(min(max((a[i] - 0.7) / 0.25, 0), 1), m[i] > 0.9 ? 0.01 : 0) }
    return a
}

/// A part of the picture, with what isn't the subject taken from the nearest of the subject, so that no
/// line of the background shows where the solid turns away.
func fill(_ p: Picture, _ m: [Float], _ box: CGRect, _ tw: Int, _ th: Int) -> [Float] {
    struct Level { var w: Int, h: Int, v: [Float] }
    var levels = [Level(w: tw, h: th, v: [Float](repeating: 0, count: tw * th * 4))]
    let sx = box.width / Double(tw), sy = box.height / Double(th)
    for y in 0..<th { for x in 0..<tw {
        // Between pixels, or a small picture would show its squares.
        let fx = box.minX + (Double(x) + 0.5) * sx - 0.5, fy = box.minY + (Double(y) + 0.5) * sy - 0.5
        let ix = Int(fx.rounded(.down)), iy = Int(fy.rounded(.down)), ax = Float(fx - Double(ix)), ay = Float(fy - Double(iy))
        var c: SIMD4<Float> = .zero
        for (dx, dy, q) in [(0, 0, (1 - ax) * (1 - ay)), (1, 0, ax * (1 - ay)), (0, 1, (1 - ax) * ay), (1, 1, ax * ay)] {
            let i = min(max(iy + dy, 0), p.h - 1) * p.w + min(max(ix + dx, 0), p.w - 1)
            let a = m[i] * q
            c += SIMD4(p.px[i * 4] * a, p.px[i * 4 + 1] * a, p.px[i * 4 + 2] * a, a)
        }
        for k in 0..<4 { levels[0].v[(y * tw + x) * 4 + k] = c[k] }
    } }
    while levels.last!.w > 1 || levels.last!.h > 1 {
        let a = levels.last!
        var b = Level(w: (a.w + 1) / 2, h: (a.h + 1) / 2, v: [])
        b.v = [Float](repeating: 0, count: b.w * b.h * 4)
        for y in 0..<a.h { for x in 0..<a.w { for k in 0..<4 { b.v[((y / 2) * b.w + x / 2) * 4 + k] += a.v[(y * a.w + x) * 4 + k] } } }
        levels.append(b)
    }
    var up = levels.last!
    for i in 0..<up.w * up.h { let a = max(up.v[i * 4 + 3], 0.0001); for k in 0..<3 { up.v[i * 4 + k] /= a } }
    for l in levels.dropLast().reversed() {
        var here = l
        for y in 0..<l.h { for x in 0..<l.w {
            let i = (y * l.w + x) * 4, a = min(l.v[i + 3], 1)
            let fx = (Float(x) + 0.5) / 2 - 0.5, fy = (Float(y) + 0.5) / 2 - 0.5
            let ix = Int(fx.rounded(.down)), iy = Int(fy.rounded(.down)), ax = fx - Float(ix), ay = fy - Float(iy)
            if a >= 1 { for k in 0..<3 { here.v[i + k] = l.v[i + k] / l.v[i + 3] }; continue }
            var c: SIMD3<Float> = .zero
            for (dx, dy, q) in [(0, 0, (1 - ax) * (1 - ay)), (1, 0, ax * (1 - ay)), (0, 1, (1 - ax) * ay), (1, 1, ax * ay)] {
                let j = (min(max(iy + dy, 0), up.h - 1) * up.w + min(max(ix + dx, 0), up.w - 1)) * 4
                c += SIMD3(up.v[j], up.v[j + 1], up.v[j + 2]) * q
            }
            for k in 0..<3 { here.v[i + k] = (a > 0 ? l.v[i + k] / l.v[i + 3] * a : 0) + c[k] * (1 - a) }
        } }
        up = here
    }
    var out = [Float](repeating: 0, count: tw * th * 3)
    for i in 0..<tw * th { for k in 0..<3 { out[i * 3 + k] = up.v[i * 4 + k] } }
    return out
}

func shrink(_ v: [Float], _ w: Int, _ h: Int, _ nw: Int, _ nh: Int) -> [Float] {
    var out = [Float](repeating: 0, count: nw * nh * 3)
    let n = w / nw
    for y in 0..<nh { for x in 0..<nw { for k in 0..<3 {
        var s: Float = 0
        for dy in 0..<n { for dx in 0..<n { s += v[((y * n + dy) * w + x * n + dx) * 3 + k] } }
        out[(y * nw + x) * 3 + k] = s / Float(n * n)
    } } }
    return out
}

/// Three box blurs each way, which is close to a round one.
func blur(_ v: [Float], _ w: Int, _ h: Int, _ r: Int) -> [Float] {
    var a = v, b = v
    for _ in 0..<3 {
        for (count, length, step, line) in [(h, w, 3, w * 3), (w, h, w * 3, 3)] {
            for i in 0..<count { for k in 0..<3 {
                let base = i * line + k
                var s: Float = 0
                for j in -r...r { s += a[base + min(max(j, 0), length - 1) * step] }
                for j in 0..<length {
                    b[base + j * step] = s / Float(2 * r + 1)
                    s += a[base + min(j + r + 1, length - 1) * step] - a[base + max(j - r, 0) * step]
                }
            } }
            swap(&a, &b)
        }
    }
    return a
}

func save(_ bytes: [UInt8], _ w: Int, _ h: Int, alpha: Bool, to file: String) throws {
    var bytes = bytes
    let info = alpha ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast
    guard let c = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: sRGB, bitmapInfo: info.rawValue), let image = c.makeImage(),
          let to = CGImageDestinationCreateWithURL(URL(fileURLWithPath: file) as CFURL, (alpha ? UTType.png : UTType.jpeg).identifier as CFString, 1, nil) else { throw Fault("The picture could not be written.") }
    CGImageDestinationAddImage(to, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    guard CGImageDestinationFinalize(to) else { throw Fault("The picture could not be written.") }
}

@main struct Cutout {
    static func main() {
        let args = CommandLine.arguments
        // Once: Core ML wants the model translated for this computer.
        if args.count == 4, args[1] == "compile" {
            do {
                let made = try MLModel.compileModel(at: URL(fileURLWithPath: args[2]))
                try? FileManager.default.removeItem(atPath: args[3])
                try FileManager.default.moveItem(at: made, to: URL(fileURLWithPath: args[3]))
                exit(0)
            } catch { FileHandle.standardError.write(Data("\(error)\n".utf8)); exit(1) }
        }
        let cutter = Cutter(model: args.count > 1 ? args[1] : nil)
        func say(_ v: [String: Any]) {
            FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: v) + Data("\n".utf8))
        }
        cutter.warm()
        say(["ready": true, "depth": cutter.depth != nil])
        while let line = readLine() {
            guard let ask = try? JSONDecoder().decode(Ask.self, from: Data(line.utf8)) else { continue }
            autoreleasepool {
                do { say(try cutter.run(ask)) } catch { say(["id": ask.id, "ok": false, "error": (error as? Fault)?.text ?? "That picture could not be cut out."]) }
            }
        }
    }
}
