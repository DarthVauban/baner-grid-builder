import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { StyledSelect } from '../../components/StyledSelect';
import { api } from '../../lib/api';
import type { RegistryField } from '../../types/horoshop-parameters';

export function StandardForm({ item, close }: { item: RegistryField; close: (success: boolean) => void }) {
  const [sample, setSample] = useState<string>();
  const [aliases, setAliases] = useState<string>();
  const query = useQuery({
    queryKey: ['parameter-registry', 'standard', item.template, item.key],
    queryFn: ({ signal }) => api.horoshopParameters.audit(item.template, item.key, signal),
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0
  });
  const data = query.data;
  const text = aliases ?? data?.aliases.map(pair => pair.from + ' → ' + pair.to).join('\n') ?? '';
  const value = sample ?? data?.sample ?? '';
  const save = useMutation({
    mutationFn: async () => {
      if (!data) throw new Error('Оновіть довідник.');
      const pairs = text.split('\n').filter(s => s.trim()).map(line => {
        const parts = line.split('→').map(s => s.trim());
        if (parts.length !== 2 || !parts.every(Boolean)) throw new Error('Вкажіть відповідник через → у кожному рядку.');
        return { from: parts[0], to: parts[1] };
      });
      return api.horoshopParameters.standard({ generation: data.generation, revision: data.revision,
        key: item.key, template: item.template, sample: value || undefined, aliases: pairs });
    },
    onSuccess: () => close(true)
  });
  return <form className="gs-panel mp-settings" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
    <div><small>{item.template} · {item.key}</small><h2>{item.label}</h2></div>
    {query.isPending && <p role="status">Звіряємо значення…</p>}
    {data && <>
      <div className="mp-choice">Еталон формату
        <StyledSelect ariaLabel="Еталон формату" searchable value={value} onChange={setSample}
          options={[{ value: '', label: 'Визначати за прикладами шаблону' },
            ...Array.from(new Set([...data.options, ...data.observed])).map(s => ({ value: s, label: s }))]} />
      </div>
      <small>Еталон визначає написання одиниць і пробіли. Якщо формат неоднозначний, поле буде пропущено.</small>
      <label>Відповідники, по одному в рядку<textarea rows={5} placeholder="120Hz → 120 Гц"
        value={text} onChange={e => setAliases(e.target.value)} /></label>
      <small>Після стрілки вкажіть наявне значення. Правило діятиме на весь шаблон для наступних завдань.</small>
      <div><h3>Можливі дублікати · {data.duplicates.length}</h3>
        {data.duplicates.map(group => <p className="mp-duplicates" key={group[0]}>{group.join('  /  ')}</p>)}
        <small>Перевірка не змінює записи Хорошопа та довідника.</small></div>
    </>}
    {(query.error || save.error) && <p role="alert">{(query.error || save.error)?.message}</p>}
    <div className="gs-actions">
      <button type="submit" className="button button--primary" disabled={!data || save.isPending}>Зберегти стандарт</button>
      <button type="button" className="gs-link" disabled={save.isPending} onClick={() => close(false)}>Скасувати</button>
    </div>
  </form>;
}
