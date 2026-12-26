/* ==========================================================================
   VocalPlug Studio — Low-Latency PCM Microphone Capture AudioWorkletProcessor
   Streams raw mono Float32 PCM chunks directly to the main thread for:
     • Zero MediaRecorder / decodeAudioData failures on iPhone Safari
     • Real-time live pink waveform rendering while recording
     • Sample-accurate latency compensation aligned to the beat timeline
   ========================================================================== */

class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.chunkSize = 1024;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;

    this.port.onmessage = (e) => {
      if (e.data && e.data.cmd === 'stop') {
        this.active = false;
        if (this.offset > 0) {
          const tail = this.buffer.slice(0, this.offset);
          this.port.postMessage({ type: 'pcm', samples: tail }, [tail.buffer]);
          this.offset = 0;
        }
      }
    };
  }

  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;

    for (let i = 0; i < ch0.length; i++) {
      this.buffer[this.offset++] = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
      if (this.offset >= this.chunkSize) {
        const out = this.buffer;
        this.port.postMessage({ type: 'pcm', samples: out }, [out.buffer]);
        this.buffer = new Float32Array(this.chunkSize);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-recorder-processor', PcmRecorderProcessor);
