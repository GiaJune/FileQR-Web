import {Receiver} from './protocol.mjs';
const $ = id => document.getElementById(id);
const video = $('video');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', {willReadFrequently:true});
let receiver = new Receiver(), stream, timer, download, completed = false, cameraAttempt = 0;
const status = message => { $('status').textContent = message; };

function stop() {
  cameraAttempt++;
  clearInterval(timer);
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.srcObject = null;
  video.hidden = true;
  $('stop').disabled = true;
  $('start').disabled = false;
}

async function scan(image, width, height) {
  if (completed || !width || !height) return;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const code = window.jsQR(pixels.data, pixels.width, pixels.height, {inversionAttempts:'dontInvert'});
  if (!code || !receiver.add(Uint8Array.from(code.binaryData))) return;
  $('progress').max = receiver.total;
  $('progress').value = receiver.frames.size;
  status('已接收 ' + receiver.frames.size + ' / ' + receiver.total + ' 帧');
  if (receiver.frames.size !== receiver.total) return;
  completed = true;
  stop();
  const current = receiver;
  try {
    const {name, data} = await current.finish();
    if (current !== receiver) return;
    download = URL.createObjectURL(new Blob([data], {type:'application/octet-stream'}));
    $('download').href = download;
    $('download').download = name;
    $('download').hidden = false;
    status('校验通过 · ' + name + ' · ' + data.length + ' 字节');
  } catch (error) {
    if (current === receiver) status('还原失败，请重新接收。' + error.message);
  }
}

$('start').onclick = async () => {
  if (completed) return status('请先点击“重新接收”');
  if (!navigator.mediaDevices?.getUserMedia) return status('摄像头需要 HTTPS 或 localhost，也可以导入图片');
  const attempt = ++cameraAttempt;
  $('start').disabled = true;
  $('stop').disabled = false;
  try {
    const camera = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:1920}}});
    if (attempt !== cameraAttempt) return camera.getTracks().forEach(track => track.stop());
    stream = camera;
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    if (attempt !== cameraAttempt) return;
    timer = setInterval(() => scan(video, video.videoWidth, video.videoHeight).catch(error => status(error.message)), 180);
  } catch {
    if (attempt !== cameraAttempt) return;
    stop();
    status('无法打开摄像头，请检查权限或导入图片');
  }
};

$('images').onchange = async event => {
  const current = receiver;
  const files = Array.from(event.target.files);
  event.target.value = '';
  for (const file of files) {
    if (current !== receiver || completed) break;
    let image;
    try {
      image = await createImageBitmap(file);
      if (current !== receiver) break;
      await scan(image, image.width, image.height);
    } catch (error) { status(error.message); }
    finally { image?.close(); }
  }
};

$('stop').onclick = stop;
$('reset').onclick = () => {
  stop();
  if (download) URL.revokeObjectURL(download);
  download = undefined;
  $('download').hidden = true;
  $('download').removeAttribute('href');
  receiver = new Receiver();
  completed = false;
  $('progress').value = 0;
  status('等待二维码');
};
window.addEventListener('pagehide', stop);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
