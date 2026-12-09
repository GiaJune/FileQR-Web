import './jsQR.js';
import {decodeHcc} from './hcc-decoder.mjs';

let jab;
const isFrame = bytes => bytes?.length > 36 && bytes[0] === 70 && bytes[1] === 81 && bytes[2] === 82 && bytes[3] === 83 && bytes[4] === 1;

function hasColor(data) {
  let hits = 0;
  for (let i = 0; i < data.length; i += 64) {
    if (Math.max(data[i],data[i+1],data[i+2]) - Math.min(data[i],data[i+1],data[i+2]) > 60 && ++hits >= 24) return true;
  }
  return false;
}

async function decode(pixels) {
  const qr = self.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'});
  if (isFrame(qr?.binaryData)) return Uint8Array.from(qr.binaryData);
  if (!hasColor(pixels.data)) return null;
  const hcc = decodeHcc(pixels,self.jsQR.colorTools);
  if (hcc) return hcc;
  jab ??= import('./jab-web.js').then(module => module.default({print:() => {},printErr:() => {}})).catch(error => {
    jab = undefined;
    throw error;
  });
  const wasm = await jab;
  const input = wasm._jab_input(pixels.width,pixels.height);
  if (!input) return null;
  wasm.HEAPU8.set(pixels.data,input);
  const length = wasm._jab_decode();
  const address = wasm._jab_output();
  const bytes = length > 0 && address ? wasm.HEAPU8.slice(address,address+length) : null;
  return isFrame(bytes) ? bytes : null;
}

self.onmessage = async ({data}) => {
  try {
    const bytes = await decode(data);
    self.postMessage({bytes},bytes ? [bytes.buffer] : []);
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
