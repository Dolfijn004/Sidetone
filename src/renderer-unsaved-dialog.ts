/**
 * Shared Save / Discard / Cancel prompt for the Custom CSS and theme editors.
 *
 * Both dialogs keep their own markup, wording and button ids. This module owns
 * the common promise flow: focus Cancel, handle Escape and close as Cancel,
 * and answer Save, Discard or Cancel exactly once.
 */
import { $ } from './renderer-core.js';

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

export type UnsavedDialogConfig = {
  dialogId: string;
  textId: string;
  cancelButtonId: string;
  discardButtonId: string;
  saveButtonId: string;
};

export type UnsavedDialog = {
  ask(message: string | (() => string)): Promise<UnsavedChoice>;
  finish(choice: UnsavedChoice): void;
  isOpen(): boolean;
  wire(): void;
};

export function createUnsavedDialog(config: UnsavedDialogConfig): UnsavedDialog {
  let pending: ((choice: UnsavedChoice) => void) | null = null;
  let wired = false;

  const dialog = (): HTMLDialogElement | null => $<HTMLDialogElement>(config.dialogId);

  const finish = (choice: UnsavedChoice): void => {
    const resolve = pending;
    pending = null;
    const el = dialog();
    if (el?.open) el.close();
    resolve?.(choice);
  };

  return {
    ask(message) {
      return new Promise((resolve) => {
        const el = dialog();
        if (!el) {
          resolve('cancel');
          return;
        }
        pending = resolve;
        const text = $<HTMLElement>(config.textId);
        if (text) {
          text.textContent = typeof message === 'function' ? message() : message;
        }
        el.showModal();
        $<HTMLButtonElement>(config.cancelButtonId)?.focus();
      });
    },
    finish,
    isOpen() {
      return dialog()?.open === true;
    },
    wire() {
      if (wired) return;
      wired = true;
      $<HTMLButtonElement>(config.saveButtonId)?.addEventListener('click', () => finish('save'));
      $<HTMLButtonElement>(config.discardButtonId)?.addEventListener('click', () => finish('discard'));
      $<HTMLButtonElement>(config.cancelButtonId)?.addEventListener('click', () => finish('cancel'));
      const el = dialog();
      el?.addEventListener('cancel', (event) => {
        event.preventDefault();
        event.stopPropagation?.();
        finish('cancel');
      });
      el?.addEventListener('close', () => {
        if (pending) {
          const resolve = pending;
          pending = null;
          resolve('cancel');
        }
      });
    },
  };
}
