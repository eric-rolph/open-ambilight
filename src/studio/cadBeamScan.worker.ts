import { scanBeams, type BeamScanInput, type BeamScanMessage } from './cadBeamScan';

const host = self as unknown as {
  postMessage(message: BeamScanMessage): void;
  onmessage: (event: MessageEvent<BeamScanInput>) => void;
};

host.onmessage = ({ data }) => {
  try {
    const result = scanBeams(data, (progress) => host.postMessage({ progress }));
    host.postMessage({ result });
  } catch (error) {
    host.postMessage({ error: error instanceof Error ? error.message : 'Could not scan these beams.' });
  }
};
