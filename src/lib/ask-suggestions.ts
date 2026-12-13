import { readableReference } from "./readable-reference";

/** The questions Ask suggests for a verse (#442), grouped by topic (#529). */
const QUESTION_TOPICS = [
  { id: "meaning", label: "Meaning" }, { id: "context", label: "Context" }, { id: "people-places", label: "People & places" },
  { id: "words", label: "Words" }, { id: "for-today", label: "For today" },
] as const;
export type QuestionTopic = (typeof QUESTION_TOPICS)[number]["id"];
export function isQuestionTopic(value: unknown): value is QuestionTopic { return QUESTION_TOPICS.some((topic) => topic.id === value); }

export function suggestedQuestions(bookName: string, chapter: number, verse: number): { topic: QuestionTopic; text: string }[] {
  const reference = readableReference(`${bookName} ${chapter}:${verse}`);
  const historicalContext = `What is the historical context of ${reference}?`;
  const firstVerse = verse <= 1;
  return [
    { topic: "meaning", text: `What does ${reference} mean?` },
    { topic: "meaning", text: firstVerse ? historicalContext : `Summarize ${readableReference(`${bookName} ${chapter}`)} so far` },
    { topic: "meaning", text: `Why does ${reference} matter?` }, { topic: "context", text: `What leads up to ${reference}?` },
    ...(firstVerse ? [] : [{ topic: "context" as const, text: historicalContext }]),
    { topic: "context", text: `Who wrote ${bookName}, and for whom?` },
    { topic: "people-places", text: `Who is in ${reference}?` },
    { topic: "people-places", text: `Where does ${reference} take place?` },
    { topic: "words", text: `What do the key words in ${reference} mean in the original language?` },
    { topic: "words", text: `How do other translations word ${reference}?` },
    { topic: "for-today", text: `How can I apply ${reference} today?` },
    { topic: "for-today", text: `What can I pray about from ${reference}?` },
  ];
}

export function questionsByTopic(bookName: string, chapter: number, verse: number): { id: QuestionTopic; label: string; questions: string[] }[] {
  const questions = suggestedQuestions(bookName, chapter, verse);
  return QUESTION_TOPICS.map(({ id, label }) => ({
    id, label, questions: questions.filter((question) => question.topic === id).map((question) => question.text),
  }));
}
