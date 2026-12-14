import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupportAvailabilityAnswer, SupportAvailabilityProduct, SupportAvailabilitySurvey } from '../types/support-chat';

export function SupportAvailabilitySurveyForm({ survey, product, notice, onSubmit, onSkip }: {
  survey: SupportAvailabilitySurvey;
  product: SupportAvailabilityProduct;
  notice: string;
  onSubmit: (answers: SupportAvailabilityAnswer[], clientMessageId: string) => Promise<void>;
  onSkip: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, SupportAvailabilityAnswer>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const submission = useRef<{ value: string; id: string } | null>(null);
  const answers = survey.questions.map(({ id }) => draft[id] || { questionId: id, optionIds: [], customAnswer: '' });
  const complete = answers.every((answer) => answer.optionIds.length || answer.customAnswer.trim());

  useEffect(() => { headingRef.current?.focus(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || !complete) return;
    const payload = answers.map((answer) => ({ ...answer, customAnswer: answer.customAnswer.trim() }));
    const value = JSON.stringify(payload);
    if (submission.current?.value !== value) submission.current = { value, id: crypto.randomUUID() };
    setSending(true);
    setError('');
    try {
      await onSubmit(payload, submission.current.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не вдалося надіслати відповіді.');
    } finally {
      setSending(false);
    }
  }

  return <form className="support-availability-form" onSubmit={(event) => void submit(event)}>
    <div className="support-availability-form__intro">
      <h2 ref={headingRef} tabIndex={-1}>Запит про наявність</h2>
      <p>{product.title}</p>
      {product.article && <small>Артикул {product.article}</small>}
    </div>
    {survey.questions.map((question, index) => {
      const answer = answers[index];
      const update = (changes: Partial<SupportAvailabilityAnswer>) => setDraft((current) => ({
        ...current, [question.id]: { ...answer, ...changes }
      }));
      const single = question.mode === 'single';
      return <fieldset key={question.id} disabled={sending}>
        <legend>{question.prompt}</legend>
        {question.options.map((option) => <label key={option.id} className="support-availability-form__option">
          <input type={single ? 'radio' : 'checkbox'} name={question.id} checked={answer.optionIds.includes(option.id)}
            onChange={(event) => update(single ? { optionIds: [option.id], customAnswer: '' } : {
              optionIds: event.target.checked ? [...answer.optionIds, option.id] : answer.optionIds.filter((id) => id !== option.id)
            })} />
          <span>{option.label}</span>
        </label>)}
        <label className="support-availability-form__custom">
          <span>Свій варіант</span>
          <textarea rows={2} maxLength={500} value={answer.customAnswer}
            onChange={(event) => update({ customAnswer: event.target.value,
              optionIds: single && event.target.value.trim() ? [] : answer.optionIds })} />
        </label>
      </fieldset>;
    })}
    {(error || notice) && <p className="support-availability-form__error" role="alert">{error || notice}</p>}
    <div className="support-availability-form__actions">
      <button type="submit" disabled={sending || !complete}>{sending ? 'Надсилаємо…' : 'Надіслати менеджеру'}</button>
      <button type="button" onClick={onSkip} disabled={sending}>Перейти до чату</button>
    </div>
  </form>;
}
