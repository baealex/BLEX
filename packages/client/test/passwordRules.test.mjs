import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPasswordRules, isUsernameValidForSettings } from '../src/features/auth/ui/password-rules.ts';

const details = ['newreader', 'newreader@example.com'];

test('an empty password meets no rule yet', () => {
    assert.deepEqual(checkPasswordRules('', details), {
        longEnough: false,
        notOnlyNumbers: false,
        unlikePersonalDetails: false
    });
});

test('length counts characters, not UTF-16 units', () => {
    assert.equal(checkPasswordRules('short1', details).longEnough, false);
    assert.equal(checkPasswordRules('한글비밀번호좋아', details).longEnough, true);
    assert.equal(checkPasswordRules('🙂🙂🙂🙂🙂🙂🙂', details).longEnough, false);
});

test('numbers from any script count as numbers only', () => {
    assert.equal(checkPasswordRules('12345678', details).notOnlyNumbers, false);
    assert.equal(checkPasswordRules('١٢٣٤٥٦٧٨', details).notOnlyNumbers, false);
    assert.equal(checkPasswordRules('1234567a', details).notOnlyNumbers, true);
});

test('a password close to the username or an email part is flagged in any case', () => {
    assert.equal(checkPasswordRules('newreader1', details).unlikePersonalDetails, false);
    assert.equal(checkPasswordRules('NEWREADER1', details).unlikePersonalDetails, false);
    assert.equal(checkPasswordRules('example.com', details).unlikePersonalDetails, false);
    assert.deepEqual(checkPasswordRules('quiet-river-2847', details), {
        longEnough: true,
        notOnlyNumbers: true,
        unlikePersonalDetails: true
    });
});

test('username changes use the sign-up rule and allow an unchanged legacy username', () => {
    assert.equal(isUsernameValidForSettings('abcd', 'writer'), true);
    assert.equal(isUsernameValidForSettings('a12345678901234', 'writer'), true);
    assert.equal(isUsernameValidForSettings('abc', 'writer'), false);
    assert.equal(isUsernameValidForSettings('a123456789012345', 'writer'), false);
    assert.equal(isUsernameValidForSettings('Writer', 'writer'), false);
    assert.equal(isUsernameValidForSettings('old-name-longer-than-15', 'old-name-longer-than-15'), true);
    assert.equal(isUsernameValidForSettings('old-name-longer-than-15x', 'old-name-longer-than-15'), false);
});
