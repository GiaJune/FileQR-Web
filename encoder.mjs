const $ = id => document.getElementById(id);
const limits = [2295, 2750, 4150, 4629, 6963];
const setStatus = value => { $('status').textContent = value; };
let worker, count = 0, index = 0, busy = false, playing = false, timer, url;

function request(message, transfer = []) {
  worker ??= new Worker('./encoder-worker.mjs', {type:'module'});
  return new Promise((resolve, reject) => {
    worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data);
    worker.onerror = () => {
      worker.terminate();
      worker = undefined;
      reject(new Error('WASM 编码器加载失败，请通过 HTTP 或 HTTPS 打开完整网页目录'));
    };
    worker.postMessage(message, transfer);
  });
}

function stop() {
  clearTimeout(timer);
  playing = false;
  $('play').textContent = '播放';
}

async function show(frame) {
  const {png} = await request({type:'render', index:frame});
  const nextUrl = URL.createObjectURL(new Blob([png], {type:'image/png'}));
  $('code').src = nextUrl;
  $('save').href = nextUrl;
  $('save').download = 'frame_' + String(frame + 1).padStart(6, '0') + '.png';
  if (url) URL.revokeObjectURL(url);
  url = nextUrl;
  index = frame;
  $('stage').hidden = false;
  $('controls').hidden = false;
  setStatus('第 ' + (frame + 1) + ' / ' + count + ' 帧');
}

async function move(step) {
  if (!count || busy) return;
  busy = true;
  try {
    await show((index + step + count) % count);
  } catch (error) {
    stop();
    setStatus(error.message);
  } finally {
    busy = false;
  }
}

function animate() {
  if (!playing) return;
  const fps = Math.min(30, Math.max(1, Number($('fps').value) || 4));
  timer = setTimeout(async () => {
    await move(1);
    animate();
  }, 1000 / fps);
}

$('mode').onchange = () => $('chunk').value = $('chunk').max = limits[$('mode').value];
$('previous').onclick = () => { stop(); move(-1); };
$('next').onclick = () => { stop(); move(1); };
$('play').onclick = () => {
  if (playing) return stop();
  if (count < 2) return;
  playing = true;
  $('play').textContent = '暂停';
  animate();
};
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('stage').requestFullscreen();
  } catch { setStatus('当前浏览器无法开启全屏'); }
};

$('settings').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const file = $('file').files[0];
  if (!file) return setStatus('请先选择文件');
  if (file.size > 10 * 1024 * 1024) return setStatus('文件超过 10 MiB 上限');
  stop();
  busy = true;
  $('generate').disabled = true;
  count = 0;
  $('stage').hidden = $('controls').hidden = true;
  setStatus('正在读取文件并分片…');
  try {
    const bytes = await file.arrayBuffer();
    const settings = {type:'prepare', name:file.name, mode:Number($('mode').value),
      chunk:Number($('chunk').value), compress:$('compress').checked, bytes};
    ({count} = await request(settings, [bytes]));
    await show(0);
  } catch (error) {
    count = 0;
    setStatus(error.message);
  } finally {
    busy = false;
    $('generate').disabled = false;
  }
};
$('file').onchange = () => {
  $('file-name').textContent = $('file').files[0]?.name ?? '未选择文件 · 最多 10 MiB';
};
window.addEventListener('pagehide', stop);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
