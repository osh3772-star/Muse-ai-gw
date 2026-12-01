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
  /오류가 발생했습니다/,
  /문제가 발생했습니다/,
  /일시적인 오류/,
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
