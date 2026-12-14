import AppKit

let destination = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> NSColor { NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a) }
let sizes = [(16, "icon_16x16.png"), (32, "icon_16x16@2x.png"), (32,"icon_32x32.png"), (64,"icon_32x32@2x.png"), (128,"icon_128x128.png"), (256,"icon_128x128@2x.png"), (256,"icon_256x256.png"), (512,"icon_256x256@2x.png"), (512,"icon_512x512.png"), (1024,"icon_512x512@2x.png")]
for (size, name) in sizes {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let context = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = context
    context.cgContext.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
    let frame = NSBezierPath(roundedRect: NSRect(x: 64, y: 72, width: 896, height: 896), xRadius: 202, yRadius: 202)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow(); shadow.shadowColor = NSColor.black.withAlphaComponent(0.18); shadow.shadowBlurRadius = 30; shadow.shadowOffset = NSSize(width: 0, height: -14); shadow.set()
    color(125, 98, 154).setFill(); frame.fill(); NSGraphicsContext.restoreGraphicsState()
    NSGradient(starting: color(158, 133, 188), ending: color(106, 78, 133))!.draw(in: frame, angle: -65)
    NSGraphicsContext.saveGraphicsState(); frame.addClip()
    let glow = NSBezierPath(ovalIn: NSRect(x: 490, y: 580, width: 650, height: 650)); color(229,210,244,0.11).setFill(); glow.fill()
    let orbit = NSBezierPath(ovalIn: NSRect(x: 175, y: 205, width: 676, height: 620)); color(236,220,245,0.2).setStroke(); orbit.lineWidth = 2.5; orbit.stroke()
    NSGraphicsContext.restoreGraphicsState()
    func sparkle(x: CGFloat, y: CGFloat, radius: CGFloat, fill: NSColor) {
        let p = NSBezierPath()
        p.move(to: NSPoint(x:x,y:y+radius))
        p.curve(to:NSPoint(x:x+radius,y:y),controlPoint1:NSPoint(x:x+radius*0.13,y:y+radius*0.23),controlPoint2:NSPoint(x:x+radius*0.23,y:y+radius*0.13))
        p.curve(to:NSPoint(x:x,y:y-radius),controlPoint1:NSPoint(x:x+radius*0.23,y:y-radius*0.13),controlPoint2:NSPoint(x:x+radius*0.13,y:y-radius*0.23))
        p.curve(to:NSPoint(x:x-radius,y:y),controlPoint1:NSPoint(x:x-radius*0.13,y:y-radius*0.23),controlPoint2:NSPoint(x:x-radius*0.23,y:y-radius*0.13))
        p.curve(to:NSPoint(x:x,y:y+radius),controlPoint1:NSPoint(x:x-radius*0.23,y:y+radius*0.13),controlPoint2:NSPoint(x:x-radius*0.13,y:y+radius*0.23)); p.close()
        fill.setFill(); p.fill()
    }
    NSGraphicsContext.saveGraphicsState()
    let sparkleShadow = NSShadow(); sparkleShadow.shadowColor = color(53,29,77,0.25); sparkleShadow.shadowBlurRadius = 22; sparkleShadow.shadowOffset = NSSize(width:0,height:-9); sparkleShadow.set()
    sparkle(x:512,y:520,radius:283,fill:color(255,246,225)); NSGraphicsContext.restoreGraphicsState()
    sparkle(x:762,y:755,radius:48,fill:color(243,222,173))
    sparkle(x:270,y:279,radius:30,fill:color(237,219,246,0.85))
    let dot=NSBezierPath(ovalIn:NSRect(x:774,y:317,width:16,height:16)); color(245,229,201,0.7).setFill(); dot.fill()
    NSGraphicsContext.restoreGraphicsState()
    try rep.representation(using:.png,properties:[:])!.write(to:destination.appendingPathComponent(name))
}
