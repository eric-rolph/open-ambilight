// Audio worklet sink. Only the requested channel leaves the render thread.
// A bounded number of blocks may be in flight during a busy UI frame.
class LTCChannel extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.channel = options.processorOptions.channel - 1;
    this.inFlight = 0;
    this.port.onmessage = () => this.inFlight--;
    this.buffer = new Float32Array(512);
    this.offset = 0;
    this.channels = -1;
  }

  process(inputs) {
    const input = inputs[0];
    const mono = input[this.channel];
    if (this.channels !== input.length) {
      this.channels = input.length;
      this.offset = 0;
      if (!mono) {
        this.inFlight++;
        this.port.postMessage({ channels: this.channels });
      }
    }
    if (!mono) return true;
    let i = 0;
    while (i < mono.length) {
      const count = Math.min(mono.length - i, this.buffer.length - this.offset);
      this.buffer.set(count === mono.length ? mono : mono.subarray(i, i + count), this.offset);
      this.offset += count;
      i += count;
      if (this.offset === this.buffer.length) {
        if (this.inFlight < 8) {
          const samples = this.buffer;
          this.inFlight++;
          this.port.postMessage({ samples, channels: this.channels, end: currentFrame + i }, [
            samples.buffer,
          ]);
          this.buffer = new Float32Array(512);
        }
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('studio-ltc-channel', LTCChannel);
