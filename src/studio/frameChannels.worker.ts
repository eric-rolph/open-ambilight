import { frameChannelSample, type FrameChannelRequest, type FrameChannelResult } from './frameChannelSample';
import { EvidenceError } from './replayInput';

const host = self as unknown as {
  postMessage(message: FrameChannelResult, options?: StructuredSerializeOptions): void;
  onmessage: (event: MessageEvent<FrameChannelRequest>) => void;
};
host.onmessage = ({ data }) => {
  try {
    const sample = frameChannelSample(data, (done, total) => host.postMessage({ done, total }));
    host.postMessage({ sample }, { transfer: [sample.packet.data.buffer] });
  } catch (error) {
    host.postMessage({
      error:
        error instanceof EvidenceError
          ? error.message
          : 'Could not compare DMX values. Check both patches and show settings.',
    });
  }
};
