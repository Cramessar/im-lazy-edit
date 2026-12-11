// Where is ffmpeg?
// 1. FFMPEG_PATH env var, if you want to use your own build
// 2. the copy bundled by the ffmpeg-static package
// 3. plain "ffmpeg" from your PATH
function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    // Inside a packaged app the binary is unpacked next to app.asar
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  } catch {
    return 'ffmpeg';
  }
}
const FF = ffmpegPath();
module.exports = { FF };
