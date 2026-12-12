import { describe, expect, it } from 'vitest';
import {
  clampLedCount,
  clampNumber,
  clampStartOffset,
  createDefaultSettings,
  DEFAULT_SETTINGS,
  loadSettings,
  MAX_LED_COUNT,
  MAX_WHITE_BALANCE,
  MIN_LED_COUNT,
  MIN_WHITE_BALANCE,
  normalizeHexColor,
  sanitizeSettings,
  sanitizeWhiteBalance,
  saveSettings,
  STORAGE_KEY,
  StorageLike,
} from '../settings';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

describe('settings clamping and normalization helpers', () => {
  it('returns fresh defensive clones from createDefaultSettings', () => {
    const a = createDefaultSettings();
    const b = createDefaultSettings();
    a.whiteBalance[0] = 0.5;
    a.ledCount = 99;
    expect(b.whiteBalance).toEqual([1.0, 1.0, 1.0]);
    expect(b.ledCount).toBe(DEFAULT_SETTINGS.ledCount);
  });

  it('clamps LED counts within valid hardware bounds and handles invalid inputs', () => {
    expect(clampLedCount(150)).toBe(150);
    expect(clampLedCount(2)).toBe(MIN_LED_COUNT);
    expect(clampLedCount(9999)).toBe(MAX_LED_COUNT);
    expect(clampLedCount('240')).toBe(240);
    expect(clampLedCount(149.6)).toBe(150);
    expect(clampLedCount('not-a-number')).toBe(DEFAULT_SETTINGS.ledCount);
    expect(clampLedCount(Number.NaN, 60)).toBe(60);
  });

  it('clamps startOffset strictly inside 0..(ledCount - 1)', () => {
    expect(clampStartOffset(0, 150)).toBe(0);
    expect(clampStartOffset(45, 150)).toBe(45);
    expect(clampStartOffset(150, 150)).toBe(149);
    expect(clampStartOffset(500, 30)).toBe(29);
    expect(clampStartOffset(-5, 30)).toBe(0);
    expect(clampStartOffset('bad', 30)).toBe(0);
  });

  it('normalizes 3-digit and 6-digit hex colors with or without # prefix', () => {
    expect(normalizeHexColor('#00E5FF')).toBe('#00e5ff');
    expect(normalizeHexColor('ff007f')).toBe('#ff007f');
    expect(normalizeHexColor('#0fA')).toBe('#00ffaa');
    expect(normalizeHexColor('  abc ')).toBe('#aabbcc');
    expect(normalizeHexColor('invalid', '#123456')).toBe('#123456');
    expect(normalizeHexColor('#12345')).toBe(DEFAULT_SETTINGS.solidColor);
    expect(normalizeHexColor(null)).toBe(DEFAULT_SETTINGS.solidColor);
  });

  it('clamps numeric values and rejects null, blank strings, booleans, and objects', () => {
    expect(clampNumber(0.5, 0.05, 1.0, 0.85)).toBe(0.5);
    expect(clampNumber(' 0.75 ', 0.05, 1.0, 0.85)).toBe(0.75);
    expect(clampNumber(-10, 0.05, 1.0, 0.85)).toBe(0.05);
    expect(clampNumber(10, 0.05, 1.0, 0.85)).toBe(1.0);
    expect(clampNumber(null, 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber(undefined, 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber('', 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber('   ', 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber(true, 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber(false, 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber({}, 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber([], 0.05, 1.0, 0.85)).toBe(0.85);
    expect(clampNumber([0.5], 0.05, 1.0, 0.85)).toBe(0.85);
  });

  it('sanitizes whiteBalance tuples within [MIN_WHITE_BALANCE, MAX_WHITE_BALANCE] and rejects malformed values', () => {
    expect(MIN_WHITE_BALANCE).toBe(0.4);
    expect(MAX_WHITE_BALANCE).toBe(1.0);
    expect(sanitizeWhiteBalance([0.8, 0.9, 1.0])).toEqual([0.8, 0.9, 1.0]);
    expect(sanitizeWhiteBalance([1.5, -0.2, '0.75'])).toEqual([1.0, MIN_WHITE_BALANCE, 0.75]);
    expect(sanitizeWhiteBalance([0.0, 0.39, 0.4])).toEqual([
      MIN_WHITE_BALANCE,
      MIN_WHITE_BALANCE,
      MIN_WHITE_BALANCE,
    ]);
    expect(sanitizeWhiteBalance([null, '', true])).toEqual([1.0, 1.0, 1.0]);
    expect(sanitizeWhiteBalance([Number.NaN, 0.5, Infinity])).toEqual([1.0, 0.5, 1.0]);
    expect(sanitizeWhiteBalance([1, 1])).toEqual([1.0, 1.0, 1.0]);
    expect(sanitizeWhiteBalance('rgb')).toEqual([1.0, 1.0, 1.0]);
  });
});

describe('sanitizeSettings & migration', () => {
  it('returns defaults for null, primitive, or array payloads', () => {
    expect(sanitizeSettings(null)).toEqual(createDefaultSettings());
    expect(sanitizeSettings('corrupted')).toEqual(createDefaultSettings());
    expect(sanitizeSettings([1, 2, 3])).toEqual(createDefaultSettings());
  });

  it('preserves valid persisted settings and fills missing fields from defaults', () => {
    const partial = {
      ledCount: 90,
      brightness: 0.6,
      baudRate: 500000,
      colorOrder: 'GRB',
      applyGamma: false,
      activeMode: 'audio',
      solidColor: '#FF5E36',
      fourSidedMonitor: true,
      audioStyle: 'wave',
      previewLayout: 'strip',
      reverseStrip: true,
      startOffset: 25,
      whiteBalance: [0.95, 0.85, 0.75],
    };

    const result = sanitizeSettings(partial, ['nerf_duel', 'mario']);
    expect(result).toEqual({
      ...createDefaultSettings(),
      ledCount: 90,
      brightness: 0.6,
      baudRate: 500000,
      colorOrder: 'GRB',
      applyGamma: false,
      activeMode: 'audio',
      solidColor: '#ff5e36',
      fourSidedMonitor: true,
      audioStyle: 'wave',
      previewLayout: 'strip',
      reverseStrip: true,
      startOffset: 25,
      whiteBalance: [0.95, 0.85, 0.75],
    });
  });

  it('clamps out-of-range values and falls back on invalid enums or unknown scene IDs', () => {
    const corrupted = {
      ledCount: 50,
      brightness: 9.9,
      baudRate: 9600,
      colorOrder: 'CMYK',
      applyGamma: 'yes',
      sceneDuration: 999,
      crossfadeDuration: 0.01,
      selectedSceneId: 'deleted_scene',
      activeMode: 'hologram',
      solidColor: 'not-a-hex',
      screenSmoothing: 5,
      fourSidedMonitor: 'true',
      audioSensitivity: -4,
      audioStyle: 'disco',
      previewLayout: '3d-cube',
      reverseStrip: 1,
      startOffset: 120, // >= ledCount (50)
      whiteBalance: [2.0, 'bad', -1],
    };

    const result = sanitizeSettings(corrupted, ['nerf_duel', 'sonic']);
    expect(result.ledCount).toBe(50);
    expect(result.brightness).toBe(1.0);
    expect(result.baudRate).toBe(DEFAULT_SETTINGS.baudRate);
    expect(result.colorOrder).toBe('RGB');
    expect(result.applyGamma).toBe(true);
    expect(result.sceneDuration).toBe(60);
    expect(result.crossfadeDuration).toBe(0.2);
    expect(result.selectedSceneId).toBe('nerf_duel');
    expect(result.activeMode).toBe('playlist');
    expect(result.solidColor).toBe(DEFAULT_SETTINGS.solidColor);
    expect(result.screenSmoothing).toBe(1.0);
    expect(result.fourSidedMonitor).toBe(false);
    expect(result.audioSensitivity).toBe(0.2);
    expect(result.audioStyle).toBe('spectrum');
    expect(result.previewLayout).toBe('monitor');
    expect(result.reverseStrip).toBe(false);
    expect(result.startOffset).toBe(49);
    expect(result.whiteBalance).toEqual([1.0, 1.0, MIN_WHITE_BALANCE]);
  });
});

describe('loadSettings & saveSettings persistence', () => {
  it('round-trips settings through StorageLike under STORAGE_KEY', () => {
    const storage = new MemoryStorage();
    const custom = createDefaultSettings();
    custom.ledCount = 210;
    custom.activeMode = 'screen';
    custom.fourSidedMonitor = true;
    custom.whiteBalance = [0.9, 0.8, 0.7];

    expect(saveSettings(custom, storage)).toBe(true);
    expect(storage.getItem(STORAGE_KEY)).toBeTruthy();

    const loaded = loadSettings(storage, ['nerf_duel', 'mario']);
    expect(loaded).toEqual(custom);
  });

  it('recovers gracefully from invalid JSON, null storage, or storage exceptions', () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY, '{broken json');
    expect(loadSettings(storage)).toEqual(createDefaultSettings());

    expect(loadSettings(null)).toEqual(createDefaultSettings());
    expect(saveSettings(createDefaultSettings(), null)).toBe(false);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadSettings(throwingStorage)).toEqual(createDefaultSettings());
    expect(saveSettings(createDefaultSettings(), throwingStorage)).toBe(false);
  });
});
