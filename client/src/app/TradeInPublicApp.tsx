import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { TradeInPublicPage } from '../components/trade-in/TradeInPublicPage';
import { api } from '../lib/api';
import { ApiError } from '../lib/api-client';

function followRedirect(error: unknown) {
  if (!(error instanceof ApiError) || error.code !== 'TRADE_IN_REDIRECT') return;
  const details = error.details;
  if (!details || typeof details !== 'object' || !('redirectUrl' in details)) return;
  const url = details.redirectUrl;
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) window.location.replace(url);
}

export function TradeInPublicApp() {
  const location = useLocation();
  const preview = location.pathname.startsWith('/trade-in/preview');
  const settings = useQuery({
    queryKey: ['trade-in-public-settings', preview],
    queryFn: preview ? api.tradeIn.previewSettings : api.tradeIn.publicSettings,
    retry: false
  });
  useEffect(() => {
    if (!preview) followRedirect(settings.error);
  }, [preview, settings.error]);

  if (settings.isLoading) {
    return <main className="ti-state"><span className="ti-state__loader" /><h1>Завантажуємо Trade-in</h1></main>;
  }
  if (settings.error || !settings.data) {
    return <main className="ti-state"><strong>MT</strong><h1>Сторінка Trade-in тимчасово недоступна</h1><p>{settings.error instanceof Error ? settings.error.message : 'Спробуйте оновити сторінку пізніше.'}</p></main>;
  }
  const submitApplication = preview
    ? api.tradeIn.submitPreviewApplication
    : api.tradeIn.submitApplication;
  return (
    <TradeInPublicPage
      config={settings.data.config}
      preview={preview}
      onSubmit={(values) => submitApplication({
        values,
        context: {
          sourceUrl: window.location.href,
          pageTitle: settings.data.config.seo.title,
          referrer: document.referrer,
          ...Object.fromEntries(new URLSearchParams(window.location.search))
        },
        idempotencyKey: crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`
      }).catch((error) => {
        if (!preview) followRedirect(error);
        throw error;
      })}
    />
  );
}
