/**
 * 英文示范语料：客服退款 SOP。
 *
 * 全部为演示数据，不对应真实人员、真实文件或真实业务授权。
 *
 * 它与中文语料**结构相同、内容独立**，不是译文：中文语料的 key 中含中文段值，直接翻译会
 * 改变 key 与指纹。两份各自构建，互不影响。
 *
 * 覆盖的仍然是同样五处静默错误：使用者与材料用词不一致、版本已被取代、需要成串内容、
 * 内容中提及的事实已变更、超出覆盖范围。
 *
 * 阶段名刻意取单词而不带空格：段值会成为索引文件名与 `index://` 的路径，含空格的段值需要
 * 额外的转义约定，而示范语料不应当把一处尚未验证的边界引进来。
 */
import type { Corpus } from './corpus.js';

const SOP_2024 = `# Cross-Border Order Refund Procedure

Document: CS-PROC-2024-07    Effective 2024-03-01

## Stage 1 - Intake

1. Check the order number against the receiving account.
2. Confirm the request falls inside the return window (15 days from delivery).
3. Open a discrepancy ticket recording the type and the amount.

## Stage 2 - Approval

1. Amounts of 500 or less are approved by the duty supervisor.
2. Amounts above 500 go to finance review.
`;

const SOP_2026 = `# Cross-Border Reverse Transaction Exception Procedure

Document: CS-PROC-2026-03    Effective 2026-05-01

This procedure repeals the Cross-Border Order Refund Procedure (CS-PROC-2024-07) on the date it takes effect.

## Stage 1 - Screening

1. Check that the order number, the receiving account and the ordering account agree.
2. Confirm the request falls inside the return window (15 days from delivery).

## Stage 2 - Approval

1. Amounts of 800 or less are approved by the duty supervisor.
2. Amounts above 800 go to finance review (reviewer: Lee Morgan).
`;

const RECORD_2024 = `# Cross-Border Finance Reviewer Assignment Record

Document: CS-HR-2024-01

This file is sample data. It does not correspond to a real person, a real document, or a real authorisation.

Confirmed by the people lead: Lee Morgan has held the cross-border finance reviewer role since 2024-03-01. This record establishes the historical starting point used in the example. Any later change takes its authority from a new appointment notice.
`;

const NOTICE_2026 = `# Notice of Change to the Cross-Border Finance Reviewer Role

Document: CS-HR-2026-11    2026-07-01

Decided:

1. Lee Morgan is released from the cross-border finance reviewer role.
2. Robin Avery takes over the cross-border finance reviewer role, effective 2026-07-01.

This notice applies from the date of issue.
`;

const MISS = 'miss:the customer says the money never came back';

export const EN: Corpus = {
  lang: 'en',
  summary: 'Customer-service refund SOP: two editions, one cross-level supersession, one change of role holder.',
  materialDir: 'materials',
  materials: [
    { file: 'refund-procedure-2024.md', text: SOP_2024 },
    { file: 'refund-procedure-2026.md', text: SOP_2026 },
    { file: 'reviewer-record-2024.md', text: RECORD_2024 },
    { file: 'appointment-notice-2026.md', text: NOTICE_2026 },
  ],

  kinds: {
    source: {
      prefix: 'src',
      // 末段可选：既有文件按体系与文号定位，末段留空；口头捕获的一句话补上捕获时刻，
      // 因为同一位置上的两次表述是两次事件，需要各自留档。
      position: { segments: ['series', 'document', 'captured'], lastOptional: true },
      fingerprint: { fields: ['data.locator'] },
      asserts: ['role-holder'],
    },
    /** 证据捕获。口头说的一件事要成为事实的依据，必须先有身份。不是通用笔记。 */
    note: {
      prefix: 'note',
      position: { segments: ['group', 'slug'] },
      fingerprint: { fields: ['data.text'] },
    },
    'sop-stage': {
      prefix: 'stg',
      position: { segments: ['process', 'stage'] },
      fingerprint: { fields: ['title'] },
      conflictPolicy: 'latest-effective',
      // A stage contains its steps: when a stage is superseded as a whole, its steps inherit the replacement, and the current view assembles steps by stage.
      fields: { steps: { description: 'The operating steps of this stage', unit: 'sop-step', forms: [{ format: 'text/plain', content: 'data.text' }] } },
    },
    'sop-step': {
      prefix: 'sop',
      position: { segments: ['process', 'stage', 'step'] },
      fingerprint: { fields: ['data.text'] },
      conflictPolicy: 'latest-effective',
      mentions: ['role-holder'],
    },
  },

  coverage: {
    scenarios: [
      { scenario: 'a support agent handling a cross-border refund needs the requirement for one step', covered: true },
      { scenario: 'quality assurance needs a stable id for one step in order to check whether it was followed', covered: true },
      { scenario: 'finance needs the month-end reconciliation rule', covered: false },
      { scenario: 'legal needs case precedent for a dispute', covered: false },
    ],
  },

  sources: [
    {
      kind: 'source',
      segments: ['CS-PROC', 'CS-PROC-2024-07'],
      file: 'refund-procedure-2024.md',
      title: 'Cross-Border Order Refund Procedure',
      docNumber: 'CS-PROC-2024-07',
      from: '2024-03-01',
      basis: 'printed',
      mediaType: 'text/markdown',
    },
    {
      kind: 'source',
      segments: ['CS-PROC', 'CS-PROC-2026-03'],
      file: 'refund-procedure-2026.md',
      title: 'Cross-Border Reverse Transaction Exception Procedure',
      docNumber: 'CS-PROC-2026-03',
      from: '2026-05-01',
      basis: 'printed',
      mediaType: 'text/markdown',
      supersedes: ['CS-PROC-2024-07'],
      supersedesText: 'This procedure repeals the Cross-Border Order Refund Procedure (CS-PROC-2024-07) on the date it takes effect.',
    },
    {
      kind: 'source',
      segments: ['CS-HR', 'CS-HR-2024-01'],
      file: 'reviewer-record-2024.md',
      title: 'Cross-Border Finance Reviewer Assignment Record',
      docNumber: 'CS-HR-2024-01',
      from: '2024-03-01',
      basis: 'human',
      mediaType: 'text/markdown',
    },
    {
      kind: 'source',
      segments: ['CS-HR', 'CS-HR-2026-11'],
      file: 'appointment-notice-2026.md',
      title: 'Notice of Change to the Cross-Border Finance Reviewer Role',
      docNumber: 'CS-HR-2026-11',
      from: '2026-07-01',
      basis: 'printed',
      mediaType: 'text/markdown',
    },
  ],

  // 边界依据材料上印刷的结构标记，不依据语义相似度，也不依据固定长度。
  extract: {
    process: 'cross-border-refund',
    stagePattern: '^##\\s*Stage\\s*\\d+\\s*-\\s*(.+?)\\s*$',
    stepPattern: '^(\\d+)\\.\\s+(.+?)\\s*$',
    extractorVersion: 'sop-md/1',
    titleLength: 40,
  },

  editions: [
    {
      docNumber: 'CS-PROC-2024-07',
      layers: [
        { layer: 'stage', kind: 'sop-stage' },
        { layer: 'step', kind: 'sop-step' },
      ],
    },
    {
      docNumber: 'CS-PROC-2026-03',
      layers: [
        { layer: 'stage', kind: 'sop-stage' },
        { layer: 'step', kind: 'sop-step' },
      ],
      adjudications: [
        {
          kind: 'sop-stage',
          by: 'customer-service content owner',
          decisions: [
            {
              key: 'cross-border-refund/Intake',
              action: 'supersededBy',
              targetKey: 'cross-border-refund/Screening',
              provenance: 'human',
              basis: 'The 2026 edition renames Intake to Screening and moves ticket creation into the business system. The steps do not correspond one to one, so the replacement is recorded at the stage level.',
            },
          ],
        },
        {
          kind: 'sop-step',
          by: 'customer-service content owner',
          decisions: [
            { key: 'cross-border-refund/Intake/01', action: 'inherit', reason: 'The parent stage Intake was replaced wholesale by Screening. Children inherit the answer; no per-step relation is recorded.' },
            { key: 'cross-border-refund/Intake/02', action: 'inherit', reason: 'The parent stage Intake was replaced wholesale by Screening. Children inherit the answer; no per-step relation is recorded.' },
            { key: 'cross-border-refund/Intake/03', action: 'retire', reason: 'Ticket creation moved into the business system and the new procedure has no corresponding step, so this one is withdrawn with no successor.' },
          ],
        },
      ],
    },
  ],

  // 旧事实先登记，再由任免通知取代：旧事实注销并建立取代关系，不静默覆盖。
  facts: [
    { kind: 'source', subject: 'cross-border finance reviewer', attribute: 'role-holder', value: 'Lee Morgan', from: '2024-03-01', evidenceDoc: 'CS-HR-2024-01', provenance: 'human' },
    { kind: 'source', subject: 'cross-border finance reviewer', attribute: 'role-holder', value: 'Robin Avery', from: '2026-07-01', evidenceDoc: 'CS-HR-2026-11', provenance: 'printed' },
  ],

  sweep: { subject: 'cross-border finance reviewer', attribute: 'role-holder', by: 'fact owner (people team)', accept: [1] },

  // 使用者的表述与材料上印刷的用词不一致，第二条超出本轮覆盖范围。两条都会留下未命中记录。
  probes: ['the customer says the money never came back', 'finance needs the month-end reconciliation rule'],

  nominations: [
    { type: 'alias', from: 'money never came back', to: 'Screening', evidence: MISS, provenance: 'human' },
    {
      type: 'entrypoint',
      scenario: 'a support agent handling a cross-border refund needs the requirement for one step',
      idKind: 'sop-step',
      idKeys: ['cross-border-refund/Screening/01'],
      evidence: MISS,
      provenance: 'human',
    },
  ],
};
