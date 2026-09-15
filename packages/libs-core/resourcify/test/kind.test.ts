/**
 * 身份三件套的两侧 fixtures。
 *
 * **只验「应通过」的检查等于没验** —— 它可能永远为真。每条规则各一组应通过 / 应报错。
 * 覆盖 `add-kind` 点名的五样:段位文法、空段、分隔符出现在段值里、指纹字段缺失、provenance 取值越界。
 */
import { describe, expect, it } from 'vitest';
import { Kinds, type KindSpec } from '../src/domain/kind.js';
import { PROVENANCE } from '../src/domain/entry.js';

const K = (spec: Record<string, KindSpec>) => new Kinds(spec);

describe('Kinds —— 一个值,不是全局', () => {
  it('同一份声明幂等', () => {
    const k = K({ 't-a': { prefix: 'ta', position: { segments: ['x'] } } });
    expect(() => k.register('t-a', { prefix: 'ta', position: { segments: ['x'] } })).not.toThrow();
  });

  it('改口抛 —— 两份声明就是两个真源', () => {
    const k = K({ 't-b': { prefix: 'tb', position: { segments: ['x'] } } });
    expect(() => k.register('t-b', { prefix: 'tb', position: { segments: ['x', 'y'] } })).toThrow(/两个真源/);
  });

  it('撞前缀抛 —— 前缀是认类型的唯一线索', () => {
    const k = K({ 't-c': { prefix: 'tc' } });
    expect(() => k.register('t-c2', { prefix: 'tc' })).toThrow(/不能共用/);
  });

  it('框架自用的前缀(fact / ent)也不能占', () => {
    expect(() => K({ 't-f': { prefix: 'fact' } })).toThrow(/不能共用/);
  });

  it('前缀文法:小写字母开头,只含小写字母与数字', () => {
    expect(() => K({ 't-ok': { prefix: 'ab9' } })).not.toThrow();
    for (const bad of ['A', '9a', 'a_b', 'a-b', '', 'a.b']) expect(() => K({ [`t-bad-${bad}`]: { prefix: bad } })).toThrow();
  });

  it('声明了段位却没有段,抛', () => {
    expect(() => K({ 't-empty': { prefix: 'te', position: { segments: [] } } })).toThrow(/没有段/);
  });

  it('两份 Kinds 互不影响 —— import 没有副作用', () => {
    const a = K({ 'only-a': { prefix: 'oa' } });
    const b = K({ 'only-b': { prefix: 'ob' } });
    expect(a.has('only-b')).toBe(false);
    expect(b.kindOf('oa_X')).toBeUndefined();
    expect(a.kindOf('oa_X')).toBe('only-a');
  });
});

describe('key(I2)', () => {
  const fixed = () => K({ 't-fix': { prefix: 'tf', position: { segments: ['套系', '册', '节点号'] } } });
  const opt = () => K({ 't-opt': { prefix: 'to', position: { segments: ['册', '题号', '小问'], lastOptional: true } } });

  it('定长:段数对了通过,多一段少一段都抛', () => {
    const k = fixed();
    expect(k.composeKey('t-fix', ['a', 'b', 'c'])).toBe('a/b/c');
    expect(() => k.composeKey('t-fix', ['a', 'b'])).toThrow(/要 3 段/);
    expect(() => k.composeKey('t-fix', ['a', 'b', 'c', 'd'])).toThrow(/要 3 段/);
  });

  it('空段编成空串、位置留着 —— 丢了两条不同的资源会拼出同一个串', () => {
    const k = fixed();
    expect(k.composeKey('t-fix', ['a', null, 'c'])).toBe('a//c');
    expect(k.composeKey('t-fix', ['a', '', 'c'])).toBe('a//c');
    expect(k.composeKey('t-fix', ['a', null, 'c'])).not.toBe(k.composeKey('t-fix', ['a', 'c', '']));
    expect(k.parseKey('t-fix', 'a//c')).toEqual(['a', null, 'c']);
  });

  it('段值含分隔符,抛 —— 静默拼坏会解回另一条真实存在的资源', () => {
    const k = fixed();
    expect(() => k.composeKey('t-fix', ['a/b', 'c', 'd'])).toThrow(/含分隔符/);
    expect(k.composeKey('t-fix', ['a·b', 'c', 'd'])).toBe('a·b/c/d'); // 中点不是分隔符
  });

  it('末段可选:「不给」与「给了个空」拼成同一个串', () => {
    const k = opt();
    expect(k.composeKey('t-opt', ['三上', 'q1'])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', null])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', ''])).toBe('三上/q1');
    expect(k.composeKey('t-opt', ['三上', 'q1', '(2)'])).toBe('三上/q1/(2)');
    expect(k.parseKey('t-opt', '三上/q1')).toEqual(['三上', 'q1', null]); // 段数恒定
  });

  it('没有段位的 kind:composeKey 抛,但它仍然是资源', () => {
    const k = K({ 't-nopos': { prefix: 'tn' } });
    expect(k.spec('t-nopos')).toBeDefined();
    expect(() => k.composeKey('t-nopos', ['a'])).toThrow(/没有段位/);
  });

  it('未注册的 kind,抛', () => {
    expect(() => K({}).composeKey('t-ghost', ['a'])).toThrow(/未知的资源种类/);
  });
});

describe('id(I1)', () => {
  it('形如 <前缀>_<26 位 ULID>,不含分隔符(所以进得了 URI 的一段)', () => {
    const k = K({ 't-id': { prefix: 'tid' } });
    const id = k.mintId('t-id');
    expect(id).toMatch(/^tid_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(id).not.toContain('/');
    expect(encodeURIComponent(id)).toBe(id);
    expect(k.isMintedId('t-id', id)).toBe(true);
  });

  it('永不复用:连铸一批全不同', () => {
    const k = K({ 't-id2': { prefix: 'tid2' } });
    expect(new Set(Array.from({ length: 500 }, () => k.mintId('t-id2'))).size).toBe(500);
  });

  it('字典序 ≈ 时间序', () => {
    const k = K({ 't-id3': { prefix: 'tid3' } });
    const a = k.mintId('t-id3', { now: () => 1_000, rand: () => 0.99 });
    const b = k.mintId('t-id3', { now: () => 2_000, rand: () => 0 });
    expect(a < b).toBe(true);
  });

  it('未注册的 kind 铸不出 id', () => {
    expect(() => K({}).mintId('t-ghost')).toThrow(/没有 id 前缀/);
  });
});

describe('fingerprint(I3)', () => {
  const fig = () => K({ 't-fig': { prefix: 'tfg', position: { segments: ['册', '页', '图序'] }, fingerprint: { fields: ['data.bbox:n4', 'description'] } } });

  it('同文同指纹、改字换指纹', () => {
    const k = fig();
    const rec = { data: { bbox: [0, 0.125, 1, 0.5] }, description: '货架上的商品' };
    expect(k.fingerprintOf('t-fig', rec)).toBe(k.fingerprintOf('t-fig', structuredClone(rec)));
    expect(k.fingerprintOf('t-fig', { ...rec, description: '货架上的商品。' })).not.toBe(k.fingerprintOf('t-fig', rec));
  });

  it(':n4 定长 —— 浮点不定长就跨语言算不出同一个指纹', () => {
    const k = fig();
    const a = { data: { bbox: [0, 0.125, 1, 0.5] }, description: 'x' };
    const b = { data: { bbox: [0.0, 0.12500000001, 1.00000000002, 0.5] }, description: 'x' };
    expect(k.fingerprintOf('t-fig', a)).toBe(k.fingerprintOf('t-fig', b));
  });

  it('没声明参与字段就抛 —— 默认全文哈希会把伴随信息卷进来,污染对账', () => {
    const k = K({ 't-nofp': { prefix: 'tnf', position: { segments: ['x'] } } });
    expect(() => k.fingerprintOf('t-nofp', { x: 1 })).toThrow(/没声明 fingerprint/);
    expect(k.externalFingerprint('t-nofp')).toBeNull();
  });

  it('指纹输入不在条目里的 kind:框架**明说算不了**,不静默给一个值', () => {
    const k = K({ 't-ext': { prefix: 'tex', position: { segments: ['册'] }, fingerprint: { external: '切片的字节数' } } });
    expect(k.externalFingerprint('t-ext')).toBe('切片的字节数');
    expect(() => k.fingerprintOf('t-ext', { data: {} })).toThrow(/输入不在条目里/);
  });

  it('伴随信息不进指纹:同一条改 status / validity,指纹不变', () => {
    const k = fig();
    const rec: Record<string, unknown> = { data: { bbox: [0, 0, 1, 1] }, description: 'x' };
    expect(k.fingerprintOf('t-fig', { ...rec, status: 'retired', validity: { to: '2026-01-01' } })).toBe(k.fingerprintOf('t-fig', rec));
  });

  it('缺字段编成空串,不抛 —— 缺失要保留成缺失,不填推测值', () => {
    const k = fig();
    expect(() => k.fingerprintOf('t-fig', { description: 'x' })).not.toThrow();
    expect(k.fingerprintOf('t-fig', { description: 'x' })).not.toBe(k.fingerprintOf('t-fig', { description: '' }));
  });

  it(':n4 用在非数字上,抛', () => {
    expect(() => fig().fingerprintOf('t-fig', { data: { bbox: ['左上'] }, description: 'x' })).toThrow(/只能用在数字上/);
  });
});

describe('provenance(I6)', () => {
  it('闭表六个取值,两个自带方法后缀', () => {
    expect([...PROVENANCE]).toEqual(['printed', 'ocr', 'derived', 'model:per-item', 'model:page-transcription', 'human']);
    // 后缀是取值的一部分,不拆成 {method, variant}:这两条差一个数量级(实测 0–1% 对 17–27%)。
    expect(PROVENANCE).not.toContain('model');
  });
});
