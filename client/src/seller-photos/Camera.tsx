import { useEffect, useRef, useState } from 'react';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CameraswitchRounded from '@mui/icons-material/CameraswitchRounded';
import FlashOffRounded from '@mui/icons-material/FlashOffRounded';
import FlashOnRounded from '@mui/icons-material/FlashOnRounded';
import GridOnRounded from '@mui/icons-material/GridOnRounded';
import PhotoCameraRounded from '@mui/icons-material/PhotoCameraRounded';
import { Photo } from './Photo';
import type { Product } from './drafts';

interface CameraProps {
  product: Product;
  token: string;
  add: (image: Blob) => Promise<void>;
  done: () => void;
  inspect: (index: number) => void;
}

interface Controls {
  torch?: boolean;
  zoom?: { min: number; max: number };
}

function capture(source: HTMLVideoElement | HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 3200 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !width || !height) throw new Error('Камера ще не готова.');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Не вдалося зберегти кадр.')), 'image/jpeg', 0.95);
  });
}

async function nativePhoto(file: File) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    return await capture(image, image.naturalWidth, image.naturalHeight);
  } catch {
    throw new Error('Не вдалося прочитати фото. Спробуйте зняти його у форматі JPEG.');
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

export function Camera({ product, token, add, done, inspect }: CameraProps) {
  const video = useRef<HTMLVideoElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [visible, setVisible] = useState(!document.hidden);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [grid, setGrid] = useState(true);
  const [controls, setControls] = useState<Controls>({});
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState(1);
  const full = product.photos.length >= 30;

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  useEffect(() => {
    const player = video.current;
    if (!visible || !player) return;
    let closed = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    setReady(false);
    setControls({});
    setTorch(false);
    setZoom(1);
    setUnavailable(false);
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 2560 }, height: { ideal: 1920 } },
          audio: false
        });
        if (closed || !player) return stop();
        player.srcObject = stream;
        await player.play();
        if (closed) return;
        const track = stream.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & Controls;
        setControls(caps);
        setReady(true);
      } catch {
        stop();
        if (!closed) setUnavailable(true);
      }
    }
    void start();
    return () => {
      closed = true;
      stop();
      player.srcObject = null;
    };
  }, [facing, visible]);

  useEffect(() => {
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
  }, [product.photos.length]);

  async function adjust(value: { torch?: boolean; zoom?: number }) {
    const track = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [value as MediaTrackConstraintSet] });
      if (value.zoom !== undefined) setZoom(value.zoom);
      if (value.torch !== undefined) setTorch(value.torch);
    } catch {
      setError('Це налаштування недоступне для поточної камери.');
    }
  }

  async function take(file?: File) {
    if (busy || full) return;
    setBusy(true);
    setError('');
    try {
      const player = video.current!;
      await add(await (file ? nativePhoto(file) : capture(player, player.videoWidth, player.videoHeight)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не вдалося зробити фото.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="sf-camera">
    <div className="sf-toolbar">
      <button disabled={busy} onClick={done} aria-label="Закрити камеру"><CloseRounded /></button>
      <div><strong>{product.name || product.sku}</strong>{product.name && product.sku && <small>Артикул {product.sku}</small>}</div>
      {controls.torch ? <button aria-label="Спалах" aria-pressed={torch} onClick={() => void adjust({ torch: !torch })}>
        {torch ? <FlashOnRounded /> : <FlashOffRounded />}
      </button> : <span />}
    </div>
    <div className="sf-viewfinder">
      <video ref={video} autoPlay muted playsInline />
      {ready && grid && <div className="sf-guide" />}
      {!ready && <div className="sf-fallback">
        {unavailable ? <>
          <p>Дозвольте доступ до камери в налаштуваннях браузера або скористайтеся камерою телефона.</p>
          <button className="button button--secondary" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}>Спробувати ще</button>
        </> : 'Відкриваємо камеру…'}
        <label className="button button--primary">
          <PhotoCameraRounded />Камера телефона
          <input className="visually-hidden" type="file" accept="image/*" capture="environment" disabled={busy || full}
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void take(file);
            }} />
        </label>
      </div>}
    </div>
    {ready && <div className="sf-modes">
      <button aria-label="Лінії сітки" aria-pressed={grid} onClick={() => setGrid(!grid)}><GridOnRounded /></button>
      {controls.zoom && <div>{[0.5, 1, 2, 3].filter(n => n >= controls.zoom!.min && n <= controls.zoom!.max).map(n =>
        <button key={n} aria-pressed={zoom === n} onClick={() => void adjust({ zoom: n })}>{n}×</button>)}</div>}
      <button disabled={busy} aria-label="Змінити камеру" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}><CameraswitchRounded /></button>
    </div>}
    {(error || full) && <p role="alert">{error || 'Для цього товару вже є 30 фото.'}</p>}
    <div className="sf-tray">
      <div className="sf-strip" ref={strip}>
        {product.photos.map((frame, index) => <button key={frame.uploadId} disabled={busy} onClick={() => inspect(index)}>
          <Photo frame={frame} token={token} alt={`Кадр ${index + 1}`} />
        </button>)}
      </div>
      <b aria-live="polite">{product.photos.length} фото</b>
    </div>
    <div className="sf-shutter-row">
      <span />
      <button className="sf-shutter" aria-label="Зняти кадр" disabled={!ready || busy || full} onClick={() => void take()} />
      <button className="button button--primary" disabled={busy} onClick={done}>Готово</button>
    </div>
  </div>;
}
