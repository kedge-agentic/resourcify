/**
 * The S5 discipline as a system-prompt section. Emitted only when the tools are visible in the
 * assembling scope, the same way dsh's own tool plugins do it.
 *
 * Sentences about a plugin's tools appear only when that plugin is declared: the prompt never names
 * a tool the model cannot call.
 */
import type { PluginName } from './plugins.js';

/** Between web fetch (2100) and LSP (2200) in dsh's central order table; a literal so a renamed key cannot break the load. */
export const PROMPT_ORDER = 2150;

export function promptText(plugins: ReadonlySet<PluginName>): string {
  return [
    'resourcify tools serve a governed registry of source material (regulations, SOPs, manuals, textbooks).',
    ...(plugins.has('findability')
      ? [
        'When a question depends on that material, call resourcify_find first and treat its result as final:',
        '`not-covered` means this registry does not cover the question, `not-found` means it should but nothing matched.',
        'In both cases say so; never answer from your own knowledge instead.',
      ]
      : [
        'When a question depends on that material, start from resourcify_describe and follow fields with resourcify_list.',
        'If the material is not there, say so; never answer from your own knowledge instead.',
      ]),
    'Read entries with resourcify_get and act on the companion before the text: a `supersededBy` target replaces the entry,',
    '`conflictsWith` means you must present both sides, `advisory` items report facts that changed after the text was written.',
    'For an ordered sequence of steps call resourcify_view on the container instead of assembling children yourself.',
    ...(plugins.has('facts') ? ['For "who / how much / which value is current" questions call resourcify_current_value; absence of an advisory does not mean nothing changed.'] : []),
    'Cite resources by id only, never by title, key, or path.',
    ...(plugins.has('facts') ? ['You may propose facts, entity links, or advisories with resourcify_nominate; they enter a review queue and are not decisions.'] : []),
  ].join(' ');
}

/** The prompt with every plugin declared. */
export const PROMPT_TEXT = promptText(new Set(['facts', 'findability', 'proposals']));
