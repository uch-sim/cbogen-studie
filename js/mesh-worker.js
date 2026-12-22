// Module worker: builds one SDF mesh per message.
import { runJob } from './parts.js';

self.onmessage = (e) => {
  const { id, name, params } = e.data;
  try {
    const t0 = performance.now();
    const m = runJob(name, params);
    self.postMessage(
      { id, name, positions: m.positions, normals: m.normals, indices: m.indices, ms: performance.now() - t0 },
      [m.positions.buffer, m.normals.buffer, m.indices.buffer],
    );
  } catch (err) {
    self.postMessage({ id, name, error: String((err && err.stack) || err) });
  }
};
