/**
 * 入口层的存储。经由核心的通用 `store.doc` / `store.log` 读写，磁盘位置与形状与拆分之前相同，
 * 既有注册表不需要迁移。
 */
import type { Doc, Log, Store } from '@kedge-agentic/resourcify';
import { EMPTY_LAYER, type Coverage, type EntryLayer, type Miss, type Nomination } from './model.js';

export const NOMINATIONS_PATH = 'entry/nominations.json';
export const ADOPTED_PATH = 'entry/adopted.json';
export const LAYER_PATH = '_derived/entry.json';
export const COVERAGE_PATH = 'coverage.json';
export const MISSES_PATH = 'entry/misses.jsonl';

/** 内容类候选（别名、轴、场景入口）。与事实候选分开，裁定者不同。 */
export const nominationsDoc = (store: Store): Doc<Nomination[]> => store.doc<Nomination[]>(NOMINATIONS_PATH, () => []);
export const adoptedDoc = (store: Store): Doc<Nomination[]> => store.doc<Nomination[]>(ADOPTED_PATH, () => []);
/** 派生物：整层可删除，从 adopted 重建。 */
export const layerDoc = (store: Store): Doc<EntryLayer> => store.doc<EntryLayer>(LAYER_PATH, () => EMPTY_LAYER);
/** 覆盖声明：S5 区分 not-covered 与 not-found 的唯一依据，也是评估集。 */
export const coverageDoc = (store: Store): Doc<Coverage> => store.doc<Coverage>(COVERAGE_PATH, () => ({ scenarios: [] }));
export const missesLog = (store: Store): Log<Miss> => store.log<Miss>(MISSES_PATH);
