import { expect, it } from 'vitest';
import { generateToken, hashToken } from '../src/auth';

it('generates src_ tokens with 32 base62 chars', () => {
  expect(generateToken()).toMatch(/^src_[A-Za-z0-9]{32}$/);
});

it('generates distinct tokens', () => {
  expect(generateToken()).not.toBe(generateToken());
});

it('hashes deterministically to 64 hex chars', async () => {
  const a = await hashToken('abc');
  expect(a).toMatch(/^[a-f0-9]{64}$/);
  expect(a).toBe(await hashToken('abc'));
});
