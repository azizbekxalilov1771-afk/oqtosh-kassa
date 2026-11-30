import { el } from './common.js';

// Kamera orqali QR skanerlash (Chrome/Android: BarcodeDetector).
// Skaner — <dialog> (showModal): ochiq oynalar (to'lov, "Buyurtmani olish") USTIDA chiqadi. Oldin oddiy div edi va
// modal oyna ostida qolib ketardi — kamera yonib, ekran "qotib" ko'rinardi.
//   onResult(matn) — QR topildi; onManual() — "Kod bilan kiritish"; onFail(xabar) — kamera yo'q / ruxsat yo'q.
export const scannerSupported = () => 'BarcodeDetector' in window && Boolean(navigator.mediaDevices?.getUserMedia);

// Detektor bir marta yaratiladi (keyingi ochilishlar tez); sahifa ochilganda oldindan tayyorlab qo'yiladi
let detectorP = null;
const detector = () => (detectorP ||= (async () => {
  const formats = await window.BarcodeDetector.getSupportedFormats?.().catch(() => null);
  if (Array.isArray(formats) && formats.length && !formats.includes('qr_code')) throw new Error('no-qr');
  return new window.BarcodeDetector({ formats: ['qr_code'] });
})().catch((e) => {
  detectorP = null;
  throw e;
}));
export function prewarmScanner() {
  if (scannerSupported()) detector().catch(() => {});
}

const camError = (e) => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError'
  ? 'Kameraga ruxsat berilmadi. Telefon sozlamalarida ilovaga kamera ruxsatini bering.'
  : e?.name === 'NotReadableError' || e?.name === 'AbortError'
    ? 'Kamera band — boshqa ilova ishlatyapti. O‘sha ilovani yopib, qayta urinib ko‘ring.'
    : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError'
      ? 'Kamera topilmadi — kodni qo‘lda yozing.'
      : 'Kamera ochilmadi — kodni qo‘lda yozing.');

let current = null; // bir vaqtda bitta skaner
export function openScanner(onResult, { onManual = null, onFail = null, title = 'QR kodni ramkaga to‘g‘rilang' } = {}) {
  current?.();
  const video = el('video', { playsInline: true, muted: true, autoplay: true, className: 'scan-video' });
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  const hint = el('p', { className: 'scan-hint', role: 'status', textContent: 'Kamera yoqilmoqda…' });
  const close = el('button', { type: 'button', className: 'scan-btn-ghost scan-close', textContent: 'Yopish' });
  const manual = onManual ? el('button', { type: 'button', className: 'scan-btn-ghost scan-manual', textContent: '⌨ Kod bilan kiritish' }) : '';
  const torch = el('button', { type: 'button', className: 'scan-torch', hidden: true, ariaLabel: 'Chiroq', ariaPressed: 'false', textContent: '🔦' });
  const box = el('dialog', { className: 'scan-overlay', ariaLabel: 'QR skaner' },
    video, el('div', { className: 'scan-frame', ariaHidden: 'true' }), hint, torch,
    el('div', { className: 'scan-actions' }, manual, close));
  document.body.append(box);
  box.showModal();

  let stream = null;
  let stop = false;
  let timer = 0;
  let slow = 0;
  const onHide = () => document.hidden && end();
  function end() {
    if (stop) return;
    stop = true;
    clearTimeout(timer);
    clearTimeout(slow);
    stream?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    document.removeEventListener('visibilitychange', onHide);
    if (box.open) box.close();
    box.remove();
    if (current === end) current = null;
  }
  current = end;
  document.addEventListener('visibilitychange', onHide); // ilova yopilsa/orqaga o'tsa — kamera o'chadi
  box.addEventListener('cancel', (e) => {
    e.preventDefault();
    end(); // Android "orqaga" tugmasi
  });
  close.addEventListener('click', end);
  if (manual) manual.addEventListener('click', () => {
    end();
    onManual();
  });
  const fail = (msg) => {
    end();
    if (onFail) onFail(msg);
    else alert(msg);
  };
  if (!scannerSupported()) {
    fail('Bu qurilmada skaner ishlamaydi — kodni qo‘lda yozing.');
    return end;
  }

  (async () => {
    let det;
    try {
      det = await detector();
    } catch {
      return fail('Bu qurilmada QR o‘qib bo‘lmaydi — kodni qo‘lda yozing.');
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) {
      return stop ? null : fail(camError(e));
    }
    if (stop) return stream.getTracks().forEach((t) => t.stop());
    video.addEventListener('loadeddata', () => {
      if (!stop) hint.textContent = title;
    }, { once: true });
    video.srcObject = stream;
    video.play().catch(() => {});
    // kamera rasm bermasa — aytiladi (qotib qolgandek turmasin)
    slow = setTimeout(() => {
      if (!stop && video.readyState < 2) hint.textContent = 'Kamera javob bermayapti. “Yopish”ni bosib qayta oching yoki kodni qo‘lda yozing.';
    }, 6000);
    const track = stream.getVideoTracks()[0];
    try {
      if (track?.getCapabilities?.().torch) {
        torch.hidden = false;
        torch.addEventListener('click', async () => {
          const on = torch.ariaPressed !== 'true';
          try {
            await track.applyConstraints({ advanced: [{ torch: on }] });
            torch.ariaPressed = String(on);
          } catch {}
        });
      }
    } catch {}
    const tick = async () => {
      if (stop) return;
      if (video.readyState >= 2) {
        if (hint.textContent !== title) hint.textContent = title;
        try {
          const codes = await det.detect(video);
          const v = codes.find((c) => c.rawValue)?.rawValue;
          if (v && !stop) {
            navigator.vibrate?.(60);
            end();
            onResult(v);
            return;
          }
        } catch {}
      }
      timer = setTimeout(tick, 120);
    };
    tick();
  })();
  return end;
}
