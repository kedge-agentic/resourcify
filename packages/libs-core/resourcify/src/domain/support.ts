/**
 * 支持性系统的接入契约，即 §10.4 的三个接口：变更订阅、候选入口、advisory 槽位。
 *
 * 写入权限规则是整节的支点：分析器对 L4 与事实库没有直接写入权限，只有印刷线索例外。
 * 它产生候选与 advisory，不产生裁定，因此它的误差不会绕过人工裁定。
 */
import type { VersionRecord, VersionScope } from './version.js';

// ---------------------------------------------------------------- 变更订阅

export interface Change {
  kind: string;
  id: string;
  key: string;
  /**
   * `version`：条目记录产生了一个新版本，`scope` 说明变化范围。
   * `added` 与 `fingerprint` 是版本历史出现之前的写法，旧日志中仍然存在，不再新写。
   */
  what: 'version' | 'status' | 'source-added' | 'added' | 'fingerprint';
  at: string;
  /** 产生这条记录的那一次 commit。重新执行同一次 commit 时据此不重复追加。 */
  batch?: string;
  /** `what: 'version'` 时：新版本与上一版。 */
  version?: string;
  previous?: string;
  scope?: VersionScope;
}

/** 新版本对应的变更记录。补记的版本不是一次变化，不产生记录。 */
export function versionChanges(records: readonly VersionRecord[]): Change[] {
  return records
    .filter((r) => !r.backfill)
    .map((r) => ({
      kind: r.kind,
      id: r.id,
      key: r.key,
      what: 'version' as const,
      at: r.at,
      version: r.version,
      ...(r.previous ? { previous: r.previous } : {}),
      scope: r.scope,
      ...(r.batch ? { batch: r.batch } : {}),
    }));
}
