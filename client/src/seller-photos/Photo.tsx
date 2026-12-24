import { useEffect, useRef, useState } from 'react';
import { sellerLinkApi } from '../lib/api-seller-photos';
import type { Frame } from './drafts';

export function Photo({ frame, token, alt }: { frame: Frame; token: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    setSrc('');
    setFailed(false);
    const load = async () => {
      try {
        const blob = 'file' in frame ? frame.file : await sellerLinkApi.image(token, frame.id, controller.signal);
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: '200px' });
    if (ref.current) observer.observe(ref.current);
    return () => {
      observer.disconnect();
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [frame, token]);

  return <img ref={ref} src={src || undefined} alt={failed ? 'Фото недоступне' : alt} className={src || failed ? '' : 'sf-wait'} />;
}
