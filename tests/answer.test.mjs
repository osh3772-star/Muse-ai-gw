import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerSanity } from '../lib/answer.mjs';

test('a plausible answer passes, including a short one', () => {
  assert.equal(answerSanity('서울의 인구는 약 940만 명이다.', '서울 인구 알려줘'), null);
  assert.equal(answerSanity('서울', '수도'), null);
});

test('an app error card as the whole body is refused', () => {
  assert.equal(answerSanity('오류가 발생했습니다. 잠시 후 다시 시도해 주세요.', '질문'), 'app_error_text');
  assert.equal(answerSanity('Something went wrong. Please try again.', 'q'), 'app_error_text');
});

test('the prompt handed back verbatim is prompt_echo', () => {
  assert.equal(answerSanity('이 개념을 설명해 줘', '이 개념을 설명해 줘'), 'prompt_echo');
  assert.equal(answerSanity('이  개념을\n설명해 줘', '이 개념을 설명해 줘'), 'prompt_echo');
});

test('a bare UI label is not an answer', () => {
  assert.equal(answerSanity('복사', '질문'), 'ui_text_not_answer');
  assert.equal(answerSanity('Copy', 'q'), 'ui_text_not_answer');
});

test('a body with no letter or digit is an empty shell', () => {
  assert.equal(answerSanity('   ', 'q'), 'body_too_short');
  assert.equal(answerSanity('---', 'q'), 'body_too_short');
});

test('an error phrase inside a long real answer does not trip the guard', () => {
  const long = '이 API는 실패 시 "something went wrong" 메시지를 반환한다. ' + '설명 '.repeat(80);
  assert.equal(answerSanity(long, 'q'), null);
});
