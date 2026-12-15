import { describe, expect, it } from 'vitest';
import { compareVersions, parseVersion } from '../updateChecker';

describe('updateChecker: 版本比较', () => {
  it('解析 v 前缀与预发布后缀', () => {
    expect(parseVersion('v1.3.0')).toEqual([1, 3, 0]);
    expect(parseVersion('1.3.1-beta.2')).toEqual([1, 3, 1]);
    expect(parseVersion('1.2')).toEqual([1, 2, 0]);
  });

  it('比较大小', () => {
    expect(compareVersions('1.3.1', '1.3.0')).toBe(1);
    expect(compareVersions('v1.3.0', '1.3.0')).toBe(0);
    expect(compareVersions('1.2.9', '1.3.0')).toBe(-1);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('2.0', '1.99.99')).toBe(1);
  });
});
