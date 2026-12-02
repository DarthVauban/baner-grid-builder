import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ModalDialog } from '../../components/ModalDialog';
import { StyledSelect } from '../../components/StyledSelect';
import type { DescriptionBlockSettings } from '../../types/horoshop-product-fields';

const numberFields = [
  { key: 'fontSize', label: 'Розмір шрифту', max: 72 },
  { key: 'borderWidth', label: 'Товщина рамки', max: 12 },
  { key: 'borderRadius', label: 'Заокруглення', max: 64 },
  { key: 'paddingX', label: 'Внутрішній відступ по боках', max: 64 },
  { key: 'paddingY', label: 'Внутрішній відступ зверху й знизу', max: 64 },
  { key: 'marginBottom', label: 'Відступ під блоком', max: 64 }
] as const;

const colorFields = [
  { key: 'textColor', label: 'Текст', fallback: '#252c36', emptyLabel: 'Успадкований' },
  { key: 'backgroundColor', label: 'Фон', fallback: '#f5f7fa', emptyLabel: 'Прозорий' },
  { key: 'borderColor', label: 'Рамка', fallback: '#d4dae1', emptyLabel: 'Колір тексту' }
] as const;

function DescriptionColorField({ label, value, fallback, emptyLabel, onChange }: {
  label: string;
  value: string | null;
  fallback: string;
  emptyLabel: string;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const pickerColor = (value ?? fallback).replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu, '#$1$1$2$2$3$3');
  return <div className="product-fields-description-color">
    <label htmlFor={id}>{label}</label>
    <div>
      <input id={id} type="color" value={pickerColor} onChange={(event) => onChange(event.target.value)} />
      <span>{value ?? emptyLabel}</span>
      <button type="button" className="hp-link" onClick={() => onChange(value ? null : fallback)}
        aria-label={value ? `Скинути колір «${label}»` : `Задати колір «${label}»`}>{value ? 'Скинути' : 'Задати'}</button>
    </div>
  </div>;
}

export function DescriptionBlockPreview({ settings, sampleBody = false }: {
  settings: DescriptionBlockSettings;
  sampleBody?: boolean;
}) {
  return <div className="product-fields-description-preview">
    <p style={{
      fontSize: settings.fontSize || undefined,
      fontWeight: settings.fontWeight,
      color: settings.textColor ?? undefined,
      backgroundColor: settings.backgroundColor ?? undefined,
      border: settings.borderWidth ? `${settings.borderWidth}px solid ${settings.borderColor ?? 'currentColor'}` : undefined,
      borderRadius: settings.borderRadius,
      padding: `${settings.paddingY}px ${settings.paddingX}px`,
      margin: `0 0 ${settings.marginBottom}px`
    }}>{settings.text.trim() || 'Текст блока'}</p>
    {sampleBody && <p className="product-fields-description-sample">Далі йде ваш опис товару.</p>}
  </div>;
}

export function DescriptionBlockSettingsDialog({ settings, conditionOptions, onSave, onClose }: {
  settings: DescriptionBlockSettings;
  conditionOptions: string[];
  onSave: (values: DescriptionBlockSettings) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const save = useMutation({ mutationFn: onSave });
  const valid = Boolean(draft.text.trim()) && (!draft.enabled || conditionOptions.includes(draft.usedCondition));
  const titleId = useId();

  function change<K extends keyof DescriptionBlockSettings>(key: K, value: DescriptionBlockSettings[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    save.reset();
  }

  return <ModalDialog
    ariaLabelledBy={titleId} eyebrow="Службові поля товарів" title="Блок стану в описі"
    className="product-fields-description-modal" onClose={onClose} closeDisabled={save.isPending}
    onSubmit={(event) => {
      event.preventDefault();
      if (valid && !save.isPending) save.mutate({ ...draft, text: draft.text.trim() });
    }}
    footer={<>
      <button className="button button--secondary" type="button" disabled={save.isPending} onClick={onClose}>Скасувати</button>
      <button className="button button--primary" type="submit" disabled={!valid || save.isPending}>
        {save.isPending ? 'Зберігаємо…' : 'Зберегти налаштування'}
      </button>
    </>}
  >
    <fieldset className="product-fields-description-fields" disabled={save.isPending}>
      <label className="product-fields-description-toggle">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => change('enabled', event.target.checked)} />
        <span>Автоматично додавати блок для вживаних товарів</span>
      </label>
      <p className="hp-note">Блок розміщується на початку українського опису після підтвердження стану в Хорошопі.</p>
      <div className="product-fields-description-editor">
        <div className="product-fields-description-controls">
          <label className="product-fields-description-field"><span>Стан вживаного товару</span>
            <StyledSelect ariaLabel="Стан вживаного товару" value={draft.usedCondition} disabled={save.isPending}
              options={conditionOptions.map((value) => ({ value, label: value }))}
              onChange={(value) => change('usedCondition', value)} placeholder="Виберіть стан" />
          </label>
          <label className="product-fields-description-field"><span>Текст блока</span>
            <input type="text" required maxLength={500} value={draft.text}
              onChange={(event) => change('text', event.target.value)} />
          </label>
          <label className="product-fields-description-field"><span>Накреслення</span>
            <StyledSelect ariaLabel="Накреслення" value={draft.fontWeight} disabled={save.isPending}
              options={[{ value: 'normal', label: 'Звичайне' }, { value: 'bold', label: 'Жирне' }]}
              onChange={(value) => change('fontWeight', value)} />
          </label>
          <div className="product-fields-description-numbers">
            {numberFields.map(({ key, label, max }) => <label className="product-fields-description-field" key={key}>
              <span>{label}</span>
              <span className="product-fields-description-number">
                <input type="number" min={0} max={max} step={1} value={draft[key]}
                  aria-describedby={key === 'fontSize' ? `${titleId}-font-help` : undefined}
                  onChange={(event) => change(key, Number(event.target.value))} />
                <span aria-hidden="true">px</span>
              </span>
            </label>)}
          </div>
          <p id={`${titleId}-font-help`} className="hp-note">Розмір шрифту 0 успадковує розмір з опису.</p>
          <div className="product-fields-description-colors">
            {colorFields.map(({ key, ...field }) => <DescriptionColorField key={key} {...field} value={draft[key]}
              onChange={(value) => change(key, value)} />)}
          </div>
        </div>
        <section className="product-fields-description-example" aria-label="Попередній перегляд оформлення">
          <h3>Попередній перегляд оформлення</h3>
          <DescriptionBlockPreview settings={draft} sampleBody />
        </section>
      </div>
      {save.error && <p className="hf-error" role="alert">{save.error.message}</p>}
    </fieldset>
  </ModalDialog>;
}
