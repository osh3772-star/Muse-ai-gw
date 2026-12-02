// answer.mjs — is this extracted text actually an answer?
// (2026-12-01, adopted from pickle-ai-gw's extract guards: the
// code-block fix commit's answerSanity and the P1 app-error rule;
// rules re-implemented for this tree.)
//
// Extraction answers with whatever the response-shaped element held.
// Three shapes are NOT answers and must fail as empty_response instead
// of being filed as a successful reply:
//   app_error_text      the app's own error card ("오류가 발생했습니다"…)
//                       as the whole short body
//   prompt_echo         the prompt handed back verbatim
//   ui_text_not_answer  a bare UI label (Copy / 복사 / 다시 생성 …)
//   body_too_short      no letter or digit at all (an empty shell)
// Real short answers exist ("서울", a date), so length alone is never
// the test — only these named shapes are.

const APP_ERROR_RES = [
  // The app's actual error cards, as measured live (2026-12-02):
  // "오류가 발생한 것 같습니다. 다른 작업을 도와드릴까요?" and
  // "요청을 처리하는 데 어려움이 있습니다. 대신 다른 것을 도와드릴까요?"
  // were filed as status=ok answers because the older patterns named
  // a different verb form ("발생했습니다") than the app serves
  // ("발생한 것 같습니다"). Match the served strings, not paraphrases.
  /오류가 발생/,
  /문제가 발생했습니다/,
  /일시적인 오류/,
  /요청을 처리하는 데 어려움이 있습니다/,
  /다른 작업을 도와드릴까요/,
  /대신 다른 것을 도와드릴까요/,
  /something went wrong/i,
  /an error occurred/i,
  /couldn't generate/i,
];

const UI_LABELS = new Set([
  '복사', '공유', '수정', '다시 생성', '좋아요', '싫어요',
  'Copy', 'Share', 'Edit', 'Regenerate', 'More options',
]);

export function normAnswerText(s) {
  return String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

// Returns null for a plausible answer, else the refusal reason.
export function answerSanity(md, prompt) {
  const body = String(md || '').trim();
  if (!/[\p{L}\p{N}]/u.test(body)) return 'body_too_short';
  if (prompt && normAnswerText(body) === normAnswerText(prompt)) return 'prompt_echo';
  if (UI_LABELS.has(normAnswerText(body))) return 'ui_text_not_answer';
  if (body.length <= 200 && APP_ERROR_RES.some((re) => re.test(body.slice(0, 160)))) return 'app_error_text';
  return null;
}

// Extraction plausibility against what the page itself reported
// (2026-12-02): one ask was filed as ok with a 148-byte tail fragment
// of a multi-KB streamed answer — the serializer picked up only part
// of the response element. waitForCompletion already observed the
// response element's innerText length; an extraction that comes back
// drastically shorter than that observation is a capture failure, not
// an answer. The guards are conservative on purpose: short answers
// (small absolute gap) never trip, and the ratio leaves room for the
// innerText-vs-Markdown delta (skipped buttons, fence markers).
export function extractPlausible(md, observedLen) {
  const len = String(md || '').length;
  if (!observedLen || observedLen <= 0) return null;
  if (observedLen - len <= 200) return null;
  if (len >= observedLen * 0.4) return null;
  return 'extract_shorter_than_observed';
}
