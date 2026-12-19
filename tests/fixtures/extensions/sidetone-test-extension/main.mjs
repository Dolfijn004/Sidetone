// Step-1 test extension. It logs sound.play signals and does nothing else.
export function onSignal(signal) {
  if (!signal || signal.type !== 'sound.play') return false;
  console.log(`[sidetone-test-extension] sound.play ${JSON.stringify(signal)}`);
  return true;
}

export default { onSignal };
