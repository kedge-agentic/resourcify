/**
 * The seven resourcify skills as a bundled `ctx.skills` provider.
 *
 * The SKILL.md files come from `@kedge-agentic/resourcify-skills`, resolved at load time,
 * so every host bundle ships the same skills by dependency instead of by copy.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillDefinition, type SkillProvider } from '@deepseek-ai/dsh-skill';

export const PROVIDER_NAME = 'resourcify';
const INVOCATION = { modelInvocable: true, userInvocable: true } as const;

/** Where the skills package lives once installed. `require.resolve` works under Node and under vitest alike. */
export function skillsRoot(): string {
  return dirname(createRequire(import.meta.url).resolve('@kedge-agentic/resourcify-skills/package.json'));
}

interface Parsed {
  name: string;
  description: string;
  whenToUse?: string;
  body: string;
}

/** Minimal frontmatter reader: `name`, `description`, optional `whenToUse`; the rest is body. */
export function parseSkill(text: string): Parsed | undefined {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return undefined;
  const meta: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  if (!meta.name || !meta.description) return undefined;
  return { name: meta.name, description: meta.description, whenToUse: meta.whenToUse, body: m[2] };
}

/** One candidate per `<root>/<name>/SKILL.md`, sorted by name. */
export function listSkills(root: string): Array<SkillCandidate & { locator: string }> {
  const out: Array<SkillCandidate & { locator: string }> = [];
  for (const dir of readdirSync(root).sort()) {
    const file = join(root, dir, 'SKILL.md');
    let isFile = false;
    try {
      isFile = statSync(file).isFile();
    } catch {
      continue;
    }
    if (!isFile) continue;
    const parsed = parseSkill(readFileSync(file, 'utf8'));
    if (!parsed) continue;
    out.push({
      name: parsed.name,
      description: parsed.description,
      whenToUse: parsed.whenToUse,
      invocation: INVOCATION,
      source: 'bundled',
      provider: PROVIDER_NAME,
      resourceBase: { kind: 'directory', path: join(root, dir) },
      path: file,
      rank: BUNDLED_SKILL_RANK,
      locator: file,
    });
  }
  return out;
}

export function createSkillProvider(root: string = skillsRoot()): SkillProvider {
  return {
    name: PROVIDER_NAME,
    list: async () => listSkills(root),
    async get(candidate): Promise<SkillDefinition | undefined> {
      const file = String(candidate.locator);
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        return undefined;
      }
      const parsed = parseSkill(text);
      if (!parsed) return undefined;
      return {
        name: parsed.name,
        description: parsed.description,
        whenToUse: parsed.whenToUse,
        invocation: INVOCATION,
        source: 'bundled',
        provider: PROVIDER_NAME,
        resourceBase: candidate.resourceBase,
        path: file,
        content: parsed.body,
      };
    },
  };
}
