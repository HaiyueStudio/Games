import test from 'node:test';
import assert from 'node:assert/strict';
import { verificationSelection, includesVerificationCase } from '../../scripts/gamepad-cases.mjs';

test('default verification uses public fixtures without requiring private Workshop files', () => {
  const selection = verificationSelection({});
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya'), true);
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya-resolution'), true);
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya-motion'), false);
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya-clouds'), false);
  assert.equal(selection.usesWorkshop, false);
});

test('explicit private checks fail before browser work when their source argument is missing', () => {
  for (const GAMEPAD_CASE of ['jigsaw-hya-motion', 'jigsaw-hya-clouds', 'input, jigsaw-hya-motion']) {
    assert.throws(() => verificationSelection({ GAMEPAD_CASE }), /requires JIGSAW_HYA_SAMPLE/);
  }
  assert.throws(() => verificationSelection({ GAMEPAD_CASE: 'jigsaw-hya-clouds', JIGSAW_HYA_SAMPLE: '  ' }), /requires JIGSAW_HYA_SAMPLE/);
});

test('private corpus selection is explicit and does not erase requested checks', () => {
  const selection = verificationSelection({ GAMEPAD_CASE: ' jigsaw-hya-clouds , jigsaw-hya-motion ', JIGSAW_HYA_SAMPLE: 'fixture.hya' });
  assert.equal(selection.usesWorkshop, true);
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya-clouds'), true);
  assert.equal(includesVerificationCase(selection, 'jigsaw-hya-motion'), true);
  assert.equal(includesVerificationCase(selection, 'input'), false);
  assert.equal(verificationSelection({ GAMEPAD_CASE: 'input', JIGSAW_HYA_SAMPLE: 'unused.hya' }).usesWorkshop, false);
  assert.equal(includesVerificationCase(verificationSelection({ JIGSAW_HYA_SAMPLE: 'fixture.hya' }), 'jigsaw-hya-motion'), true);
});
