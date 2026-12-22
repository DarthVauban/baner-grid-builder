import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StyledSelect } from '../../components/StyledSelect';
import { api } from '../../lib/api';
import type { ParameterSelectionResult, ProductSelectionResult, SelectionTool } from '../../types/horoshop-selections';
import { SelectionBuilder } from './SelectionBuilder';
import '../../styles/horoshop-selections.css';

type PickerProps = {
  disabled?: boolean;
  photo?: { id: string; name: string };
} & ({ tool: 'photos'; onPhoto: (id: string) => void } |
  { tool: 'parameters'; onParameters: (data: ParameterSelectionResult) => void } |
  { tool: Exclude<SelectionTool, 'photos' | 'parameters'>; onProducts: (data: ProductSelectionResult) => void });

export function SelectionPicker(props: PickerProps) {
  // The route guard refreshes this query and all destination actions recheck permissions server-side.
  const access = useQuery({ queryKey: ['tool-access'], queryFn: ({ signal }) => api.users.toolAccess(signal), enabled: false });
  return access.data?.includes('horoshop_selections') ? <Picker {...props} /> : null;
}

function Picker(props: PickerProps) {
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [id, setId] = useState(params.get('globalSelection') || '');
  const [copy, setCopy] = useState<{ id: string; name: string }>();
  const list = useQuery({ queryKey: ['horoshop-selections'], queryFn: api.horoshopSelections.list });
  const current = list.data?.find((row) => row.id === id);
  const invalidate = () => void client.invalidateQueries({ queryKey: ['horoshop-selections'] });
  const apply = useMutation({
    mutationFn: (fresh: boolean) => fresh ? api.horoshopSelections.apply(id, props.tool, true)
      : api.horoshopSelections.apply(id, props.tool),
    onSuccess: (data) => {
      if ('photoSelectionId' in data && props.tool === 'photos') props.onPhoto(data.photoSelectionId);
      if ('selectionId' in data && props.tool === 'parameters') props.onParameters(data);
      if ('productIds' in data && props.tool !== 'photos' && props.tool !== 'parameters') props.onProducts(data);
      invalidate();
    }
  });
  const busy = props.disabled || apply.isPending;
  return <section className="gs-panel gs-picker" aria-label="Глобальні вибірки">
    <div className="gs-actions">
      <label className="gs-grow"><span>Вибірка товарів</span>
        <StyledSelect searchable ariaLabel="Глобальна вибірка" value={id} disabled={busy || !list.data?.length}
          placeholder={list.isLoading ? 'Завантажуємо…' : list.data?.length ? 'Оберіть вибірку' : 'Немає збережених вибірок'}
          options={(list.data || []).map((row) => ({ value: row.id,
            label: [row.pinned && '★', row.isNew && 'Нова', row.name, row.mode === 'dynamic' && 'Динамічна',
              !row.owned && row.owner, row.itemCount + ' поз.'].filter(Boolean).join(' · ') }))}
          onChange={(value) => { setId(value); apply.reset(); }} />
      </label>
      <button className="button button--secondary" type="button" disabled={!current || busy}
        onClick={() => apply.mutate(false)}>{apply.isPending ? 'Застосовуємо…' : 'Застосувати вибірку'}</button>
      {props.photo && <button type="button" disabled={busy} className="gs-link" onClick={() => setCopy(props.photo)}>Зберегти чергу як вибірку</button>}
      <Link className="gs-link" to="/tools/horoshop-selections">Усі вибірки</Link>
    </div>
    {current && <small>{current.itemCount} позицій · {current.productCount} товарів
      {props.tool === 'parameters' && ' · Кожна модифікація редагується окремо.'}
      {props.tool === 'photos' && ' · Відкриється ваша робоча черга. Повторне застосування відновлює наявну чергу.'}</small>}
    {current && props.tool !== 'photos' && props.tool !== 'parameters' && current.partialProductCount > 0 && <p className="gs-note" role="status">
      Для {current.partialProductCount} товарів вибрано частину модифікацій. Тут зміни стосуватимуться всіх модифікацій цих товарів.</p>}
    {apply.data && 'photoSelectionId' in apply.data &&
      <div className="gs-actions">
        <small role="status">{apply.data.resumed ? 'Відновлено збережену чергу фото. Її склад може відрізнятися від поточного.' : 'Створено окрему чергу фото.'}</small>
        {apply.data.resumed && <button className="gs-link" type="button" disabled={busy}
          onClick={() => apply.mutate(true)}>Створити актуальну чергу й зберегти попередню</button>}
      </div>}
    {apply.data && 'productIds' in apply.data && <small role="status">Застосовано до {apply.data.productIds.length} товарів.</small>}
    {(list.error || apply.error) && <p role="alert">{(list.error || apply.error)?.message}</p>}
    {copy && <SelectionBuilder photo={copy} onCancel={() => setCopy(undefined)} onSaved={() => { setCopy(undefined); invalidate(); }} />}
  </section>;
}
