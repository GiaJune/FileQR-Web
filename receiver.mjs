import {Receiver} from './protocol.mjs';
const $ = id => document.getElementById(id);
const video = $('video');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', {willReadFrequently:true});
let receiver = new Receiver(), stream, timer, download, completed = false, cameraAttempt = 0;
let worker, scanning = false, importing = false, activeScan;
function decode(pixels) {
  worker ??= new Worker('./decoder-worker.mjs', {type:'module'});
  return new Promise((resolve,reject) => {
    worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data.bytes);
    worker.onerror = () => {
      worker.terminate();
      worker = undefined;
      reject(new Error('二维码解码器加载失败，请刷新页面'));
    };
    worker.postMessage({data:pixels.data,width:pixels.width,height:pixels.height}, [pixels.data.buffer]);
  });
}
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
  if (completed || !width || !height) return false;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const session = receiver;
  const bytes = await decode(pixels);
  if (!bytes || completed || session !== receiver || !receiver.add(bytes)) return false;
  $('progress').max = receiver.total;
  $('progress').value = receiver.frames.size;
  status('已接收 ' + receiver.frames.size + ' / ' + receiver.total + ' 帧');
  if (receiver.frames.size !== receiver.total) return true;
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
  return true;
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
    timer = setInterval(() => {
      if (scanning || importing) return;
      scanning = true;
      activeScan = scan(video, video.videoWidth, video.videoHeight)
        .catch(error => status(error.message)).finally(() => { scanning = false; });
    }, 180);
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
  if (importing || !files.length) return;
  importing = true;
  let accepted = 0;
  try {
    await activeScan;
    for (const file of files) {
      if (current !== receiver || completed) break;
      let image;
      try {
        image = await createImageBitmap(file);
        if (current !== receiver) break;
        if (await scan(image, image.width, image.height)) accepted++;
      } catch (error) { status(error.message); }
      finally { image?.close(); }
    }
    if (!accepted && current === receiver && !completed) status('未识别到可接收的 FileQR 帧，请尝试原始 PNG');
  } finally { importing = false; }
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
