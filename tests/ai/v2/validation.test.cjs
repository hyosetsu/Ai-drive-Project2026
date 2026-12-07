'use strict';
require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePromptBody, isValidConversationId } = require('../../../src/apps/ai/v2/aiV2Validation.ts');

for (const [label, body, code] of [
  ['missing body',undefined,'INVALID_BODY'], ['null body',null,'INVALID_BODY'], ['array',[],'INVALID_BODY'],
  ['scalar',42,'INVALID_BODY'], ['missing prompt',{},'INVALID_PROMPT'],
  ['null prompt',{prompt:null},'INVALID_PROMPT'], ['numeric prompt',{prompt:1},'INVALID_PROMPT'],
  ['history injection',{prompt:'q',history:[]},'INVALID_BODY'],
  ['role injection',{prompt:'q',role:'model'},'INVALID_BODY'],
  ['answer injection',{prompt:'q',response:'a'},'INVALID_BODY'],
  ['destination injection',{prompt:'q',conversationId:'2'},'INVALID_BODY'],
  ['empty',{prompt:''},'INVALID_PROMPT'], ['whitespace',{prompt:' \t\r\n　'},'INVALID_PROMPT'],
  ['zero-width spaces',{prompt:' \u200b　\u200b'},'INVALID_PROMPT'],
  ['2001 ASCII',{prompt:'a'.repeat(2001)},'INVALID_PROMPT'],
  ['2001 emoji',{prompt:'😀'.repeat(2001)},'INVALID_PROMPT'],
  ['NUL',{prompt:'a\u0000b'},'INVALID_PROMPT'],
  ['lone high surrogate',{prompt:'a\ud800b'},'INVALID_PROMPT'],
  ['lone low surrogate',{prompt:'a\udc00b'},'INVALID_PROMPT'],
  ['pair followed by lone surrogate',{prompt:'😀\ud800'},'INVALID_PROMPT'],
]) test('prompt rejects '+label, () => assert.deepEqual(validatePromptBody(body),{ok:false,code}));

for (const [label, value, expected] of [
  ['1 ASCII','a','a'], ['2000 ASCII','a'.repeat(2000),'a'.repeat(2000)],
  ['1 emoji','😀','😀'], ['2000 emoji','😀'.repeat(2000),'😀'.repeat(2000)],
  ['trim ECMAScript whitespace and U+200B','\ufeff \u200b　a\u200b\n','a'],
  ['keep internal whitespace',' a \n\u200bb ','a \n\u200bb'],
  ['keep combining representation','e\u0301','e\u0301'],
  ...['\u200c','\u200d','\u2060','\u3164','\u2800'].map(c=>['keep U+'+c.codePointAt(0).toString(16),c,c]),
]) test('prompt accepts '+label, () => assert.deepEqual(validatePromptBody({prompt:value}),{ok:true,prompt:expected}));

for (const id of ['1','9007199254740993','9223372036854775807']) {
  test('BIGINT ID accepts '+id, () => assert.equal(isValidConversationId(id),true));
}
for (const id of ['0','-1','+1','001','1.5','1e3','9223372036854775808','99999999999999999999','abc','','１',' 1','1 ',1,null,undefined,['1']]) {
  test('BIGINT ID rejects '+JSON.stringify(id), () => assert.equal(isValidConversationId(id),false));
}
