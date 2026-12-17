import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Sound } from '../src/shared/helpers.js';

const PALETTE = ['#7c5cff', '#22b8cf', '#f76707', '#e64980', '#20c997', '#fab005', '#4c6ef5', '#fa5252', '#7048e8', '#15aabf'];
const EMOJIS = ['🔊', '🎵', '😂', '💥', '🎺', '🥁', '👏', '🚨', '🐸', '🎉', '📣', '🤖'];

export function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'sound'
  );
}

export function prettyName(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).replace(/[_-]+/g, ' ').trim();
  return base ? base.slice(0, 80) : 'Sound';
}

export function buildSound(id: string, name: string, file: string): Sound {
  return {
    id,
    name,
    file,
    emoji: EMOJIS[Math.floor(Math.random() * EMOJIS.length)],
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    volume: 1,
    output: 'both',
    playback: 'overlap',
    toggle: false,
    scene: '',
    hotkey: '',
    trimStart: 0,
    trimEnd: 1,
    loop: false,
    favorite: false,
    createdAt: Date.now(),
    order: 0,
    duration: 0,
    plays: 0,
    speed: 1,
    normalize: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

export function fileExists(file: string): boolean {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

export function hashBytes(data: Buffer): string {
  return createHash('sha1').update(data).digest('hex');
}
