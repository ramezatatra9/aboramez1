// =============================================================
// النظام الصوتي الذكي (Web Audio API Synthesizer - Zero External Files)
// وحدة مستقلة مُستخرجة من app.js
// =============================================================
let _smartAudioCtx = null;
function getSmartAudioContext() {
  if (!_smartAudioCtx && typeof window !== 'undefined') {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) _smartAudioCtx = new AudioContextClass();
  }
  if (_smartAudioCtx && _smartAudioCtx.state === 'suspended') {
    _smartAudioCtx.resume();
  }
  return _smartAudioCtx;
}

function playSoundSuccess() {
  try {
    const ctx = getSmartAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.07);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
  } catch (_) {}
}

function playSoundWarning() {
  try {
    const ctx = getSmartAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, ctx.currentTime);
    osc.frequency.setValueAtTime(240, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.16);
  } catch (_) {}
}

window.getSmartAudioContext = getSmartAudioContext;
window.playSoundSuccess = playSoundSuccess;
window.playSoundWarning = playSoundWarning;
