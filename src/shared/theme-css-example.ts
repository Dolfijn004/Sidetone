/**
 * Full sample CSS for the Insert example button.
 *
 * It sets a warm dark palette in :root, then styles every allowed element
 * selector with safe properties and colour tokens. Contrast of the main and
 * muted text pairs stays above 4.5:1 and unsafe layout properties are not used,
 * so the sample is safe to preview and easy to undo or delete.
 */
export const THEME_CSS_EXAMPLE = `/* Sample snippet: Warm Studio (dark). Save it as a snippet to keep it, or use Undo changes / Delete to remove it. */

:root {
  --bg: #12100e;
  --sidebar: #17140f;
  --surface: #1e1a14;
  --surface-2: #28221a;
  --surface-3: #342c21;
  --text: #f3ede2;
  --muted: #b9ac97;
  --line: #3f3527;
  --accent: #d08a3e;
  --accent-soft: #3a2a17;
  --accent-text: #ffd39a;
  --accent-hover: #e09a50;
  --accent-text-bright: #ffe6c2;
  --on-accent: #1a1208;
  --focus-ring: #e8b06a;
  --surface-raised: #262019;
  --surface-hover: #2f281e;
  --surface-emoji: #2a2018;
  --surface-pad-end: #1a1611;
  --text-soft: #ded5c6;
  --text-dim: #a3957f;
  --text-faint: #8c7f6b;
  --text-bright: #f7f1e7;
  --icon-hover: #fff6e6;
  --scrollbar-thumb: #4a3d2c;
  --scrollbar-thumb-hover: #63523b;
  --shadow-tint: #050403;
  --dialog-backdrop: #0a0806;
  --ambient-glow: rgba(208, 138, 62, 0.18);
}

.sidebar {
  background-color: var(--sidebar);
  color: var(--text);
  border-color: var(--line);
  border-width: 1px;
  padding: 18px 14px;
}

.nav-buttons {
  border-radius: 12px;
  padding: 9px 12px;
  letter-spacing: 0.01em;
  text-shadow: 0 1px 2px color-mix(in srgb, var(--shadow-tint) 65%, transparent);
}

.buttons {
  border-radius: 10px;
  box-shadow: 0 1px 3px color-mix(in srgb, var(--shadow-tint) 35%, transparent);
  font-weight: 600;
  letter-spacing: 0.01em;
  text-align: center;
  text-decoration: none;
}

.cards {
  background-color: var(--surface);
  color: var(--text);
  border-color: var(--line);
  border-style: solid;
  border-width: 1px;
  border-radius: 16px;
  box-shadow: 0 10px 26px color-mix(in srgb, var(--shadow-tint) 38%, transparent);
  margin: 0;
}

.page-headers {
  background-color: var(--bg);
  color: var(--text);
  outline: 1px solid var(--line);
  outline-offset: -1px;
  padding: 20px 30px 12px;
  letter-spacing: -0.1px;
  text-align: left;
  text-shadow: 0 1px 2px color-mix(in srgb, var(--shadow-tint) 45%, transparent);
}

.top-bar {
  background-color: var(--surface);
  color: var(--text);
  border-color: var(--accent);
  border-style: solid;
  border-width: 0 0 1px;
  box-shadow: 0 4px 14px color-mix(in srgb, var(--shadow-tint) 35%, transparent);
  letter-spacing: -0.1px;
  text-shadow: 0 1px 2px color-mix(in srgb, var(--shadow-tint) 45%, transparent);
}

.pads {
  background: linear-gradient(150deg, color-mix(in srgb, var(--accent) 16%, var(--surface)) 0%, var(--surface-pad-end) 72%), var(--surface);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: 0 8px 22px color-mix(in srgb, var(--shadow-tint) 42%, transparent);
  color: var(--text);
}

.pad-names {
  color: var(--text);
  font-weight: 600;
  font-size: 12.5px;
  line-height: 1.35;
  letter-spacing: 0.01em;
  text-shadow: 0 1px 3px color-mix(in srgb, var(--shadow-tint) 65%, transparent);
}

.pad-details {
  color: var(--muted);
  opacity: 0.9;
  font-size: 10px;
  letter-spacing: 0.04em;
  line-height: 1.4;
  text-transform: uppercase;
}

.collection-tabs {
  background-color: var(--surface-2);
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 6px 12px;
  font-weight: 600;
  text-decoration: none;
}

.inputs {
  background-color: var(--surface-2);
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: 10px;
  line-height: 1.4;
}

.search-bars {
  background-color: var(--surface-2);
  color: var(--text);
  border-color: var(--line);
  border-radius: 999px;
  letter-spacing: 0.01em;
  line-height: 1.4;
}

.dialogs {
  background-color: var(--surface);
  color: var(--text);
  border-color: var(--line);
  box-shadow: 0 0 48px color-mix(in srgb, var(--shadow-tint) 55%, transparent);
}`.trim();
