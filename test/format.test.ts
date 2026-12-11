import { expect, it } from 'vitest';
import { formatAge, formatNotification, truncateText } from '../src/format';

it('uses the bare label for the owner own private chat', () => {
  expect(formatNotification('Hung', { label: 'backup', chatId: '987', userId: 987 }, 'hi'))
    .toBe('[backup] hi');
});

it('uses name and label for groups', () => {
  expect(formatNotification('Hung', { label: 'backup', chatId: '-1001', userId: 987 }, 'hi'))
    .toBe('[Hung/backup] hi');
});

it('caps the whole message at 4000 without splitting emoji', () => {
  const out = formatNotification('Hung', { label: 'b', chatId: '-1', userId: 1 }, '😀'.repeat(5000));
  expect(out.length).toBeLessThanOrEqual(4000);
  expect(out.includes('�')).toBe(false);
  expect(truncateText('😀😀', 1)).toBe('');
});

it('formats age', () => {
  expect(formatAge(0)).toBe('just now');
  expect(formatAge(2 * 60_000)).toBe('2 minutes ago');
  expect(formatAge(3 * 3_600_000)).toBe('3 hours ago');
});
