import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Icon } from './Icon';

interface UtmQrPreviewProps {
  address: string | null;
  filename?: string;
  children?: ReactNode;
}

export function UtmQrPreview({ address, filename = 'utm-qr-code.png', children }: UtmQrPreviewProps) {
  const [result, setResult] = useState<{ address: string; image: string | null }>();

  useEffect(() => {
    if (!address) return;
    if (address.length > 8000) {
      setResult({ address, image: null });
      return;
    }
    let current = true;
    void QRCode.toDataURL(address, { width: 1024, margin: 4 }).then(
      (image) => { if (current) setResult({ address, image }); },
      () => { if (current) setResult({ address, image: null }); }
    );
    return () => { current = false; };
  }, [address]);

  const qr = result?.address === address ? result : undefined;
  const image = qr?.image;
  const failed = image === null;
  const pending = Boolean(address && !qr);

  return <div className="utm-generator__stack">
    <div className="utm-generator__qr" aria-live="polite">
      {image ? <img src={image} alt="QR-код посилання з UTM-мітками" />
        : <div className={failed ? 'task-list-state task-list-state--error' : 'task-list-state'}>
          {pending
            ? <span className="loading-screen__pulse" aria-hidden="true" />
            : <span className="task-list-state__icon"><Icon name="qrCode" size={28} /></span>}
          <p>{pending ? 'Створюємо QR-код…' : failed
            ? 'Не вдалося створити QR-код. Спробуйте скоротити посилання або мітки.' : 'Згенеруйте посилання, щоб отримати QR-код.'}</p>
        </div>}
    </div>
    <div className="utm-generator__actions">
      {image
        ? <a className="button button--secondary" href={image} download={filename}>
          <Icon name="download" size={17} /> Завантажити PNG
        </a>
        : <button className="button button--secondary" type="button" disabled>
          <Icon name="download" size={17} /> Завантажити PNG
        </button>}
      {children}
    </div>
  </div>;
}
