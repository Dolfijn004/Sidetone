// Test extension for the step-1 contract and the step-2 host. It logs
// lifecycle lines and sound.play signals, and nothing else.
export async function onEnable(context) {
  console.log(`[sidetone-test-extension] onEnable ${JSON.stringify(context)}`);
}

export async function onDisable() {
  console.log('[sidetone-test-extension] onDisable');
}

export function onSignal(signal) {
  if (!signal || signal.type !== 'sound.play') return false;
  console.log(`[sidetone-test-extension] sound.play ${JSON.stringify(signal)}`);
  return true;
}

export default { onEnable, onDisable, onSignal };
