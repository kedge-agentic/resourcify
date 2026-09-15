/**
 * 注册表的创建与解析。
 *
 * 解析顺序是使用者最容易被意外影响的一处：一条链排错，命令就会作用到另一份库上，
 * 而写入之后再打印目标为时已晚。因此每一级都要有两侧样本。
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { FINGERPRINT_VERSION, assertReadable, fingerprintVersionOf, isManifest, newManifest } from '../src/domain/manifest.js';
import { templateKinds } from '../src/domain/template.js';
import { initRegistry } from '../src/workspace/init.js';
import { isRegistry, isSelfDeclared, listRegistries, readConfig, registriesDir, setActive } from '../src/workspace/config.js';
import { resolveRegistry } from '../src/workspace/resolve.js';
import { MemoryStore } from '../src/store/memory.js';
import { createContext } from '../src/app/context.js';
import { describe as describeRegistry } from '../src/app/describe.js';
import type { Entry } from '../src/domain/entry.js';

let home: string;
let env: NodeJS.ProcessEnv;
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'rsfy-home-'));
  env = { RESOURCIFY_HOME: home };
});

describe('init', () => {
  it('默认创建名为 default 的注册表，写入 source 与 note 两种声明', () => {
    const r = initRegistry({ env, at: '2026-09-15' });
    expect(r.root).toBe(join(registriesDir(env), 'default'));
    expect(r.created).toBe(true);
    expect(r.kinds).toEqual(['source', 'note']);
    expect(Object.keys(read(join(r.root, 'kinds.json')))).toEqual(['source', 'note']);
    expect(read(join(r.root, 'coverage.json'))).toEqual({ scenarios: [] });
  });

  it('source 的指纹声明为 external：source add 直接写入字节 sha256，不经过声明的字段', () => {
    const spec = templateKinds('note').source;
    expect(spec.fingerprint).toEqual({ external: '原件的字节 sha256' });
    expect(spec.position).toEqual({ segments: ['group', 'slug', 'captured'], lastOptional: true });
    expect(templateKinds('empty')).toEqual({ source: spec });
  });

  it('清单记录指纹版本，不改变任何指纹的值', () => {
    const r = initRegistry({ env, at: '2026-09-15', core: '0.1.0' });
    const m = read(join(r.root, 'resourcify.json'));
    expect(isManifest(m)).toBe(true);
    expect(m.fingerprintVersion).toBe(FINGERPRINT_VERSION);
    expect(m.name).toBe('default');
    expect((m.storage as { kind: string }).kind).toBe('local');
  });

  it('对已有注册表只补写清单，不触碰类型声明', () => {
    const root = mkdtempSync(join(tmpdir(), 'rsfy-old-'));
    writeFileSync(join(root, 'kinds.json'), JSON.stringify({ 'sop-step': { prefix: 'sop' } }));
    const r = initRegistry({ env, path: root, at: '2026-09-15' });
    expect(r.created).toBe(false);
    expect(r.manifestAdded).toBe(true);
    expect(Object.keys(read(join(root, 'kinds.json')))).toEqual(['sop-step']);
  });

  it('重复运行不重复写入清单', () => {
    const root = join(mkdtempSync(join(tmpdir(), 'rsfy-twice-')), 'reg');
    initRegistry({ env, path: root, at: '2026-09-15' });
    const again = initRegistry({ env, path: root, at: '2026-09-16' });
    expect(again.created).toBe(false);
    expect(again.manifestAdded).toBe(false);
    expect(read(join(root, 'resourcify.json')).createdAt).toBe('2026-09-15');
  });

  it('创建后设为激活，并出现在已知列表中', () => {
    const r = initRegistry({ env, name: 'sop', at: '2026-09-15' });
    expect(readConfig(env).active).toBe(r.root);
    expect(listRegistries(env)).toEqual([{ name: 'sop', root: r.root, active: true }]);
  });

  it('任意路径上的注册表没有名称，但激活后仍然出现在列表里', () => {
    const root = join(mkdtempSync(join(tmpdir(), 'rsfy-any-')), 'kb');
    const r = initRegistry({ env, path: root, at: '2026-09-15' });
    expect(r.manifest.name).toBeUndefined();
    expect(listRegistries(env)).toEqual([{ root: r.root, active: true }]);
  });
});

describe('解析顺序', () => {
  it('--registry 按名称解析：不含分隔符且 registries/<名称> 存在', () => {
    const r = initRegistry({ env, name: 'sop', at: '2026-09-15' });
    expect(resolveRegistry({ flag: 'sop', env, cwd: home })).toEqual({ root: r.root, via: 'flag-name' });
  });

  it('同名目录不存在时按路径处理，不静默落到别处', () => {
    const got = resolveRegistry({ flag: 'sop', env, cwd: home });
    expect(got).toEqual({ root: join(home, 'sop'), via: 'flag-path' });
  });

  it('含分隔符时一律按路径处理', () => {
    initRegistry({ env, name: 'sop', at: '2026-09-15' });
    expect(resolveRegistry({ flag: './sop', env, cwd: home })?.via).toBe('flag-path');
  });

  it('环境变量排在当前目录之前', () => {
    const a = initRegistry({ env, name: 'a', at: '2026-09-15' });
    const b = initRegistry({ env, name: 'b', at: '2026-09-15' });
    const got = resolveRegistry({ env: { ...env, RESOURCIFY_REGISTRY: a.root }, cwd: b.root });
    expect(got).toEqual({ root: a.root, via: 'env' });
  });

  it('站在注册表目录里时用当前目录，不落到激活的那一份', () => {
    const active = initRegistry({ env, name: 'active', at: '2026-09-15' });
    const here = initRegistry({ env, name: 'here', at: '2026-09-15', activate: false });
    setActive(active.root, env);
    expect(resolveRegistry({ env, cwd: here.root })).toEqual({ root: here.root, via: 'cwd' });
  });

  it('项目内的 ./registry 仅在确实存在时生效', () => {
    const project = mkdtempSync(join(tmpdir(), 'rsfy-proj-'));
    const active = initRegistry({ env, name: 'active', at: '2026-09-15' });
    expect(resolveRegistry({ env, cwd: project })).toEqual({ root: active.root, via: 'active' });
    initRegistry({ env, path: join(project, 'registry'), at: '2026-09-15', activate: false });
    expect(resolveRegistry({ env, cwd: project })).toEqual({ root: join(project, 'registry'), via: 'project' });
  });

  it('没有清单但有类型声明的旧目录同样算注册表', () => {
    const project = mkdtempSync(join(tmpdir(), 'rsfy-bare-'));
    mkdirSync(join(project, 'registry'));
    writeFileSync(join(project, 'registry', 'kinds.json'), '{}');
    expect(isRegistry(join(project, 'registry'))).toBe(true);
    expect(resolveRegistry({ env, cwd: project })?.via).toBe('project');
  });

  it('放着一份 kinds.json 模板的目录不算注册表，不能压过项目内的 ./registry', () => {
    const project = mkdtempSync(join(tmpdir(), 'rsfy-tmpl-'));
    writeFileSync(join(project, 'kinds.json'), '{}');
    mkdirSync(join(project, 'registry'));
    writeFileSync(join(project, 'registry', 'kinds.json'), '{}');
    expect(resolveRegistry({ env, cwd: project })).toEqual({ root: join(project, 'registry'), via: 'project' });
  });

  it('显式指定时裸的 kinds.json 仍然算注册表：那是使用者自己说的', () => {
    const bare = mkdtempSync(join(tmpdir(), 'rsfy-explicit-'));
    writeFileSync(join(bare, 'kinds.json'), '{}');
    expect(isRegistry(bare)).toBe(true);
    expect(isSelfDeclared(bare)).toBe(false);
    expect(resolveRegistry({ flag: bare, env, cwd: home })).toEqual({ root: bare, via: 'flag-path' });
  });

  it('都没有时返回 undefined，由调用方提示运行 init', () => {
    expect(resolveRegistry({ env, cwd: mkdtempSync(join(tmpdir(), 'rsfy-none-')) })).toBeUndefined();
  });
});

describe('清单的版本', () => {
  it('没有清单的注册表按第 1 版处理', () => {
    expect(fingerprintVersionOf(undefined)).toBe(FINGERPRINT_VERSION);
    expect(() => assertReadable(undefined)).not.toThrow();
  });

  it('未知版本必须阻断，不能继续读取', () => {
    const m = { ...newManifest({ at: '2026-09-15' }), fingerprintVersion: 2 };
    expect(() => assertReadable(m)).toThrow(/第 2 版/);
  });

  it('形状不合法的清单不予接受', () => {
    expect(isManifest({ schema: 'resourcify/registry/1' })).toBe(false);
    expect(isManifest({ ...newManifest({ at: '2026-09-15' }), fingerprintVersion: 0 })).toBe(false);
  });
});

describe('自述', () => {
  it('充当事实证据的原件不算未归档：它不产生派生条目，但用途已经完成', async () => {
    const store = new MemoryStore({
      source: { prefix: 'src', position: { segments: ['体系', '文号'] }, fingerprint: { external: '字节' }, asserts: ['role-holder'] },
      note: { prefix: 'note', position: { segments: ['组', '名'] }, fingerprint: { fields: ['data.text'] } },
    });
    const src = (id: string, key: string): Entry => ({ id, key, kind: 'source', title: key, fingerprint: `fp-${id}` });
    await store.entries('source').write([src('src_A', '甲/1号'), src('src_B', '乙/2号'), src('src_C', '丙/3号')]);
    await store.entries('note').write([{ id: 'note_1', key: '组/名', kind: 'note', title: 'n', fingerprint: 'f', sources: [{ sourceId: 'src_A' }] }]);
    await store.kg.write({
      facts: [{ id: 'fact_1', subject: '复核人', attribute: 'role-holder', value: '王芳', from: '2026-01-01', to: null, evidence: 'src_B', provenance: 'printed', status: 'active' }],
      entities: [],
    });

    const d = await describeRegistry(await createContext(store));
    expect(d.unfiled.ids).toEqual(['src_C']);
    expect(d.facts.asserters).toEqual(['source']);
    expect(d.entries).toBe(4);
  });
});
