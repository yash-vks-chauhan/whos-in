// Opt-in smoke test. No path, URL, clipboard or uploaded image is accepted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { claudeVision, readCrop } from '../src/server/analysis.js';

async function check() {
  assert.equal(process.platform, 'darwin');
  assert.deepEqual(process.argv.slice(2), ['--allow-cloud']);
  assert(process.env.ANTHROPIC_API_KEY);
  const drawing = `import AppKit
let canvas = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1200,pixelsHigh:400,bitsPerSample:8,
 samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:canvas)
NSColor.white.setFill()
NSRect(x:0,y:0,width:1200,height:400).fill()
for (i,t) in ["Alpha: Sunday picnic at noon?", "Beta: Count me in!"].enumerated() {
  (t as NSString).draw(at:NSPoint(x:70,y:230 - i*120),withAttributes:[.font:NSFont.systemFont(ofSize:50),.foregroundColor:NSColor.black])
}
NSGraphicsContext.restoreGraphicsState()
FileHandle.standardOutput.write(canvas.representation(using:.png,properties:[:])!)
`;
  const bytes = execFileSync('/usr/bin/swift', ['-'], {
    input: drawing,
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME },
    timeout: 90000,
    maxBuffer: 1024 * 1024,
  });
  assert.equal(bytes.readUInt32BE(16), 1200);
  assert.equal(bytes.readUInt32BE(20), 400);
  const result = await readCrop(
    { png: bytes.toString('base64'), approvedCrop: true },
    claudeVision,
    process.env.SENTRY_DSN,
  );
  assert(result.reviewRequired && result.usage.input > 0 && result.usage.output > 0);
  const lines = result.lines.map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(lines, ['Alpha: Sunday picnic at noon?', 'Beta: Count me in!']);
  console.log('Verified both synthetic lines. Speaker review remains required.', result.usage);
}
check().catch(() => {
  console.error(
    'Vision check failed. Use macOS with Swift, a configured key and --allow-cloud for the generated test only.',
  );
  process.exitCode = 1;
});
