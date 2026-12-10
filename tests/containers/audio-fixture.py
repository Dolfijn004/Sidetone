#!/usr/bin/env python3
"""Test tones and measurements for the Linux functional test.

  audio-fixture.py seed   <userData>   write three tones and a library that uses them
  audio-fixture.py make   <dir>        write three tones only
  audio-fixture.py measure <file.wav>  print JSON: length, peak, RMS, tone levels
"""

import json
import math
import os
import struct
import sys
import wave

RATE = 44100
TONE_A = 440.0
TONE_B = 880.0
TONE_LONG = 550.0
AMPLITUDE = 0.5  # -6 dBFS


def write_tone(path, freq, seconds, amplitude=AMPLITUDE, rate=RATE):
    frames = bytearray()
    count = int(rate * seconds)
    for index in range(count):
        value = amplitude * math.sin(2 * math.pi * freq * index / rate)
        frames += struct.pack('<h', int(max(-1.0, min(1.0, value)) * 32767))
    with wave.open(path, 'wb') as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(bytes(frames))


def make(directory):
    os.makedirs(directory, exist_ok=True)
    write_tone(os.path.join(directory, 'tone-440.wav'), TONE_A, 2.0)
    write_tone(os.path.join(directory, 'tone-880.wav'), TONE_B, 2.0)
    write_tone(os.path.join(directory, 'long-550.wav'), TONE_LONG, 12.0)
    return ['tone-440.wav', 'tone-880.wav', 'long-550.wav']


def sound(sid, name, filename, hotkey, duration, volume=1.0, order=0):
    return {
        'id': sid,
        'name': name,
        'file': filename,
        'emoji': '🔊',
        'color': '#7c5cff',
        'volume': volume,
        'output': 'both',
        'playback': 'overlap',
        'toggle': False,
        'scene': '',
        'hotkey': hotkey,
        'trimStart': 0,
        'trimEnd': 1,
        'loop': False,
        'favorite': False,
        'createdAt': 1700000000000 + order,
        'order': order,
        'duration': duration,
        'plays': 0,
        'speed': 1,
        'normalize': False,
        'fadeIn': 0,
        'fadeOut': 0,
    }


def seed(user_data):
    sounds_dir = os.path.join(user_data, 'sounds')
    make(sounds_dir)
    settings = {
        'boardDeviceId': '',
        'boardDeviceLabel': '',
        'monitorDeviceId': '',
        'monitorDeviceLabel': '',
        'micDeviceId': '',
        'micDeviceLabel': '',
        'micPassthrough': False,
        'micVolume': 1,
        'duckSounds': False,
        'duckThreshold': -38,
        'duckAmount': 0.65,
        'sortBy': 'default',
        'linkFormat': 'mp3',
        # Board only: one Web Audio graph, so the capture is one clean copy.
        'localMonitor': False,
        'soundsVolume': 1,
        'masterVolume': 1,
        'ttsVoice': '',
        'ttsRate': 0,
        'panicHotkey': 'Control+Alt+Escape',
        'showHotkey': '',
        'recordHotkey': '',
        'recordSourceId': '',
        'recordSourceLabel': '',
        'recordChannel': 'both',
        'closeToTray': True,
        'openAtLogin': False,
    }
    library = {
        'version': 2,
        'sounds': [
            sound('t1', 'Tone 440', 'tone-440.wav', 'Control+1', 2.0, 1.0, 0),
            sound('t2', 'Tone 880', 'tone-880.wav', 'Control+2', 2.0, 0.5, 1),
            sound('t3', 'Long 550', 'long-550.wav', 'Control+3', 12.0, 1.0, 2),
        ],
        'scenes': [],
        'settings': settings,
    }
    os.makedirs(user_data, exist_ok=True)
    with open(os.path.join(user_data, 'library.json'), 'w', encoding='utf-8') as handle:
        json.dump(library, handle, indent=2)


def goertzel(samples, freq, rate):
    """Amplitude of one frequency, 0..1, as 2|X|/N."""
    count = len(samples)
    if not count:
        return 0.0
    omega = 2 * math.pi * freq / rate
    coeff = 2 * math.cos(omega)
    q1 = q2 = 0.0
    for sample in samples:
        q0 = coeff * q1 - q2 + sample
        q2, q1 = q1, q0
    real = q1 - q2 * math.cos(omega)
    imag = q2 * math.sin(omega)
    return 2 * math.hypot(real, imag) / count


def measure(path):
    with wave.open(path, 'rb') as handle:
        rate = handle.getframerate()
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        raw = handle.readframes(handle.getnframes())
    if width != 2:
        raise SystemExit(f'unsupported sample width {width}')
    total = len(raw) // 2
    values = struct.unpack('<%dh' % total, raw[: total * 2])
    if channels > 1:
        values = values[::channels]
    floats = [value / 32768.0 for value in values]
    length = len(floats) / rate if rate else 0.0
    peak = max((abs(value) for value in floats), default=0.0)
    rms = math.sqrt(sum(value * value for value in floats) / len(floats)) if floats else 0.0

    gate = 0.003
    first = next((index for index, value in enumerate(floats) if abs(value) > gate), None)
    last = next((index for index in range(len(floats) - 1, -1, -1) if abs(floats[index]) > gate), None)
    active = (last - first + 1) / rate if first is not None and last is not None else 0.0
    loud = floats[first:last + 1] if first is not None and last is not None else []

    def db(value):
        return round(20 * math.log10(value), 1) if value > 0 else -999.0

    return {
        'file': os.path.basename(path),
        'rate': rate,
        'length': round(length, 2),
        'active': round(active, 2),
        'peakDb': db(peak),
        'rmsDb': db(rms),
        'tone440': round(goertzel(loud, TONE_A, rate), 3),
        'tone880': round(goertzel(loud, TONE_B, rate), 3),
        'tone550': round(goertzel(loud, TONE_LONG, rate), 3),
    }


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    command, target = sys.argv[1], sys.argv[2]
    if command == 'make':
        print(json.dumps(make(target)))
    elif command == 'seed':
        seed(target)
        print(json.dumps({'seeded': target}))
    elif command == 'measure':
        print(json.dumps(measure(target)))
    else:
        raise SystemExit(__doc__)
