import createEncoder from './fileqr-web.js';

const ready = createEncoder();
const errorText = new TextDecoder();

function output(wasm) {
  const address = wasm._output();
  return wasm.HEAPU8.slice(address, address + wasm._output_len());
}

self.onmessage = async ({data: request}) => {
  try {
    const wasm = await ready;
    if (request.type === 'prepare') {
      const name = new TextEncoder().encode(request.name);
      const bytes = new Uint8Array(request.bytes);
      const address = wasm._input(name.length + bytes.length);
      if (!address) throw new Error('文件超过大小限制');
      wasm.HEAPU8.set(name, address);
      wasm.HEAPU8.set(bytes, address + name.length);
      const count = wasm._prepare(request.mode, name.length, request.chunk, 6, Number(request.compress));
      if (count < 0) throw new Error(errorText.decode(output(wasm)));
      self.postMessage({count});
    } else if (request.type === 'render') {
      if (wasm._render(request.index) < 0) throw new Error(errorText.decode(output(wasm)));
      const png = output(wasm);
      self.postMessage({png}, [png.buffer]);
    }
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
