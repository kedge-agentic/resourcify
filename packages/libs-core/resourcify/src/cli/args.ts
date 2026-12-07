/** argv 解析。ponytail: 直接解析 `process.argv`，不引入 commander。 */

export interface Args {
  _: string[];
  flags: Map<string, string[]>;
}

export function parse(argv: readonly string[]): Args {
  const _: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      _.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
    const value = eq === -1 ? (argv[i + 1]?.startsWith('--') ? '' : (argv[++i] ?? '')) : a.slice(eq + 1);
    const b = flags.get(name);
    if (b) b.push(value);
    else flags.set(name, [value]);
  }
  return { _, flags };
}

export const one = (a: Args, name: string): string | undefined => a.flags.get(name)?.[0];
export const all = (a: Args, name: string): string[] => a.flags.get(name) ?? [];
export function need(a: Args, name: string): string {
  const v = one(a, name);
  if (!v) throw new Error(`缺少 --${name}`);
  return v;
}

/** 命令处理器：返回退出码，未返回时为 0。需要人工裁定的情况抛出 `Blocked`（退出码 2），其余错误抛出 `Error`（退出码 1）。 */
export type Command = (root: string, a: Args) => Promise<number | void>;

/**
 * `--kinds a,b`（可重复）。未给出时返回 `undefined`，表示挂载全部；给出但解析为空时报错：
 * 空列表不是「全部」。
 */
export function kindsFlag(a: Args): string[] | undefined {
  if (!a.flags.has('kinds')) return undefined;
  const kinds = all(a, 'kinds').flatMap((v) => v.split(',')).map((x) => x.trim()).filter(Boolean);
  if (!kinds.length) throw new Error('挂载范围为空：--kinds 给出了参数，但没有任何 kind。不指定 --kinds 表示挂载全部。');
  return kinds;
}
