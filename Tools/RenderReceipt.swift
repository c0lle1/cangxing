import AppKit
let size=NSSize(width:1200,height:720)
let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1200,pixelsHigh:720,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
NSGraphicsContext.saveGraphicsState();NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:rep)
NSColor.white.setFill();NSRect(origin:.zero,size:size).fill()
let rows=[("付款明细 / RECEIPT", CGFloat(610)),("商品金额 CNY 200.00",CGFloat(470)),("优惠 CNY 20.00",CGFloat(350)),("实付款 CNY 180.00",CGFloat(230)),("2026-10-27 12:00",CGFloat(90))]
for (text,y) in rows { (text as NSString).draw(at:NSPoint(x:70,y:y),withAttributes:[.font:NSFont.systemFont(ofSize:52),.foregroundColor:NSColor.black]) }
NSGraphicsContext.restoreGraphicsState()
try rep.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
