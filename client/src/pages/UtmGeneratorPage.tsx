import { useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Icon } from '../components/Icon';
import { copyToClipboard } from '../lib/banner-generator';
import { useToast } from '../toast/ToastContext';
import '../styles/utm-generator.css';

const fields = [
  { key: 'utm_source', label: 'Джерело', placeholder: 'instagram' },
  { key: 'utm_medium', label: 'Канал', placeholder: 'social' },
  { key: 'utm_campaign', label: 'Кампанія', placeholder: 'winter_sale' },
  { key: 'utm_term', label: 'Ключове слово', placeholder: 'Необов’язково' },
  { key: 'utm_content', label: 'Вміст', placeholder: 'story' }
] as const;

type Tags = Partial<Record<(typeof fields)[number]['key'], string>>;
type QrState = { status: 'pending' | 'failed' } | { status: 'ready'; image: string };
type GeneratedLink = { address: string; qr: QrState };

function parseWebAddress(value: string) {
  try {
    // Require an explicit protocol so a mistyped address is not silently rewritten.
    return /^https?:\/\//iu.test(value) ? new URL(value) : null;
  } catch {
    return null;
  }
}

export function UtmGeneratorPage() {
  const { showToast } = useToast();
  const [address, setAddress] = useState('');
  const [tags, setTags] = useState<Tags>({});
  const [error, setError] = useState<'address' | 'tags' | null>(null);
  const [result, setResult] = useState<GeneratedLink | null>(null);
  const generation = useRef(0);

  function invalidateResult() {
    generation.current += 1;
    setError(null);
    setResult(null);
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    invalidateResult();
    const request = generation.current;
    const url = parseWebAddress(address.trim());
    if (!url) {
      setError('address');
      return;
    }
    for (const { key } of fields) {
      const value = tags[key]?.trim();
      if (value) url.searchParams.set(key, value);
    }
    if (!fields.some(({ key }) => url.searchParams.getAll(key).some((value) => value.trim()))) {
      setError('tags');
      return;
    }

    const link = url.href;
    // Any QR payload above this length exceeds the capacity of even the densest QR mode.
    if (link.length > 8000) {
      setResult({ address: link, qr: { status: 'failed' } });
      return;
    }
    setResult({ address: link, qr: { status: 'pending' } });
    try {
      const image = await QRCode.toDataURL(link, { width: 1024, margin: 4 });
      if (request === generation.current) setResult({ address: link, qr: { status: 'ready', image } });
    } catch {
      if (request === generation.current) setResult({ address: link, qr: { status: 'failed' } });
    }
  }

  async function copyLink(link: string) {
    try {
      await copyToClipboard(link);
      showToast('Посилання скопійовано.', 'success');
    } catch {
      showToast('Не вдалося скопіювати посилання. Його можна виділити й скопіювати вручну.', 'error');
    }
  }

  return <div className="tool-page">
    <header className="page-heading">
      <p className="eyebrow">Інструменти робочого простору</p>
      <h1>Генератор UTM-міток</h1>
    </header>

    <div className="utm-generator__layout">
      <form className="tool-panel" aria-labelledby="utm-generator-form-heading" onSubmit={(event) => void generate(event)} noValidate>
        <header className="tool-panel__header">
          <h2 id="utm-generator-form-heading">Параметри посилання</h2>
        </header>
        <div className="utm-generator__stack">
          <label className="field">
            <span>Посилання</span>
            <input type="url" name="address" value={address} placeholder="https://mobiletrend.com.ua/" required
              autoCapitalize="none" spellCheck={false} aria-invalid={error === 'address'}
              aria-describedby={error === 'address' ? 'utm-generator-error' : undefined}
              onChange={(event) => { setAddress(event.target.value); invalidateResult(); }} />
          </label>
          <div className="utm-generator__fields" role="group" aria-label="UTM-мітки"
            aria-describedby={error === 'tags' ? 'utm-generator-error' : undefined}>
            {fields.map(({ key, label, placeholder }) => <label key={key}
              className={key === 'utm_campaign' ? 'field utm-generator__wide' : 'field'}>
              <span>{label} <small>({key})</small></span>
              <input name={key} value={tags[key] ?? ''} placeholder={placeholder} autoComplete="off" autoCapitalize="none"
                spellCheck={false} onChange={(event) => { setTags({ ...tags, [key]: event.target.value }); invalidateResult(); }} />
            </label>)}
          </div>
          {error && <p id="utm-generator-error" className="form-message form-message--error" role="alert">
            {error === 'address' ? 'Введіть повне посилання, що починається з https:// або http://.' : 'Додайте принаймні одну UTM-мітку.'}
          </p>}
          <div className="utm-generator__actions">
            <button className="button button--primary" type="submit">Згенерувати</button>
            <button className="button button--secondary" type="button" onClick={() => {
              setAddress('');
              setTags({});
              invalidateResult();
            }}>Очистити</button>
          </div>
        </div>
      </form>

      <div className="utm-generator__stack">
        <section className="tool-panel" aria-labelledby="utm-generator-link-heading">
          <header className="tool-panel__header">
            <h2 id="utm-generator-link-heading">Готове посилання</h2>
          </header>
          <div className="utm-generator__stack">
            <output className="code-output utm-generator__link" aria-label="Готова адреса з UTM-мітками" tabIndex={result ? 0 : undefined}>
              {result?.address ?? 'Посилання з’явиться після генерації.'}
            </output>
            <button className="button button--secondary" type="button" disabled={!result}
              onClick={() => { if (result) void copyLink(result.address); }}>
              <Icon name="copy" size={17} /> Скопіювати
            </button>
          </div>
        </section>
        <section className="tool-panel" aria-labelledby="utm-generator-qr-heading">
          <header className="tool-panel__header">
            <h2 id="utm-generator-qr-heading">QR-код</h2>
          </header>
          <div className="utm-generator__stack">
            <div className="utm-generator__qr" aria-live="polite">
              {result?.qr.status === 'ready' ? <img src={result.qr.image} alt="QR-код посилання з UTM-мітками" />
                : <div className={result?.qr.status === 'failed' ? 'task-list-state task-list-state--error' : 'task-list-state'}>
                  {result?.qr.status === 'pending'
                    ? <span className="loading-screen__pulse" aria-hidden="true" />
                    : <span className="task-list-state__icon"><Icon name="qrCode" size={28} /></span>}
                  <p>{result?.qr.status === 'pending' ? 'Створюємо QR-код…' : result?.qr.status === 'failed'
                    ? 'Не вдалося створити QR-код. Спробуйте скоротити посилання або мітки.' : 'Згенеруйте посилання, щоб отримати QR-код.'}</p>
                </div>}
            </div>
            {result?.qr.status === 'ready'
              ? <a className="button button--secondary" href={result.qr.image} download="utm-qr-code.png">
                <Icon name="download" size={17} /> Завантажити PNG
              </a>
              : <button className="button button--secondary" type="button" disabled>
                <Icon name="download" size={17} /> Завантажити PNG
              </button>}
          </div>
        </section>
      </div>
    </div>
  </div>;
}
