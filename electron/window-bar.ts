/**
 * Window chrome per platform.
 *
 * Windows and Linux use the app's own top bar, so the native frame is removed.
 * macOS keeps its native traffic lights with an inset hidden title bar.
 */
export interface WindowChromeOptions {
  frame: boolean;
  titleBarStyle?: 'hiddenInset';
  trafficLightPosition?: { x: number; y: number };
}

export function windowChromeFor(platform: string): WindowChromeOptions {
  if (platform === 'darwin') {
    return {
      frame: true,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 24 },
    };
  }
  return { frame: false };
}
