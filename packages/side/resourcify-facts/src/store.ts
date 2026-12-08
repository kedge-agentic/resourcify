/**
 * 事实库的存储。经由核心的通用 `store.doc` 读写，磁盘位置与形状与拆分之前相同，
 * 既有注册表不需要迁移。
 */
import type { Doc, Store } from '@kedge-agentic/resourcify';
import { emptyKg, type Kg } from './model.js';
import type { Nominated } from './nominations.js';

export const KG_PATH = 'kg/store.json';
export const QUEUE_PATH = '_pending/facts.json';

export const kgDoc = (store: Store): Doc<Kg> =>
  store.doc<Kg>(KG_PATH, emptyKg, {
    wrap: (v) => ({ schema: 'resourcify/kg/1', ...v }),
    unwrap: (r: Partial<Kg>) => ({ facts: r.facts ?? [], entities: r.entities ?? [] }),
  });

/** 事实类候选队列。与内容队列分开，因为裁定者不同。 */
export const queueDoc = (store: Store): Doc<Nominated[]> =>
  store.doc<Nominated[]>(QUEUE_PATH, () => [], {
    wrap: (v) => ({ schema: 'resourcify/fact-queue/1', nominations: v }),
    unwrap: (r: { nominations?: Nominated[] }) => r.nominations ?? [],
  });
