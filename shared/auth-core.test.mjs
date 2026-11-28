import { describe, expect, it } from 'vitest';
import { isSigningKeyId, verificationSecret } from './auth-core.mjs';

describe('configured session verification keys', () => {
  it('preserves the current key and both formats for explicitly configured older keys', () => {
    for (const list of ['{"v1":"older","v2":"previous"}', 'v1:older,v2:previous']) {
      expect(verificationSecret(list, 'v2', 'current', 'v1')).toBe('older');
      expect(verificationSecret(list, 'v2', 'current', 'v2')).toBe('current');
      expect(verificationSecret(list, 'v2', 'current', 'unconfigured')).toBeNull();
    }
  });

  it('requires valid identifiers and nonempty string entries', () => {
    for (const name of Object.getOwnPropertyNames(Object.prototype)) {
      expect(isSigningKeyId(name)).toBe(false);
      expect(verificationSecret('{}', 'v1', 'current', name)).toBeNull();
    }
    for (const invalid of ['{"old":3}', '{"old":""}', '{"old":[]}', '{']) {
      expect(verificationSecret(invalid, 'v1', 'current', 'old')).toBeNull();
    }
  });
});
