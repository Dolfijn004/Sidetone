// Test extension for the contract, the host and the Extensions page. It logs
// lifecycle lines (including the settings from the host context) and
// sound.play signals, and nothing else.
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
