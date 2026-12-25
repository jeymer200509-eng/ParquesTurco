/**
 * ==========================================================================
 * PARQUÉS TRACKER - MÓDULO DE SONIDO Y HÁPTICOS (Web Audio API)
 * ==========================================================================
 * Proporciona efectos de sonido sintetizados y vibraciones para celular
 * sin depender de archivos de audio externos (funciona 100% offline).
 */

class SoundController {
  constructor() {
    this.enabled = localStorage.getItem('parques_sound_enabled') !== 'false';
    this.audioCtx = null;

    // Audio que suena cuando alguien muere ($200)
    this.penaltyAudioSrc = 'Awooxd.m4a';
    this.penaltyAudio = new Audio(this.penaltyAudioSrc);
    this.penaltyAudio.preload = 'auto';

    // Audio que suena cuando alguien es soplado ($200)
    this.sopladoAudioSrc = 'mayaaaa.m4a';
    this.sopladoAudio = new Audio(this.sopladoAudioSrc);
    this.sopladoAudio.preload = 'auto';
  }

  // Helper interno para reproducir un Audio HTML5 reiniciándolo desde el inicio
  _playAudio(audioEl, vibrationPattern) {
    this.vibrate(vibrationPattern);
    if (!this.enabled || !audioEl) return;

    try {
      audioEl.pause();
      audioEl.currentTime = 0;
      const playPromise = audioEl.play();
      if (playPromise && playPromise.catch) {
        playPromise.catch(err => console.warn('No se pudo reproducir el audio:', err));
      }
    } catch (e) {
      console.warn('Audio error:', e);
    }
  }

  // Reproduce el audio de muerte/penitencia (Awooxd.m4a)
  playPenalty(vibrationPattern = [40, 30, 60]) {
    this._playAudio(this.penaltyAudio, vibrationPattern);
  }

  // Reproduce el audio de soplado (mayaaaa.m4a)
  playSopladoAudio(vibrationPattern = [30, 40, 30]) {
    this._playAudio(this.sopladoAudio, vibrationPattern);
  }

  // Inicializa el AudioContext en la primera interacción del usuario (requerido por navegadores móviles)
  initAudio() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.audioCtx = new AudioContextClass();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }

  // Alternar sonido activado/desactivado
  toggleSound() {
    this.enabled = !this.enabled;
    localStorage.setItem('parques_sound_enabled', this.enabled);
    if (this.enabled) {
      this.playTap();
      this.vibrate(20);
    }
    return this.enabled;
  }

  // Vibración háptica en celulares compatibles
  vibrate(pattern = 30) {
    if ('vibrate' in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch (e) {
        // Ignorar si el dispositivo bloquea la vibración
      }
    }
  }

  // Sonido de toque sutil en botones
  playTap() {
    if (!this.enabled) return;
    this.initAudio();
    if (!this.audioCtx) return;

    try {
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, this.audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, this.audioCtx.currentTime + 0.05);

      gain.gain.setValueAtTime(0.12, this.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.05);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      osc.start();
      osc.stop(this.audioCtx.currentTime + 0.05);
    } catch (e) {
      console.warn('Audio error:', e);
    }
  }

  // Sonido satisfactorio al matar una ficha (tono estilo captura/arcade)
  playKill() {
    this.vibrate([40, 30, 60]); // Patrón de doble pulso táctil
    if (!this.enabled) return;
    this.initAudio();
    if (!this.audioCtx) return;

    try {
      const now = this.audioCtx.currentTime;
      const osc1 = this.audioCtx.createOscillator();
      const osc2 = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'square';

      // Acorde enérgico ascendente
      osc1.frequency.setValueAtTime(280, now);
      osc1.frequency.exponentialRampToValueAtTime(560, now + 0.08);
      osc1.frequency.exponentialRampToValueAtTime(840, now + 0.16);

      osc2.frequency.setValueAtTime(140, now);
      osc2.frequency.exponentialRampToValueAtTime(420, now + 0.16);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(this.audioCtx.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.22);
      osc2.stop(now + 0.22);
    } catch (e) {
      console.warn('Audio kill error:', e);
    }
  }

  // Sonido al soplar una ficha (efecto descendente juguetón tipo "soplo / penalización")
  playSoplado() {
    this.vibrate([30, 40, 30]);
    if (!this.enabled) return;
    this.initAudio();
    if (!this.audioCtx) return;

    try {
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.14);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.24);

      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      osc.start(now);
      osc.stop(now + 0.25);
    } catch (e) {
      console.warn('Audio soplado error:', e);
    }
  }

  // Sonido al deshacer una jugada (barrido descendente)
  playUndo() {
    this.vibrate(25);
    if (!this.enabled) return;
    this.initAudio();
    if (!this.audioCtx) return;

    try {
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.exponentialRampToValueAtTime(200, now + 0.15);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      osc.start(now);
      osc.stop(now + 0.15);
    } catch (e) {
      console.warn('Audio undo error:', e);
    }
  }

  // Sonido de fanfarria / podio de estadísticas
  playFanfare() {
    if (!this.enabled) return;
    this.initAudio();
    if (!this.audioCtx) return;

    try {
      const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
      const now = this.audioCtx.currentTime;

      notes.forEach((freq, idx) => {
        const osc = this.audioCtx.createOscillator();
        const gain = this.audioCtx.createGain();

        const startTime = now + idx * 0.08;
        const endTime = startTime + 0.18;

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, startTime);

        gain.gain.setValueAtTime(0.15, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, endTime);

        osc.connect(gain);
        gain.connect(this.audioCtx.destination);

        osc.start(startTime);
        osc.stop(endTime);
      });
    } catch (e) {
      console.warn('Audio fanfare error:', e);
    }
  }
}

// Instancia global
window.soundCtrl = new SoundController();
