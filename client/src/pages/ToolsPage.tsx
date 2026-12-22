import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { horoshopSelectionDestinations, horoshopWidgetTools, toolCategories, tools, workspaceSections } from '../lib/tools';
import { SmartSearchEntry } from '../search/SmartSearchEntry';

export function ToolsPage() {
  const queryClient = useQueryClient();
  const [showRecovery, setShowRecovery] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const catalog = useQuery({
    queryKey: ['tool-catalog'],
    queryFn: ({ signal }) => api.users.toolCatalog(signal),
    staleTime: 30_000,
    gcTime: 30 * 60_000,
    retry: 1,
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
    refetchOnReconnect: true
  });

  useEffect(() => {
    if (!catalog.isLoading) {
      setShowRecovery(false);
      return undefined;
    }

    const timeout = globalThis.setTimeout(() => setShowRecovery(true), 8_000);
    return () => globalThis.clearTimeout(timeout);
  }, [catalog.isLoading, loadAttempt]);

  const restartCatalog = async () => {
    setShowRecovery(false);
    setLoadAttempt((attempt) => attempt + 1);
    await queryClient.cancelQueries({ queryKey: ['tool-catalog'] });
    await catalog.refetch({ cancelRefetch: true });
  };
  const accessByTool = new Map(catalog.data?.tools.map((item) => [item.toolId, item]));
  const showSelectionAccessHint = accessByTool.get('horoshop_selections')?.granted === false &&
    horoshopSelectionDestinations.some(({ id }) => accessByTool.get(id)?.granted);
  const newerCatalog = catalog.data?.tools.some((item) => item.granted && !tools.some(({ id }) => id === item.toolId));
  const visibleTools = [
    ...tools.map((tool) => ({ ...tool, accessToolId: tool.id, key: tool.id })),
    ...workspaceSections.map((tool) => ({ ...tool, key: tool.id }))
  ]
    .filter((tool) => !['chat', 'store_map'].includes(tool.id))
    .filter((tool) => tool.showInTools !== false)
    .filter((tool) => accessByTool.get(tool.accessToolId)?.granted ||
      (tool.id === 'horoshop_selections' && showSelectionAccessHint));
  const visibleCategories = toolCategories
    .filter((category) => category.id !== 'horoshop_widgets')
    .map((category) => ({
      ...category,
      tools: visibleTools.filter((tool) => tool.category === category.id)
    }))
    .filter((category) => category.tools.length > 0);
  const visibleWidgets = horoshopWidgetTools.filter((widget) => accessByTool.get(widget.accessToolId)?.granted);

  return (
    <div className="tools-page">
      <header className="page-heading">
        <p className="eyebrow">Робочий простір</p>
        <h1>Інструменти</h1>
        <p>Усі доступні робочі інструменти зібрані в одному місці. Набір може відрізнятися залежно від наданих вам доступів.</p>
      </header>

      <SmartSearchEntry />

      {newerCatalog && <div className="task-list-state" role="status">
        <p>У каталозі з’явилися нові інструменти. Оновіть сторінку, щоб їх побачити.</p>
        <button className="button button--secondary" type="button" onClick={() => window.location.reload()}>Оновити сторінку</button>
      </div>}

      {catalog.isLoading && <div className="task-list-state"><span className="loading-screen__pulse" /><p>{showRecovery ? 'Завантаження триває довше, ніж зазвичай.' : 'Завантажуємо інструменти…'}</p>{showRecovery && <button className="button button--secondary task-list-state__action" type="button" onClick={() => void restartCatalog()}>Перезапустити завантаження</button>}</div>}
      {catalog.isError && <div className="task-list-state task-list-state--error"><p>Не вдалося завантажити доступні інструменти.</p><button className="button button--secondary task-list-state__action" type="button" onClick={() => void restartCatalog()}>Спробувати ще</button></div>}
      {!catalog.isLoading && !catalog.isError && !newerCatalog && !visibleTools.length && <div className="task-list-state"><span className="task-list-state__icon"><Icon name="tools" size={28} /></span><h2>Немає доступних інструментів</h2><p>Зверніться до адміністратора, щоб отримати потрібні доступи.</p></div>}

      {visibleTools.length > 0 && (
        <section className="tools-catalog" aria-label="Доступні інструменти">
          {visibleWidgets.length > 0 && <Link className="tool-category tool-category--link" to="/tools/horoshop-widgets">
            <span className="tool-category__icon"><Icon name="storefront" size={21} /></span>
            <span className="tool-category__copy"><strong>Віджети для Хорошопа</strong><small>Спільний код встановлення та налаштування віджетів · {visibleWidgets.length}</small></span>
            <span className="tool-category__arrow" aria-hidden="true"><Icon name="arrow" size={18} /></span>
          </Link>}
          {visibleCategories.map((category) => (
            <details className="tool-category" key={category.id}>
              <summary className="tool-category__summary">
                <span className="tool-category__icon"><Icon name={category.icon} size={21} /></span>
                <span className="tool-category__copy">
                  <strong>{category.name}</strong>
                  <small>{category.description} · {category.tools.length}</small>
                </span>
                <span className="tool-category__arrow" aria-hidden="true"><Icon name="arrow" size={18} /></span>
              </summary>
              <div className="tool-category__menu">
                {category.tools.map((tool) => {
                  const state = accessByTool.get(tool.accessToolId);
                  const description = !state?.granted ? 'Попросіть адміністратора надати доступ до вибірок.'
                    : state.blockedByTwoFactor ? 'Потрібно увімкнути 2FA у профілі.' : tool.description;
                  const content = (
                    <>
                      <span className="tool-catalog-card__icon"><Icon name={tool.icon} size={21} /></span>
                      <span><strong>{tool.name}</strong><small>{description}</small></span>
                      <span className="tool-catalog-card__arrow"><Icon name={state?.accessible ? 'arrow' : 'security'} size={17} /></span>
                    </>
                  );

                  if (state?.accessible) {
                    return <Link className="tool-catalog-card" to={tool.path} key={tool.key}>{content}</Link>;
                  }

                  return <article className="tool-catalog-card tool-catalog-card--disabled" aria-disabled="true" key={tool.key}>{content}</article>;
                })}
              </div>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
