/** argv 解析。ponytail: `process.argv` 够用,不引 commander。 */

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
  if (!v) throw new Error(`缺 --${name}`);
  return v;
}

/** 命令处理器:返回退出码,不给就是 0。要人判断的抛 `Blocked`(→ 2),其余错误抛 `Error`(→ 1)。 */
export type Command = (root: string, a: Args) => Promise<number | void>;
