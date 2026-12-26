// Render timestamped CLI output and untouched Sentry screenshots.
// From the repository root run swift scripts/record.swift, then follow the printed command.
import AppKit
let output = ".runs/movie/"
let evidence = "docs/evidence/"
try FileManager.default.createDirectory(atPath: output, withIntermediateDirectories: true)
struct Event: Decodable { let ms:Int; let line:String }
struct Span: Decodable { let durationMs:Int }
struct Usage: Decodable { let input:Int; let output:Int }
struct Trace: Decodable { let traceId:String; let spans:[Span]; let flushed:Bool }
struct Recording: Decodable { let lines:[Event]; let usage:Usage; let trace:Trace }
let record = try JSONDecoder().decode(Recording.self, from:Data(contentsOf:URL(fileURLWithPath:evidence+"agent-recording.json")))
let agent = record.lines
let trip = try String(contentsOfFile:evidence+"goa.txt",encoding:.utf8).split(separator:"\n").map(String.init)
precondition(agent.count==14 && trip.count==8 && record.trace.spans.count==9 && record.trace.flushed)
let plain=NSColor(white:0.94,alpha:1), dim=NSColor(white:0.74,alpha:1)
let teal=NSColor(srgbRed:0.39,green:0.93,blue:0.8,alpha:1)
let amber=NSColor(srgbRed:1,green:0.72,blue:0.37,alpha:1)
var manifest="ffconcat version 1.0\n", tick=0.0, last=""
func frame(_ seconds:Double,_ title:String,_ subtitle:String,_ draw:()->Void) {
  // Render at the same resolution on a laptop display and a headless Mac.
  let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:3840,pixelsHigh:2160,
    bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,
    bytesPerRow:0,bitsPerPixel:0)!
  let context=NSGraphicsContext(bitmapImageRep:bitmap)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current=context
  context.cgContext.scaleBy(x:2,y:2)
  NSColor(srgbRed:0.052,green:0.065,blue:0.103,alpha:1).setFill()
  NSRect(x:0,y:0,width:1920,height:1080).fill()
  text("WHO’S IN?     /     SENTRY AGENT TRACING CHALLENGE",80,38,24,teal,true)
  text(title,80,86,60,plain)
  text(subtitle,80,984,32,dim)
  draw()
  teal.setFill()
  NSRect(x:0,y:0,width:1920*(tick+seconds)/100,height:8).fill()
  NSGraphicsContext.restoreGraphicsState()
  last="shot"+String(Int((tick*100).rounded()))+".png"
  try! bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:output+last))
  manifest+="file '"+last+"'\nduration "+String(seconds)+"\n"
  tick+=seconds
}
func text(_ message:String,_ x:CGFloat,_ y:CGFloat,_ size:CGFloat,_ color:NSColor,_ mono:Bool=false) {
  let font=mono ? NSFont.monospacedSystemFont(ofSize:size,weight:.medium) : NSFont.systemFont(ofSize:size,weight:.semibold)
  let style:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:color]
  let width=(message as NSString).size(withAttributes:style).width
  precondition(width+x<1900,"Text too wide "+message)
  (message as NSString).draw(at:NSPoint(x:x,y:1080-y-font.ascender+font.descender-5),withAttributes:style)
}
func lines(_ copy:[String],_ start:CGFloat,_ step:CGFloat,_ size:CGFloat,_ color:NSColor=plain,_ x:CGFloat=80) {
  for (i,line) in copy.enumerated(){ text(line,x,start+CGFloat(i)*step,size,color,true) }
}
func capture(_ name:String){
  let img=NSImage(contentsOfFile:evidence+name+".jpg")!
  img.draw(in:NSRect(x:70,y:116,width:1149,height:780))
}
frame(8,"One message. Two bookings.","A fictional group chat from the pottery benchmark.") {
  text("Raj switched days.",80,292,52,teal)
  lines(["“Messed up the dates. Take me off Saturday pottery", " and put me down for Sunday pottery instead.”"],425,88,49)
  text("The agent kept him on both lists.",80,732,58,amber)
}
frame(7,"What should a cancellation change?","The agent proposes a change. The organizer decides what to keep.") {
  lines(["Neha     Friday ko hotel mein kaun rukega?", "Neha     Saturday night hotel stay?", "Aman     Haan, main                 → Friday", "Aman     Haan, main                 → Saturday"],236,88,46)
  text("Aman     Friday nahi, Saturday hi aaunga",80,618,46,amber,true)
  text("Cancel Friday only. Keep Saturday.",80,808,54,teal)
}
// Group events that share a video frame. Keep the final output on screen to read.
let starts = Set(agent.map { $0.ms / 40 }).sorted()
precondition(starts.first == 0 && starts.last! < 275)
for (i, index) in starts.enumerated() {
  let next = i+1 < starts.count ? starts[i+1] : 325
  let rows = agent.filter { $0.ms / 40 <= index }
  frame(Double(next-index)/25, "Watch the agent read the replies",
        "Recorded CLI output at actual speed. The final frame is held for reading.") {
    text("$ node --import tsx scripts/record-agent.ts --allow-cloud",80,175,31,teal,true)
    for (j,event) in rows.enumerated(){
      let stamp=String(format:"%5.3f s",Double(event.ms)/1000.0)
      text(stamp,80,245+CGFloat(j)*49,31,dim,true)
      text(event.line,280,245+CGFloat(j)*49,31,j >= 11 ? teal : plain,true)
    }
  }
}
frame(7,"What did the trace tell us?","This is the run you just saw. No plan changed and no payment was taken.") {
  text("Two calls to Claude. Six tool executions.",80,235,53,teal)
  lines(["First call     \(record.trace.spans[1].durationMs) ms     Ask for evidence",
         "Second call    \(record.trace.spans[4].durationMs) ms     Read the group chat",
         "Full agent     \(record.trace.spans[0].durationMs) ms     Includes the cost preview"],360,88,42)
  text("Usage    \(record.usage.input) input tokens    \(record.usage.output) output tokens",80,715,44,plain,true)
  text("Sentry trace    \(record.trace.traceId)",80,820,33,dim,true)
}
for name in ["pottery-before","pottery-fixed"]{
  let bad=name=="pottery-before"
  frame(bad ? 12 : 13,bad ? "Back to pottery. Zero issues hid a wrong answer." : "One message can update two invitations.",
    bad ? "I compared the returned roster with the expected people and dates inside the root span." :
    "The extractor and validator now accept a cancellation and a booking from the same message."){
    capture(name)
    let color=bad ? amber : teal
    text(bad ? "BEFORE" : "AFTER",1260,280,33,color,true)
    lines(bad ? ["6 spans  ·  0 issues","4.44 seconds","3,836 tokens"] : ["6 spans  ·  0 issues","4.11 seconds","3,614 tokens"],366,64,36,plain,1260)
    lines(bad ? ["result       mismatch","extra_seats  1"] : ["result       pass","extra_seats  0"],638,62,34,color,1260)
    text(bad ? "Raj still had Saturday." : "Raj kept only Sunday.",1260,836,39,plain)
  }
}
frame(10,"Did the fixes work on other conversations?","All cases are fictional. Exact scores include the final message behind each decision.") {
  lines(["                          Before fix     After fix","First 36 chats            11 / 36         36 / 36","Same chats again          12 / 36         36 / 36","Next 100, later fix       95 / 100       100 / 100"],230,103,44)
  text("50 held back until after the fixes. All 50 matched.",80,750,48,teal)
}
frame(10,"Then I tried 1,800 WhatsApp-style messages.","All five synthetic chats matched after batching. Accuracy on private chats remains unmeasured."){
  text("The running club chat alone had 607 messages.",80,250,52,plain)
  text("One extraction ran out of output tokens at 8,192.",80,370,50,amber)
  text("I split the chat, kept context and rechecked ambiguous replies.",80,520,44,plain)
  lines(["17 bus passengers    19 water volunteers    28 breakfast places"],730,80,42,teal)
}
for n in [3,5,6,8] {
  frame(n==8 ? 8:4,"Friday hotel. What if someone says no?","Local HTTP demo with PostgreSQL. Verification and acceptance are separate actions."){
    lines(Array(trip.prefix(n)),226,85,41)
    if n>=5 && n<8 {text("The decline protects the original split.",80,822,47,amber)}
  }
}
precondition(abs(tick-100)<0.001)
manifest+="file '"+last+"'\n"
try manifest.write(toFile:output+"cut.txt",atomically:true,encoding:.utf8)
print("ffmpeg -v error -y -f concat -safe 0 -i .runs/movie/cut.txt -vf fps=25,scale=1920:1080 -t 100 -pix_fmt yuv420p -c:v libx264 -preset fast -crf 16 -movflags +faststart docs/evidence/whos-in.mp4")
