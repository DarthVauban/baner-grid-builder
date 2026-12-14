import type { SupportAvailabilityQuestion } from '../types/support-chat';
import { StyledSelect } from './StyledSelect';

const choiceModes = [
  { value: 'single', label: 'Одна відповідь' },
  { value: 'multiple', label: 'Кілька відповідей' }
] satisfies { value: SupportAvailabilityQuestion['mode']; label: string }[];

export function SupportAvailabilitySurveySettings({ questions, onChange }: {
  questions: SupportAvailabilityQuestion[];
  onChange: (questions: SupportAvailabilityQuestion[]) => void;
}) {
  function updateQuestion(id: string, changes: Partial<SupportAvailabilityQuestion>) {
    onChange(questions.map((question) => question.id === id ? { ...question, ...changes } : question));
  }

  function moveQuestion(index: number, target: number) {
    const next = [...questions];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  return <section className="online-support-card online-support-survey-settings">
    <header><h2>Опитування про наявність</h2></header>
    <p>Покупець бачить ці запитання, коли відкриває чат кнопкою «Запитати про наявність». «Свій варіант» є в кожному запитанні.</p>
    {questions.map((question, index) => <fieldset key={question.id} className="online-support-survey-settings__question">
      <legend>Запитання {index + 1}</legend>
      <label className="field"><span>Текст запитання</span>
        <input value={question.prompt} onChange={(event) => updateQuestion(question.id, { prompt: event.target.value })}
          maxLength={240} pattern={String.raw`.*\S.*`} required />
      </label>
      <div className="field"><span>Тип відповіді</span>
        <StyledSelect ariaLabel={`Тип відповіді, запитання ${index + 1}`} options={choiceModes} value={question.mode}
          onChange={(mode) => updateQuestion(question.id, { mode })} />
      </div>
      {question.options.map((option, optionIndex) => <div className="online-support-survey-settings__option" key={option.id}>
        <label className="field"><span>Варіант {optionIndex + 1}</span>
          <input value={option.label} onChange={(event) => updateQuestion(question.id, {
            options: question.options.map((item) => item.id === option.id ? { ...item, label: event.target.value } : item)
          })} maxLength={160} pattern={String.raw`.*\S.*`} required />
        </label>
        <button className="button button--secondary" type="button" aria-label={`Видалити варіант ${optionIndex + 1}`}
          onClick={() => updateQuestion(question.id, { options: question.options.filter((item) => item.id !== option.id) })}>Видалити</button>
      </div>)}
      <div className="online-support-survey-settings__actions">
        <button className="button button--secondary" type="button" disabled={question.options.length >= 12}
          onClick={() => updateQuestion(question.id, { options: [...question.options, { id: crypto.randomUUID(), label: '' }] })}>Додати варіант</button>
        <button className="button button--secondary" type="button" disabled={index === 0}
          aria-label={`Перемістити запитання ${index + 1} вище`} onClick={() => moveQuestion(index, index - 1)}>Вище</button>
        <button className="button button--secondary" type="button" disabled={index === questions.length - 1}
          aria-label={`Перемістити запитання ${index + 1} нижче`} onClick={() => moveQuestion(index, index + 1)}>Нижче</button>
        <button className="button button--secondary" type="button"
          onClick={() => onChange(questions.filter((item) => item.id !== question.id))}>Видалити запитання</button>
      </div>
    </fieldset>)}
    <button className="button button--secondary" type="button" disabled={questions.length >= 12}
      onClick={() => onChange([...questions, { id: crypto.randomUUID(), prompt: '', mode: 'single', options: [] }])}>Додати запитання</button>
  </section>;
}
