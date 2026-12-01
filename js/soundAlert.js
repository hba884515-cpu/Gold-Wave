/**
 * Gold Trading App - Web Audio API Synthesizer
 * Generates crisp, immediate audio alerts without external audio files.
 */

class SoundAlertManager {
  constructor() {
    this.audioCtx = null;
    this._lastPlayTime = 0;
    this._lastKeyTime = new Map();
  }

  isSoundEnabled() {
    try {
      const ls = localStorage.getItem('gw_sound_enabled');
      if (ls === 'false') return false;
      if (ls === 'true') return true;
    } catch (e) {}
    return !(window.appConfig && window.appConfig.config && window.appConfig.config.alerts && window.appConfig.config.alerts.soundEnabled === false);
  }

  setSoundEnabled(enabled) {
    const val = !!enabled;
    try { localStorage.setItem('gw_sound_enabled', val ? 'true' : 'false'); } catch (e) {}
    if (window.appConfig && window.appConfig.config && window.appConfig.config.alerts) {
      window.appConfig.config.alerts.soundEnabled = val;
      if (typeof window.appConfig.saveConfig === 'function') {
        window.appConfig.saveConfig({ alerts: window.appConfig.config.alerts });
      }
    }
    this.updateSoundToggleUI();
    return val;
  }

  toggleSound() {
    const next = !this.isSoundEnabled();
    this.setSoundEnabled(next);
    if (next) {
      this.initAudioContext();
      this.playPipPipSound(0.5, { force: true, cooldownKey: 'toggle_on', minCooldownMs: 300 });
    }
    return next;
  }

  updateSoundToggleUI() {
    if (typeof document === 'undefined') return;
    const enabled = this.isSoundEnabled();
    const btn = document.getElementById('header-sound-btn');
    const icon = document.getElementById('header-sound-icon');
    const label = document.getElementById('header-sound-label');
    if (btn) {
      btn.title = enabled
        ? 'Âm thanh đang BẬT (Chỉ kêu khi có Tín hiệu MUA/BÁN thật). Bấm để Tắt tiếng.'
        : 'Âm thanh đang TẮT. Bấm để Bật lại.';
      btn.className = enabled
        ? 'p-1.5 sm:px-2 sm:py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-500/30 relative transition cursor-pointer flex-shrink-0 h-[32px] flex items-center gap-1 text-[11px] font-bold'
        : 'p-1.5 sm:px-2 sm:py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-500 border border-slate-700 relative transition cursor-pointer flex-shrink-0 h-[32px] flex items-center gap-1 text-[11px] font-bold';
    }
    if (icon) icon.textContent = enabled ? '🔊' : '🔇';
    if (label) label.textContent = enabled ? 'Âm báo' : 'Tắt tiếng';
  }

  // Cổng kiểm tra trước khi phát bất kỳ âm thanh nào
  isSoundAllowed(options = {}) {
    if (!this.isSoundEnabled()) return false;

    const force = !!(options && options.force);
    // 🛡️ Chặn tuyệt đối âm thanh tự động trong 45s đầu tiên khi vừa mở app (tránh kêu linh tinh khi sync dữ liệu cũ)
    if (!force && typeof window !== 'undefined' && window._appBootTime && (Date.now() - window._appBootTime < 45000)) {
      return false;
    }

    const now = Date.now();
    // Chống dội âm liên tiếp trong vòng 1.2 giây
    if (!force && (now - this._lastPlayTime < 1200)) {
      return false;
    }

    const key = options && options.cooldownKey;
    const minCd = (options && options.minCooldownMs) || 4000;
    if (key) {
      const prev = this._lastKeyTime.get(key) || 0;
      if (now - prev < minCd) return false;
      this._lastKeyTime.set(key, now);
      if (this._lastKeyTime.size > 100) {
        const firstKey = this._lastKeyTime.keys().next().value;
        this._lastKeyTime.delete(firstKey);
      }
    }

    this._lastPlayTime = now;
    return true;
  }

  // Ensure AudioContext is initialized after user gesture (browser autoplay policy)
  initAudioContext() {
    if (!this.audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        this.audioCtx = new AudioContext();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }

  // BUY Signal: Ascending harmonic chime (C5 -> E5 -> G5 -> C6)
  playBuySound(volume = 0.8, options = {}) {
    if (!this.isSoundAllowed({ cooldownKey: options.cooldownKey || 'buy_signal', minCooldownMs: 5000, ...options })) return;
    try {
      this.initAudioContext();
      if (!this.audioCtx) return;

      const now = this.audioCtx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
      const duration = 0.15;

      notes.forEach((freq, index) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + index * 0.08);

        const startTime = now + index * 0.08;
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.exponentialRampToValueAtTime(0.3 * volume, startTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(startTime);
        osc.stop(startTime + duration + 0.05);
      });
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }

  // SELL Signal: Distinct descending warning tone (A5 -> F5 -> D5 -> Bb4)
  playSellSound(volume = 0.8, options = {}) {
    if (!this.isSoundAllowed({ cooldownKey: options.cooldownKey || 'sell_signal', minCooldownMs: 5000, ...options })) return;
    try {
      this.initAudioContext();
      if (!this.audioCtx) return;

      const now = this.audioCtx.currentTime;
      const notes = [880.00, 698.46, 587.33, 466.16]; // A5, F5, D5, Bb4
      const duration = 0.18;

      notes.forEach((freq, index) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + index * 0.09);

        const startTime = now + index * 0.09;
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.exponentialRampToValueAtTime(0.35 * volume, startTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(startTime);
        osc.stop(startTime + duration + 0.05);
      });
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }

  // Stop Loss alert: Soft low warning tone (E4 -> C4)
  playStopLossSound(volume = 0.65, options = {}) {
    if (!this.isSoundAllowed({ cooldownKey: options.cooldownKey || 'sl_alert', minCooldownMs: 5000, ...options })) return;
    try {
      this.initAudioContext();
      if (!this.audioCtx) return;

      const now = this.audioCtx.currentTime;
      const notes = [329.63, 261.63]; // E4 -> C4
      const duration = 0.18;

      notes.forEach((freq, index) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + index * 0.14);

        const startTime = now + index * 0.14;
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.exponentialRampToValueAtTime(0.28 * volume, startTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(startTime);
        osc.stop(startTime + duration + 0.05);
      });
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }

  // Pip Pip (Bíp Bíp) Notification Sound: Two crisp high-pitched pings
  playPipPipSound(volume = 0.7, options = {}) {
    if (!this.isSoundAllowed({ cooldownKey: options.cooldownKey || 'pip_pip', minCooldownMs: 4000, ...options })) return;
    try {
      this.initAudioContext();
      if (!this.audioCtx) return;

      const now = this.audioCtx.currentTime;
      [0, 0.12].forEach(delay => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(1046.50, now + delay); // C6 tone

        gain.gain.setValueAtTime(0.001, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.3 * volume, now + delay + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.08);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(now + delay);
        osc.stop(now + delay + 0.09);
      });
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }

  // General Notification / Ping sound
  playPingSound(volume = 0.6, options = {}) {
    this.playPipPipSound(volume, options);
  }
}

window.soundAlerts = new SoundAlertManager();

// Tự động mở khóa AudioContext ngay khi người dùng chạm hoặc click lần đầu trên màn hình
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const unlockAudio = () => {
    try {
      if (window.soundAlerts) {
        window.soundAlerts.initAudioContext();
      }
    } catch(e) {}
  };
  ['click', 'touchstart', 'touchend', 'pointerdown', 'keydown'].forEach(evt => {
    document.addEventListener(evt, unlockAudio, { passive: true, once: true });
  });
  document.addEventListener('DOMContentLoaded', () => {
    try { window.soundAlerts.updateSoundToggleUI(); } catch (e) {}
  });
}
