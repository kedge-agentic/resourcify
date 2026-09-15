/**
 * 身份三要素的两侧样本。
 *
 * 只验证「应通过」的检查等同于没有验证，因为它可能永远为真。每条规则各有一组应通过与应报错的样本。
 * 覆盖 `add-kind` 列出的五项：段位文法、空段、分隔符出现在段值中、指纹字段缺失、provenance 取值不在闭表中。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { PROVENANCE } from '../src/domain/entry.js';

const K = (spec: Record<string, KindSpec>) => new Kinds(spec);

describe('Kinds 是一个值，不是全局变量', () => {
  it('同一份声明重复注册是幂等的', () => {
    const k = K({ 't-a': { prefix: 'ta', position: { segments: ['x'] } } });
    expect(() => k.register('t-a', { prefix: 'ta', position: { segments: ['x'] } })).not.toThrow();
  });

  it('声明不同则抛出错误：两份不同的声明是两个互相独立的依据来源', () => {
    const k = K({ 't-b': { prefix: 'tb', position: { segments: ['x'] } } });
    expect(() => k.register('t-b', { prefix: 'tb', position: { segments: ['x', 'y'] } })).toThrow(/两份不同的声明/);
  });

  it('前缀重复则抛出错误：前缀是识别类型的唯一线索', () => {
    const k = K({ 't-c': { prefix: 'tc' } });
    expect(() => k.register('t-c2', { prefix: 'tc' })).toThrow(/不能共用/);
  });

  it('框架保留的前缀（fact、ent）不能被占用', () => {
    expect(() => K({ 't-f': { prefix: 'fact' } })).toThrow(/不能共用/);
  });

  it('前缀文法：以小写字母开头，只包含小写字母与数字', () => {
    expect(() => K({ 't-ok': { prefix: 'ab9' } })).not.toThrow();
    for (const bad of ['A', '9a', 'a_b', 'a-b', '', 'a.b']) expect(() => K({ [`t-bad-${bad}`]: { prefix: bad } })).toThrow();
  });

  it('声明了段位但没有段时抛出错误', () => {
    expect(() => K({ 't-empty': { prefix: 'te', position: { segments: [] } } })).toThrow(/没有段/);
  });

  it('两份 Kinds 互不影响：引用模块没有副作用', () => {
    const a = K({ 'only-a': { prefix: 'oa' } });
    const b = K({ 'only-b': { prefix: 'ob' } });
    expect(a.has('only-b')).toBe(false);
    expect(b.kindOf('oa_X')).toBeUndefined();
    expect(a.kindOf('oa_X')).toBe('only-a');
  });
});

describe('key（I2）', () => {
  const fixed = () => K({ 't-fix': { prefix: 'tf', position: { segments: ['套系', '册', '节点号'] } } });
  const opt = () => K({ 't-opt': { prefix: 'to', position: { segments: ['册', '题号', '小问'], lastOptional: true } } });

  it('定长：段数正确时通过，多一段或少一段都抛出错误', () => {
    const k = fixed();
    expect(k.composeKey('t-fix', ['a', 'b', 'c'])).toBe('a/b/c');
    expect(() => k.composeKey('t-fix', ['a', 'b'])).toThrow(/需要 3 段/);
    expect(() => k.composeKey('t-fix', ['a', 'b', 'c', 'd'])).toThrow(/需要 3 段/);
  });

  it('空段编码为空字符串并保留位置：省略空段会使两条不同的资源拼接出同一个字符串', () => {
    const k = fixed();
    expect(k.composeKey('t-fix', ['a', null, 'c'])).toBe('a//c');
    expect(k.composeKey('t-fix', ['a', '', 'c'])).toBe('a//c');
    expect(k.composeKey('t-fix', ['a', null, 'c'])).not.toBe(k.composeKey('t-fix', ['a', 'c', '']));
    expect(k.parseKey('t-fix', 'a//c')).toEqual(['a', null, 'c']);
  });

  it('段值含分隔符时抛出错误：静默拼接的结果会解析为另一条真实存在的资源', () => {
    const k = fixed();
    expect(() => k.composeKey('t-fix', ['a/b', 'c', 'd'])).toThrow(/含分隔符/);
    expect(k.composeKey('t-fix', ['a·b', 'c', 'd'])).toBe('a·b/c/d'); // 中点不是分隔符
  });

  it('末段可选：「未提供」与「提供了空值」拼接为同一个字符串', () => {
    const k = opt();
    expect(k.composeKey('t-opt', ['三上', 'q1'])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', null])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', ''])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', '(2)'])).toBe('三上/q1/(2)');
    expect(k.parseKey('t-opt', '三上/q1')).toEqual(['三上', 'q1', null]); // 段数恒定
  });

  it('没有段位的 kind：composeKey 抛出错误，但它仍然是资源', () => {
    const k = K({ 't-nopos': { prefix: 'tn' } });
    expect(k.spec('t-nopos')).toBeDefined();
    expect(() => k.composeKey('t-nopos', ['a'])).toThrow(/没有段位/);
  });

  it('未注册的 kind 抛出错误', () => {
    expect(() => K({}).composeKey('t-ghost', ['a'])).toThrow(/未知的资源种类/);
  });
});

describe('id（I1）', () => {
  it('形如 <前缀>_<26 位 ULID>，不含分隔符，因此可以作为 URI 的一段', () => {
    const k = K({ 't-id': { prefix: 'tid' } });
    const id = k.mintId('t-id');
    expect(id).toMatch(/^tid_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(id).not.toContain('/');
    expect(encodeURIComponent(id)).toBe(id);
    expect(k.isMintedId('t-id', id)).toBe(true);
  });

  it('永不复用：连续生成的一批 id 全部不同', () => {
    const k = K({ 't-id2': { prefix: 'tid2' } });
    expect(new Set(Array.from({ length: 500 }, () => k.mintId('t-id2'))).size).toBe(500);
  });

  it('字典序近似时间序', () => {
    const k = K({ 't-id3': { prefix: 'tid3' } });
    const a = k.mintId('t-id3', { now: () => 1_000, rand: () => 0.99 });
    const b = k.mintId('t-id3', { now: () => 2_000, rand: () => 0 });
    expect(a < b).toBe(true);
  });

  it('未注册的 kind 无法生成 id', () => {
    expect(() => K({}).mintId('t-ghost')).toThrow(/没有 id 前缀/);
  });
});

describe('fingerprint（I3）', () => {
  const fig = () => K({ 't-fig': { prefix: 'tfg', position: { segments: ['册', '页', '图序'] }, fingerprint: { fields: ['data.bbox:n4', 'description'] } } });

  it('同文同指纹，改字换指纹', () => {
    const k = fig();
    const rec = { data: { bbox: [0, 0.125, 1, 0.5] }, description: '货架上的商品' };
    expect(k.fingerprintOf('t-fig', rec)).toBe(k.fingerprintOf('t-fig', structuredClone(rec)));
    expect(k.fingerprintOf('t-fig', { ...rec, description: '货架上的商品。' })).not.toBe(k.fingerprintOf('t-fig', rec));
  });

  it(':n4 定长：浮点数不定长时无法跨语言计算出同一个指纹', () => {
    const k = fig();
    const a = { data: { bbox: [0, 0.125, 1, 0.5] }, description: 'x' };
    const b = { data: { bbox: [0.0, 0.12500000001, 1.00000000002, 0.5] }, description: 'x' };
    expect(k.fingerprintOf('t-fig', a)).toBe(k.fingerprintOf('t-fig', b));
  });

  it('未声明参与字段时抛出错误：默认全文哈希会把伴随信息一并纳入，污染对账', () => {
    const k = K({ 't-nofp': { prefix: 'tnf', position: { segments: ['x'] } } });
    expect(() => k.fingerprintOf('t-nofp', { x: 1 })).toThrow(/未声明 fingerprint/);
    expect(k.externalFingerprint('t-nofp')).toBeNull();
  });

  it('指纹输入不在条目内的 kind：框架明确说明无法计算，不静默给出一个值', () => {
    const k = K({ 't-ext': { prefix: 'tex', position: { segments: ['册'] }, fingerprint: { external: '切片的字节数' } } });
    expect(k.externalFingerprint('t-ext')).toBe('切片的字节数');
    expect(() => k.fingerprintOf('t-ext', { data: {} })).toThrow(/输入不在条目内/);
  });

  it('伴随信息不进入指纹：同一条修改 status 或 validity 后指纹不变', () => {
    const k = fig();
    const rec: Record<string, unknown> = { data: { bbox: [0, 0, 1, 1] }, description: 'x' };
    expect(k.fingerprintOf('t-fig', { ...rec, status: 'retired', validity: { to: '2026-01-01' } })).toBe(k.fingerprintOf('t-fig', rec));
  });

  it('缺失字段编码为空字符串，不抛出错误：缺失应保留为缺失，不填入推测值', () => {
    const k = fig();
    expect(() => k.fingerprintOf('t-fig', { description: 'x' })).not.toThrow();
    expect(k.fingerprintOf('t-fig', { description: 'x' })).not.toBe(k.fingerprintOf('t-fig', { description: '' }));
  });

  it(':n4 用于非数字时抛出错误', () => {
    expect(() => fig().fingerprintOf('t-fig', { data: { bbox: ['左上'] }, description: 'x' })).toThrow(/只能用于数字/);
  });
});

describe('provenance（I6）', () => {
  it('闭表有六个取值，其中两个自带方法后缀', () => {
    expect([...PROVENANCE]).toEqual(['printed', 'ocr', 'derived', 'model:per-item', 'model:page-transcription', 'human']);
    // 后缀是取值的一部分，不拆分为 {method, variant}：两者的误配率相差一个数量级（实测 0 至 1 个百分点与 17 至 27 个百分点）。
    expect(PROVENANCE).not.toContain('model');
  });
});
