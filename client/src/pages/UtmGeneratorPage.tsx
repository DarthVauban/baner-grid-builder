import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { ModalDialog } from '../components/ModalDialog';
import { UtmQrLibrary } from '../components/UtmQrLibrary';
import { UtmQrPreview } from '../components/UtmQrPreview';
import { api } from '../lib/api';
import { copyToClipboard } from '../lib/banner-generator';
import { useToast } from '../toast/ToastContext';
import type { SaveUtmQrCodeInput } from '../types/utm-qr';
import '../styles/utm-generator.css';
import './AnalyticsPage.css';

const fields = [
  { key: 'utm_source', label: 'Джерело', placeholder: 'instagram' },
  { key: 'utm_medium', label: 'Канал', placeholder: 'social' },
  { key: 'utm_campaign', label: 'Кампанія', placeholder: 'winter_sale' },
  { key: 'utm_term', label: 'Ключове слово', placeholder: 'Необов’язково' },
  { key: 'utm_content', label: 'Вміст', placeholder: 'story' }
] as const;

type Tags = Partial<Record<(typeof fields)[number]['key'], string>>;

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
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const inLibrary = params.get('tab') === 'library';
  const [address, setAddress] = useState('');
  const [tags, setTags] = useState<Tags>({});
  const [error, setError] = useState<'address' | 'tags' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [draft, setDraft] = useState<SaveUtmQrCodeInput | null>(null);
  const save = useMutation({
    mutationFn: api.utmQr.save,
    onSuccess: (code) => {
      void queryClient.invalidateQueries({ queryKey: ['utm-qr', 'library'] });
      setDraft(null);
      showToast('QR-код збережено в бібліотеці.', 'success');
      openLibrary(code.id);
    }
  });

  function invalidateResult() {
    setError(null);
    setLink(null);
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    invalidateResult();
    const url = parseWebAddress(address.trim());
    if (!url) {
      setError('address');
      return;
    }
    if (url.searchParams.has('mt_qr')) url.searchParams.delete('mt_qr');
    for (const { key } of fields) {
      const value = tags[key]?.trim();
      if (value) url.searchParams.set(key, value);
    }
    if (!fields.some(({ key }) => url.searchParams.getAll(key).some((value) => value.trim()))) {
      setError('tags');
      return;
    }

    setLink(url.href);
  }

  async function copyLink(value: string) {
    try {
      await copyToClipboard(value);
      showToast('Посилання скопійовано.', 'success');
    } catch {
      showToast('Не вдалося скопіювати посилання. Його можна виділити й скопіювати вручну.', 'error');
    }
  }

  function openLibrary(id?: string) {
    setParams(id ? { tab: 'library', qr: id } : { tab: 'library' });
  }

  function openSaveDialog() {
    if (!link) return;
    save.reset();
    setDraft({
      requestId: crypto.randomUUID(),
      title: new URL(link).searchParams.get('utm_campaign')?.slice(0, 120) ?? '',
      destinationUrl: link,
      trackVisits: false
    });
  }

  function editDraft(change: Partial<Pick<SaveUtmQrCodeInput, 'title' | 'trackVisits'>>) {
    save.reset();
    setDraft((current) => current ? { ...current, ...change, requestId: crypto.randomUUID() } : null);
  }

  return <div className="tool-page">
    <header className="page-heading">
      <p className="eyebrow">Інструменти робочого простору</p>
      <h1>Генератор UTM-міток</h1>
    </header>

    <nav className="banner-tool-tabs" aria-label="Розділи генератора">
      <button type="button" className={!inLibrary ? 'active' : ''} aria-current={!inLibrary ? 'page' : undefined}
        onClick={() => setParams({})}><Icon name="qrCode" size={18} /> Генератор</button>
      <button type="button" className={inLibrary ? 'active' : ''} aria-current={inLibrary ? 'page' : undefined}
        onClick={() => { if (!inLibrary) openLibrary(); }}><Icon name="savedGrids" size={18} /> Бібліотека QR-кодів</button>
    </nav>

    {inLibrary ? <UtmQrLibrary selectedId={params.get('qr') ?? ''} onSelect={openLibrary}
      onDeleted={(id) => setParams((current) => current.get('qr') === id ? { tab: 'library' } : current, { replace: true })}
      onGenerate={() => setParams({})} onCopy={(value) => void copyLink(value)} />
      : <div className="utm-generator__layout">
      <form className="tool-panel" aria-labelledby="utm-generator-form-heading" onSubmit={generate} noValidate>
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
            <output className="code-output utm-generator__link" aria-label="Готова адреса з UTM-мітками" tabIndex={link ? 0 : undefined}>
              {link ?? 'Посилання з’явиться після генерації.'}
            </output>
            <button className="button button--secondary" type="button" disabled={!link}
              onClick={() => { if (link) void copyLink(link); }}>
              <Icon name="copy" size={17} /> Скопіювати
            </button>
          </div>
        </section>
        <section className="tool-panel" aria-labelledby="utm-generator-qr-heading">
          <header className="tool-panel__header">
            <h2 id="utm-generator-qr-heading">QR-код</h2>
          </header>
          <UtmQrPreview address={link}>
            <button className="button button--primary" type="button" disabled={!link} onClick={openSaveDialog}>
              <Icon name="save" size={17} /> Зберегти QR-код
            </button>
          </UtmQrPreview>
        </section>
      </div>
    </div>}

    {draft && <ModalDialog ariaLabelledBy="utm-qr-save-heading" eyebrow="Бібліотека QR-кодів" title="Зберегти QR-код"
      bodyClassName="utm-generator__stack" closeDisabled={save.isPending} onClose={() => setDraft(null)}
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending && draft.title.trim()) save.mutate({ ...draft, title: draft.title.trim() });
      }}
      footer={<>
        <button className="button button--secondary" type="button" disabled={save.isPending} onClick={() => setDraft(null)}>Скасувати</button>
        <button className="button button--primary" type="submit" disabled={save.isPending || !draft.title.trim()}>
          {save.isPending ? 'Зберігаємо…' : 'Зберегти'}
        </button>
      </>}>
      <label className="field">
        <span>Назва QR-коду</span>
        <input autoFocus required maxLength={120} value={draft.title} disabled={save.isPending}
          onChange={(event) => editDraft({ title: event.target.value })} placeholder="Наприклад, Зимова акція" />
      </label>
      <label className="utm-qr-save__tracking">
        <input type="checkbox" checked={draft.trackVisits} disabled={save.isPending} aria-describedby="utm-qr-tracking-hint"
          onChange={(event) => editDraft({ trackVisits: event.target.checked })} />
        <span>Відстежувати переходи</span>
      </label>
      <p id="utm-qr-tracking-hint" className="utm-qr-save__hint">
        {draft.trackVisits
          ? 'QR-код відкриває введену адресу з UTM-мітками. Переходи зараховуються на сторінках із підключеним єдиним скриптом Хорошопа.'
          : 'Прямий QR-код відкриває введену адресу з UTM-мітками.'}
      </p>
      {save.isError && <p className="form-message form-message--error" role="alert">{save.error.message}</p>}
    </ModalDialog>}
  </div>;
}
