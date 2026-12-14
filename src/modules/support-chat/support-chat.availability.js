import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

const itemId = z.string().uuid();
const optionSchema = z.object({ id: itemId, label: z.string().trim().min(1).max(160) });
const hasUniqueIds = (items) => new Set(items.map((item) => item.id)).size === items.length;
const defaultQuestions = [{
  id: '76a44fa9-40d2-4d84-84be-e211beaf67a9',
  prompt: 'Що вас цікавить?',
  mode: 'single',
  options: [
    { id: '6ba5bf30-8d75-4d32-8f72-d06b6050aa12', label: 'Коли товар з’явиться в наявності' },
    { id: '1f2124cd-b58e-4d9c-ae2a-f45d64453267', label: 'Які схожі товари є в наявності' }
  ]
}];

export const availabilitySurveyQuestionsSchema = z.array(z.object({
  id: itemId,
  prompt: z.string().trim().min(1).max(240),
  mode: z.enum(['single', 'multiple']),
  options: z.array(optionSchema).max(12).refine(hasUniqueIds)
})).max(12).refine(hasUniqueIds);

export const availabilitySurveySubmissionSchema = z.object({
  version: z.string().regex(/^[a-f0-9]{64}$/u),
  product: z.object({
    url: z.string().trim().min(1).max(2000),
    title: z.string().trim().min(1).max(240),
    article: z.string().trim().max(160)
  }),
  answers: z.array(z.object({
    questionId: itemId,
    optionIds: z.array(itemId).max(12).refine((ids) => new Set(ids).size === ids.length),
    customAnswer: z.string().trim().max(500)
  })).min(1).max(12)
});

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function serializeAvailabilitySurvey(storedQuestions) {
  const parsed = availabilitySurveyQuestionsSchema.safeParse(storedQuestions ?? defaultQuestions);
  const questions = parsed.success ? parsed.data : [];
  return { version: digest(questions), questions };
}

export function availabilitySubmissionHash(submission, pageUrl) {
  const answers = submission.answers.map((answer) => [answer.questionId, [...answer.optionIds].sort(), answer.customAnswer]);
  answers.sort(([left], [right]) => left.localeCompare(right));
  return digest([submission.version, pageUrl, submission.product.title, submission.product.article, answers]);
}

export function createAvailabilitySurveyMessage(submission, questions, pageUrl, requestHash) {
  const configured = serializeAvailabilitySurvey(questions);
  if (!configured.questions.length || submission.version !== configured.version) {
    throw new AppError(409, 'SUPPORT_SURVEY_CHANGED', 'Опитування оновилося. Перевірте запитання й надішліть відповіді ще раз.');
  }

  const submitted = new Map(submission.answers.map((answer) => [answer.questionId, answer]));
  const invalidAnswers = () => new AppError(422, 'SUPPORT_SURVEY_ANSWERS', 'Перевірте відповіді на всі запитання.');
  if (submitted.size !== configured.questions.length || submitted.size !== submission.answers.length) throw invalidAnswers();
  const answers = configured.questions.map((question) => {
    const answer = submitted.get(question.id);
    if (!answer) throw invalidAnswers();
    const selections = question.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label);
    if (selections.length !== answer.optionIds.length) throw invalidAnswers();
    const answerCount = selections.length + Number(Boolean(answer.customAnswer));
    if (!answerCount || (question.mode === 'single' && answerCount !== 1)) throw invalidAnswers();
    return { question: question.prompt, selections, customAnswer: answer.customAnswer };
  });

  const product = { ...submission.product, url: pageUrl };
  const body = ['Запит про наявність', product.title, product.article && `Артикул ${product.article}`, product.url,
    ...answers.map((answer) => [answer.question, ...answer.selections,
      answer.customAnswer && `Свій варіант · ${answer.customAnswer}`].filter(Boolean).join('\n'))
  ].filter(Boolean).join('\n\n').slice(0, 5000);
  return { body, snapshot: { product, answers, requestHash } };
}
