// 检查仓库内 Markdown 的相对链接是否都能解析。用法：node scripts/check-links.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const SKIP = new Set(['node_modules', '.git', 'private', 'dist']);
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}
const bad = [];
for (const file of walk(process.cwd())) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    let target = m[1];
    if (/^(https?:|mailto:|ref:|#)/.test(target)) continue; // ref:// 是文档引用资源的写法，不是文件链接
    target = target.split('#')[0];
    if (!target) continue;
    if (!existsSync(normalize(join(dirname(file), decodeURIComponent(target))))) bad.push(`${file}: ${target}`);
  }
}
if (bad.length) {
  console.error(`断链 ${bad.length} 处：\n${bad.join('\n')}`);
  process.exit(1);
}
console.log('链接检查通过');
