// Runs inside the container: does Chromium see the PulseAudio sinks, and can
// Web Audio pick one (the mechanism the soundboard uses for its virtual cable)?
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await win.loadFile(path.join(__dirname, 'sink.html'));
  const result = await win.webContents.executeJavaScript(`(async () => {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId);
    const ctx = new AudioContext();
    const support = typeof ctx.setSinkId === 'function';
    const cable = outputs.find((d) => /soundboard/i.test(d.label));
    let selected = null;
    let selectError = null;
    if (cable) {
      try { await ctx.setSinkId(cable.deviceId); selected = cable.label; }
      catch (err) { selectError = String(err); }
    }
    return { support, outputs: outputs.map((d) => d.label), selected, selectError };
  })()`);
  console.log('SINK-CHECK ' + JSON.stringify(result));
  app.quit();
});
