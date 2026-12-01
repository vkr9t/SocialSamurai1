"""Real-ESRGAN ×4 upscale of the Ronin artwork with ONNX Runtime (CPU is fine; ~a few minutes).

The art was painted at ~530 px; this reconstructs real detail at 2120 px for the 3D close-ups.
  pip install numpy pillow onnxruntime
  model: Real-ESRGAN x4plus as ONNX, e.g. https://huggingface.co/imgdesignart/realesrgan-x4-onnx (onnx/model.onnx)
  python -I scripts/upscale-ronin.py <model.onnx> public/brand/samurai.webp <out.png> 530
Then build the six spirit images from <out.png> with scripts/make-spirits.py.
"""
import sys, time
import numpy as np
from PIL import Image
import onnxruntime as ort

model, src, dst = sys.argv[1], sys.argv[2], sys.argv[3]
pre_w = int(sys.argv[4]) if len(sys.argv) > 4 else 0

opts = ort.SessionOptions()
opts.intra_op_num_threads = 8
sess = ort.InferenceSession(model, opts, providers=['CPUExecutionProvider'])
inp = sess.get_inputs()[0].name

img = Image.open(src).convert('RGB')
if pre_w:
    img = img.resize((pre_w, round(img.height * pre_w / img.width)), Image.Resampling.LANCZOS)
a = np.asarray(img).astype(np.float32) / 255.0  # H W C
H, W, _ = a.shape
T, PAD, S = 64, 8, 4
CORE = T - 2 * PAD
# pad so every core tile is full, plus the overlap margin on all sides
ph = (CORE - H % CORE) % CORE
pw = (CORE - W % CORE) % CORE
p = np.pad(a, ((PAD, PAD + ph), (PAD, PAD + pw), (0, 0)), mode='reflect')
out = np.zeros(((H + ph) * S, (W + pw) * S, 3), np.float32)
ny, nx = (H + ph) // CORE, (W + pw) // CORE
t0 = time.time()
for ty in range(ny):
    for tx in range(nx):
        y, x = ty * CORE, tx * CORE
        tile = p[y:y + T, x:x + T].transpose(2, 0, 1)[None]
        res = sess.run(None, {inp: tile})[0][0].transpose(1, 2, 0)
        out[y * S:(y + CORE) * S, x * S:(x + CORE) * S] = res[PAD * S:(PAD + CORE) * S, PAD * S:(PAD + CORE) * S]
    print(f'row {ty + 1}/{ny}  {time.time() - t0:.0f}s', flush=True)
out = np.clip(out[:H * S, :W * S], 0, 1)
Image.fromarray((out * 255 + 0.5).astype(np.uint8)).save(dst)
print('done', dst, W * S, 'x', H * S, f'{time.time() - t0:.0f}s')
