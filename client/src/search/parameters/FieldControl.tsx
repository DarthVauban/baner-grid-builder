import { useId, useState } from 'react';
import { StyledSelect } from '../../components/StyledSelect';
import type { ParameterField } from '../../types/horoshop-parameters';

interface Props {
  field: ParameterField;
  sku: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

function MultiChoice({ field, value, disabled, onChange, label }: Props & { label: string }) {
  const [search, setSearch] = useState('');
  const chosen = new Set(value.split(';').map(part => part.trim()).filter(Boolean));
  const available = [...new Set([...chosen, ...field.options])].filter((v) =>
    v.toLocaleLowerCase('uk-UA').includes(search.toLocaleLowerCase('uk-UA')));
  const custom = !field.dictionary && !available.length && search.trim() && !search.includes(';');
  if (custom) available.push(search.trim());
  return <details className="mp-multi">
    <summary aria-label={label}>{[...chosen].join('; ') || 'Оберіть значення'}</summary>
    <input type="search" aria-label={'Пошук · ' + label} placeholder="Пошук" value={search}
      onChange={(event) => setSearch(event.target.value)} />
    <div>{available.map((option) => <label className="gs-item" key={option}>
      <input type="checkbox" checked={chosen.has(option)} disabled={disabled || !!field.dictionary && !field.options.includes(option) && !chosen.has(option)}
        onChange={(event) => {
          if (event.target.checked) chosen.add(option);
          else chosen.delete(option);
          onChange([...chosen].sort().join('; '));
        }} />{option}
    </label>)}</div>
  </details>;
}

export function FieldControl(props: Props) {
  const { field, sku, value, disabled, onChange } = props;
  const listId = useId();
  const label = field.label + ' · ' + sku;
  if (!field.editable) return <output aria-label={label}>{field.value || 'Не заповнено'}</output>;
  if ((field.type === 'multi' && !field.options.length) ||
      (field.type === 'select' && (!field.dictionary || !field.options.length))) {
    return <>
      <input list={field.options.length ? listId : undefined} aria-label={label} value={value} disabled={disabled}
        maxLength={field.type === 'multi' ? 4000 : 500}
        placeholder={field.type === 'multi' ? 'Значення 1; Значення 2' : 'Введіть значення'}
        onChange={event => onChange(event.target.value)} />
      {!!field.options.length && <datalist id={listId}>{field.options.map(item => <option key={item} value={item} />)}</datalist>}
    </>;
  }
  if (field.type === 'multi') return <MultiChoice {...props} label={label} />;
  if (['color', 'select', 'boolean'].includes(field.type)) {
    const options = [...new Set([...field.options, ...(value ? [value] : [])])].map((item) => {
      const hex = field.swatches[item] || (/^#[a-fA-F0-9]{6}$|^[a-zA-Z]+$/.test(item) ? item : '');
      return { value: item, label: item, disabled: !field.options.includes(item),
        icon: field.type === 'color' && hex ? <i aria-hidden className="mp-swatch" style={{ backgroundColor: hex }} /> : undefined };
    });
    return <StyledSelect ariaLabel={label} value={value} disabled={disabled} searchable={field.type !== 'boolean'}
      placeholder="Оберіть значення" options={options} onChange={onChange} />;
  }
  const common = { 'aria-label': label, value, disabled, placeholder: 'Введіть значення',
    onBlur: () => { if (value.trim() !== value) onChange(value.trim()); } };
  if (field.type === 'textarea') return <textarea {...common} rows={3} maxLength={4000}
    onChange={(event) => onChange(event.target.value)} />;
  return <input {...common} type={field.type === 'number' ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined}
    maxLength={500} onChange={(event) => onChange(event.target.value)} />;
}
