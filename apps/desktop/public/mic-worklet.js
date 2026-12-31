// Hands the microphone's samples to the page, a twentieth of a second at a time.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(800);
    this.at = 0;
  }
  process(inputs) {
    for (const sample of inputs[0]?.[0] ?? []) {
      this.chunk[this.at++] = sample;
      if (this.at === this.chunk.length) {
        this.port.postMessage(this.chunk.slice());
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("openform-mic", Mic);
