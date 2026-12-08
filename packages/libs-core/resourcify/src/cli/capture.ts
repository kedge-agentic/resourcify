/**
 * 人工单条写入的适配器。
 *
 * 正文必须先落盘：原件的身份依据字节，没有字节就没有指纹，也就没有可复核的证据。
 * 计算字节指纹与选择落盘位置都在这一层，用例层不访问文件系统。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { capture, retire } from '../app/capture.js';
import { byteFingerprint } from '../store/fs.js';
import { openContext } from '../open.js';
import { all, need, one, type Command } from './args.js';

const DEFAULT_KIND = 'note';
const DEFAULT_SOURCE_KIND = 'source';

/** 时刻中的冒号与小数点在部分文件系统上不可用，替换后仍然保持可排序。 */
const stampOf = (at: Date): string => at.toISOString().replace(/[:.]/g, '-');
const safe = (s: string): string => s.replace(/[/\\:*?"<>|\0]/g, '_').replace(/^\.+/, '_') || '_';

export const cmdAdd: Command = async (root, a) => {
  const segments = all(a, 'segment');
  if (!segments.length) throw new Error('缺少 --segment。条目的位置由段值决定，至少需要一段。');
  const file = one(a, 'file');
  const text = file ? readFileSync(file, 'utf8') : one(a, 'text');
  if (!text) throw new Error('缺少 --text 或 --file。正文是这一条的内容，也是它的证据。');

  const ctx = await openContext(root);
  const kind = one(a, 'kind') ?? DEFAULT_KIND;
  const sourceKind = one(a, 'source-kind') ?? DEFAULT_SOURCE_KIND;
  const captured = stampOf(ctx.now());

  // 原件落在注册表内，与派生条目一同搬移。位置取自段值，末段是捕获时刻。
  const locator = join(root, '_materials', safe(kind), `${segments.map(safe).join('_')}_${captured}.md`);
  mkdirSync(join(root, '_materials', safe(kind)), { recursive: true });
  writeFileSync(locator, text.endsWith('\n') ? text : `${text}\n`);

  const r = await capture(ctx, {
    kind,
    sourceKind,
    segments,
    sourceSegments: [...segments, captured],
    title: one(a, 'title') ?? text.trim().split('\n')[0].slice(0, 40),
    text,
    locator,
    bytes: byteFingerprint(locator),
    ...(one(a, 'description') ? { description: one(a, 'description') as string } : {}),
  });

  console.log(`${r.entry.id}\t${r.entry.key}\t${r.created ? '新增' : '已修订'}`);
  console.log(`原件 ${r.source.id}\t${r.source.key}${r.sourceExisted ? '（同一份字节，未重复登记）' : ''}`);
  if (r.supersededSource) console.log(`此前那一次捕获 ${r.supersededSource} 已被本次取代并注销，仍然按 id 取得到。`);
  console.log('需要引用这句话当时的原文时，引用原件：条目可以被修订，原件不可以。');
};

export const cmdRetire: Command = async (root, a) => {
  const id = a._[1];
  if (!id) throw new Error("用法：resourcify retire <id> --basis '<理由>' [--superseded-by <id>] [--from <日期>]");
  const basis = one(a, 'basis');
  if (!basis?.trim()) throw new Error("缺少 --basis。注销是一项决定，理由必须写得下来：resourcify retire <id> --basis '<理由>'");
  const r = await retire(await openContext(root), {
    id,
    basis,
    ...(one(a, 'superseded-by') ? { supersededBy: need(a, 'superseded-by') } : {}),
    ...(one(a, 'from') ? { from: need(a, 'from') } : {}),
  });
  console.log(`${r.entry.id}\t${r.entry.key}\t已注销`);
  console.log(r.supersededBy ? `建立取代关系：指向 ${r.supersededBy}（关系共 ${r.relations} 条，闭包已重算）` : '废止且无替代。没有任何指针指向它，这是最容易被遗漏的一种情况。');
  console.log('条目仍然按 id 取得到，只是不再进入索引。');
};
