import type { SupportMessage } from '../types/support-chat';
import { SupportMessageText, SupportProductCard } from './SupportProductCard';
import './SupportChatMessageContent.css';

export function SupportChatMessageContent({ message }: { message: SupportMessage }) {
  const survey = message.availabilitySurvey;
  if (survey) {
    return <div className="support-availability-card" aria-label="Запит про наявність">
      <header>
        <strong>Запит про наявність</strong>
        <a href={survey.product.url} target="_blank" rel="noreferrer">{survey.product.title}</a>
        {survey.product.article && <small>Артикул {survey.product.article}</small>}
      </header>
      <dl>{survey.answers.map((answer, index) => <div key={index}>
        <dt>{answer.question}</dt>
        {answer.selections.map((selection, optionIndex) => <dd key={optionIndex}>{selection}</dd>)}
        {answer.customAnswer && <dd><span>Свій варіант</span> {answer.customAnswer}</dd>}
      </div>)}</dl>
    </div>;
  }

  return <>
    <SupportMessageText body={message.body} productCards={message.productCards} />
    {message.productCards.map((card) => <SupportProductCard card={card} key={`${message.id}-${card.id}`} />)}
  </>;
}
