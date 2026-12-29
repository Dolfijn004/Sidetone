// Shared Save / Discard / Cancel prompt: one implementation for the custom CSS
// and theme editor prompts. Locks the answer paths, focus and close behaviour.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const dom = installAppDom();
const { createUnsavedDialog } = await import('../dist/renderer/renderer-unsaved-dialog.js');

const CONFIG = {
  dialogId: 'testUnsavedDialog',
  textId: 'testUnsavedText',
  cancelButtonId: 'testUnsavedCancel',
  discardButtonId: 'testUnsavedDiscard',
  saveButtonId: 'testUnsavedSave',
};

test('shared unsaved dialog answers Save, Discard and Cancel and keeps focus on Cancel', async () => {
  const dialog = createUnsavedDialog(CONFIG);
  dialog.wire();
  dialog.wire();
  const element = dom.get(CONFIG.dialogId);
  const text = dom.get(CONFIG.textId);
  const cancel = dom.get(CONFIG.cancelButtonId);

  let calls = 0;
  const saving = dialog.ask(() => {
    calls += 1;
    return 'Save your changes?';
  });
  await Promise.resolve();
  assert.equal(calls, 1, 'the prompt text is read when the dialog opens');
  assert.equal(text.textContent, 'Save your changes?');
  assert.equal(element.open, true);
  assert.equal(dialog.isOpen(), true);
  assert.equal(dom.document.activeElement, cancel, 'Cancel starts focused');
  dom.get(CONFIG.saveButtonId).click();
  assert.equal(await saving, 'save');
  assert.equal(element.open, false);
  assert.equal(dialog.isOpen(), false);

  const discarding = dialog.ask('Discard?');
  await Promise.resolve();
  assert.equal(text.textContent, 'Discard?');
  dom.get(CONFIG.discardButtonId).click();
  assert.equal(await discarding, 'discard');
  assert.equal(element.open, false);

  const cancelling = dialog.ask('Cancel?');
  await Promise.resolve();
  dom.get(CONFIG.cancelButtonId).click();
  assert.equal(await cancelling, 'cancel');
  assert.equal(element.open, false);
});

test('shared unsaved dialog turns Escape, dialog close and finish into Cancel', async () => {
  const config = {
    dialogId: 'testUnsavedDialog2',
    textId: 'testUnsavedText2',
    cancelButtonId: 'testUnsavedCancel2',
    discardButtonId: 'testUnsavedDiscard2',
    saveButtonId: 'testUnsavedSave2',
  };
  const dialog = createUnsavedDialog(config);
  dialog.wire();
  const element = dom.get(config.dialogId);
  const cancel = dom.get(config.cancelButtonId);

  const escape = dialog.ask('Escape?');
  await Promise.resolve();
  const cancelEvent = element.dispatch('cancel');
  assert.equal(cancelEvent.defaultPrevented, true, 'Escape is handled by the prompt');
  assert.equal(cancelEvent.stopped, true, 'Escape does not bubble');
  assert.equal(await escape, 'cancel');
  assert.equal(element.open, false);
  assert.equal(dom.document.activeElement, cancel);

  const closed = dialog.ask('Browser close?');
  await Promise.resolve();
  element.open = false;
  element.dispatch('close');
  assert.equal(await closed, 'cancel');
  assert.equal(dialog.isOpen(), false);

  const finished = dialog.ask('Programmatic finish?');
  await Promise.resolve();
  dialog.finish('discard');
  assert.equal(await finished, 'discard');
  assert.equal(element.open, false);

  dialog.finish('cancel');
  assert.equal(element.open, false, 'finish without a pending prompt does not throw');
});
