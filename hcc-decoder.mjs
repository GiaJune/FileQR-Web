const eccMasksM = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
const formatPositions = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
const distance = (a,b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
const isFrame = bytes => bytes?.length > 36 && bytes[0] === 70 && bytes[1] === 81 && bytes[2] === 82 && bytes[3] === 83 && bytes[4] === 1;

function sample(pixels, map, x, y) {
  const point = map(x + .5, y + .5);
  const px = Math.floor(point.x), py = Math.floor(point.y);
  if (px < 0 || py < 0 || px >= pixels.width || py >= pixels.height) return null;
  const i = (py * pixels.width + px) * 4;
  return [pixels.data[i], pixels.data[i+1], pixels.data[i+2]];
}

function paletteFor(pixels, map, dim, colors) {
  const palette = [];
  for (let p = 0; p < colors; p++) {
    const points = [];
    for (let x = 8 + p; x < dim - 8; x += colors) {
      const value = sample(pixels,map,x,-1);
      if (value) points.push(value);
    }
    for (let x = 8 + p; x < dim; x += colors) {
      const value = sample(pixels,map,x,dim);
      if (value) points.push(value);
    }
    if (!points.length) return null;
    palette.push([0,1,2].map(i => {
      const channel = points.map(point => point[i]).sort((a,b) => a-b);
      return channel[Math.floor(channel.length / 2)];
    }));
  }
  if (palette.some((color,i) => palette.slice(0,i).some(other => distance(color,other) < 500))) return null;
  return palette;
}

function nearest(rgb, palette) {
  let result = 0, best = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const delta = distance(rgb,palette[i]);
    if (delta < best) { best = delta; result = i; }
  }
  return result;
}

function extractPayload(pixels, tools, {dimension:dim,map,format}, planes) {
  const version = tools.version(dim);
  if (!version) return null;
  const palette = paletteFor(pixels,map,dim,1 << planes);
  if (!palette) return null;
  if (!format) {
    let bits = 0;
    for (let i = 0; i < formatPositions.length; i++) {
      const rgb = sample(pixels,map,...formatPositions[i]);
      if (!rgb) return null;
      if (distance(rgb,palette[0]) < distance(rgb,palette.at(-1))) bits |= 1 << i;
    }
    const mask = eccMasksM.indexOf(bits);
    if (mask < 0) return null;
    format = {errorCorrectionLevel:1,dataMask:mask};
  }
  const correction = version.errorCorrectionLevels[format.errorCorrectionLevel];
  const parity = correction.ecCodewordsPerBlock;
  const blocks = correction.ecBlocks.flatMap(group =>
    Array.from({length:group.numBlocks * planes}, () => ({data:group.dataCodewordsPerBlock, bytes:new Uint8Array(group.dataCodewordsPerBlock + parity)}))
  );
  const total = blocks.reduce((n,block) => n + block.bytes.length,0);
  const interleaved = new Uint8Array(total);
  const reserved = tools.reserved(version);
  let bit = 0;
  let upwards = true;
  for (let right = dim - 1; right > 0 && bit < total * 8; right -= 2) {
    if (right === 6) right--;
    for (let row = 0; row < dim && bit < total * 8; row++) {
      const y = upwards ? dim - 1 - row : row;
      for (const x of [right,right-1]) {
        if (reserved.get(x,y)) continue;
        const rgb = sample(pixels,map,x,y);
        if (!rgb) return null;
        const color = nearest(rgb,palette);
        const invert = Number(tools.mask(format.dataMask,x,y));
        for (let plane = planes - 1; plane >= 0 && bit < total * 8; plane--,bit++) {
          interleaved[bit >> 3] |= (((color >> plane) & 1) ^ invert) << (7 - (bit & 7));
        }
      }
    }
    upwards = !upwards;
  }
  if (bit !== total * 8) return null;
  let offset = 0;
  const maxData = Math.max(...blocks.map(block => block.data));
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) if (i < block.data) block.bytes[i] = interleaved[offset++];
  }
  for (let i = 0; i < parity; i++) {
    for (const block of blocks) block.bytes[block.data+i] = interleaved[offset++];
  }
  const bytes = [];
  for (const block of blocks) {
    const fixed = tools.repair(block.bytes,parity);
    if (!fixed) return null;
    bytes.push(...fixed.subarray(0,block.data));
  }
  if ((bytes[0] >> 4) !== 4) return null;
  const length = ((bytes[0]&15)<<12) | (bytes[1]<<4) | (bytes[2]>>4);
  if (length + 3 > bytes.length) return null;
  const output = Uint8Array.from({length}, (_,i) => ((bytes[i+2]&15)<<4) | (bytes[i+3]>>4));
  return isFrame(output) ? output : null;
}

export function decodeHcc(pixels, tools) {
  // Keep QR finder patterns neutral while reducing interference from saturated cells.
  const geometry = new Uint8ClampedArray(pixels.data);
  for (let i = 0; i < geometry.length; i += 4) {
    const max = Math.max(geometry[i],geometry[i+1],geometry[i+2]);
    const min = Math.min(geometry[i],geometry[i+1],geometry[i+2]);
    if (max-min > 65) geometry[i] = geometry[i+1] = geometry[i+2] = 255;
  }
  const candidates = tools.locate(geometry,pixels.width,pixels.height);
  if (pixels.width === pixels.height) {
    // FileQR PNGs have four quiet modules and a one-module palette border.
    for (let scale = 2; scale <= 16; scale++) {
      const dim = pixels.width / scale - 10;
      if (!tools.version(dim)) continue;
      candidates.push({dimension:dim,map:(x,y) => ({x:(x+5)*scale,y:(y+5)*scale})});
    }
  }
  for (const candidate of candidates) {
    for (const planes of [3,2]) {
      try {
        const decoded = extractPayload(pixels,tools,candidate,planes);
        if (decoded) return decoded;
      } catch { /* An incompatible geometry or palette is not an HCC2D hit. */ }
    }
  }
  return null;
}
