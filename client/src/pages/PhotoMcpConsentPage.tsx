import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { getPhotoMcpReturnPath, redirectToPhotoMcpClient } from '../auth/photo-mcp-auth';
import { AuthLayout } from '../components/AuthLayout';
import { Icon } from '../components/Icon';
import { LoadingScreen } from '../components/LoadingScreen';
import { ServiceUnavailableScreen } from '../components/ServiceUnavailableScreen';
import { api } from '../lib/api';
import '../styles/photo-mcp-consent.css';

export function PhotoMcpConsentPage() {
  const { id = '' } = useParams();
  const { status, user } = useAuth();
  const returnSearch = new URLSearchParams({ returnTo: `/mcp-connect/${id}` }).toString();
  const validRequest = Boolean(getPhotoMcpReturnPath(returnSearch));
  const request = useQuery({
    queryKey: ['photo-mcp-oauth-request', id],
    queryFn: () => api.horoshopPhotos.mcpOAuthRequest(id),
    enabled: validRequest && status === 'authenticated',
    retry: false
  });
  const decision = useMutation({
    mutationFn: (approved: boolean) => api.horoshopPhotos.decideMcpOAuthRequest(id, approved),
    onSuccess: (result) => redirectToPhotoMcpClient(result.redirectUrl)
  });

  if (status === 'loading') return <LoadingScreen />;
  if (status === 'unavailable') return <ServiceUnavailableScreen />;
  if (status === 'anonymous' && validRequest) return <Navigate to={`/login?${returnSearch}`} replace />;

  return <AuthLayout title="Підключення до Workspace" description="Надайте MCP-клієнту доступ до вибірок та фотографій товарів Хорошоп.">
    <div className="photo-mcp-consent">
      {validRequest && request.isPending && <p role="status">Перевіряємо запит на підключення…</p>}
      {(!validRequest || request.isError) && <>
        <div className="form-message form-message--error" role="alert">
          {request.error?.message || 'Запит на підключення недійсний.'}
        </div>
        <Link className="button button--secondary button--wide" to="/">Повернутися у Workspace</Link>
      </>}
      {request.data && <>
        <div className="photo-mcp-consent__client">
          <span className="photo-mcp-consent__icon"><Icon name="integrations" size={25} /></span>
          <div><small>Запит від MCP-клієнта</small><strong>{request.data.clientName}</strong>
            <span>{new URL(request.data.redirectUri).host}</span></div>
        </div>
        <div className="photo-mcp-consent__account">
          <Icon name="security" size={20} />
          <div><small>Обліковий запис Workspace</small><strong>{user?.email}</strong></div>
        </div>
        <section className="photo-mcp-consent__permissions">
          <h3>Дозволені дії</h3>
          <ul>
            <li><Icon name="check" size={18} /> Читати ваші вибірки товарів Хорошоп</li>
            <li><Icon name="check" size={18} /> Створювати, змінювати, видаляти вибірки та керувати спільним доступом у межах ваших прав</li>
            <li><Icon name="check" size={18} /> Переглядати параметри модифікацій і передавати підтверджені зміни до Хорошопа за наявності доступу</li>
            <li><Icon name="check" size={18} /> Передавати знайдені посилання у Photo Parser</li>
            <li><Icon name="check" size={18} /> Переглядати прогрес пошуку та підготовки фото</li>
          </ul>
          <p>Публікація фотографій у Хорошоп доступна через ваш робочий простір. Підтверджуйте підключення лише для клієнта, який ви відкрили.</p>
        </section>
        {decision.error && <div className="form-message form-message--error" role="alert">{decision.error.message}</div>}
        <div className="photo-mcp-consent__actions">
          <button className="button button--primary button--wide" type="button" disabled={decision.isPending}
            onClick={() => decision.mutate(true)}>
            {decision.isPending && decision.variables === true ? 'Підключаємо…' : 'Дозволити доступ'}
          </button>
          <button className="button button--secondary button--wide" type="button" disabled={decision.isPending}
            onClick={() => decision.mutate(false)}>
            {decision.isPending && decision.variables === false ? 'Скасовуємо…' : 'Відхилити'}
          </button>
        </div>
        <p className="photo-mcp-consent__note">Доступ можна відкликати у вкладці «Підключення MCP».</p>
      </>}
    </div>
  </AuthLayout>;
}
