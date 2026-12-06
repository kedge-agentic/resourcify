/**
 * 中文示范语料：客服退款 SOP。
 *
 * 全部为演示数据，不对应真实人员、真实文件或真实业务授权。
 *
 * 这一套语料覆盖五处静默错误：使用者与材料用词不一致、版本已被取代、需要成串内容、
 * 内容中提及的事实已变更、超出覆盖范围。每一处都能在建好的注册表上复现。
 */
import type { Corpus } from './corpus.js';

const SOP_2024 = `# 跨境订单退款操作规程

文号：客服规〔2024〕7号　　自 2024-03-01 起施行

## 第一阶段　受理

1. 核对订单号与收款账户。
2. 确认是否在可退期内（自签收日起 15 日内）。
3. 登记差错单，记录差错类型与金额。

## 第二阶段　审批

1. 金额 ≤ 500 元由值班主管审批。
2. 金额 > 500 元报财务复核。
`;

const SOP_2026 = `# 跨境订单逆向交易差错处理规程

文号：客服规〔2026〕3号　　自 2026-05-01 起施行

本规程施行之日起废止《跨境订单退款操作规程》（客服规〔2024〕7号）。

## 第一阶段　初审

1. 核对订单号、收款账户与下单账户是否一致。
2. 确认是否在可退期内（自签收日起 15 日内）。

## 第二阶段　审批

1. 金额 ≤ 800 元由值班主管审批。
2. 金额 > 800 元报财务复核（复核人：李明）。
`;

const RECORD_2024 = `# 跨境订单财务复核岗任职记录

文号：客服人〔2024〕1号

本文件为演示数据中的人工确认记录，不对应真实人员或业务授权。

经人事负责人确认，李明自 2024-03-01 起担任跨境订单财务复核人。该记录用于示例中的历史任职起点核验，后续任职变化以新的任免依据为准。
`;

const NOTICE_2026 = `# 关于李明同志职务任免的通知

文号：客服人〔2026〕11号　　2026-07-01

经研究决定：

1. 免去李明同志跨境订单财务复核人职务。
2. 由王芳同志接任跨境订单财务复核人，自 2026-07-01 起履职。

本通知自发布之日起执行。
`;

const MISS = '未命中:客户说钱退不回来';

export const ZH: Corpus = {
  lang: 'zh',
  summary: '客服退款 SOP：两个版次、一次跨层级取代、一次任职变更。',
  materialDir: '材料',
  materials: [
    { file: '退款操作规程-2024.md', text: SOP_2024 },
    { file: '退款操作规程-2026.md', text: SOP_2026 },
    { file: '任职记录-2024.md', text: RECORD_2024 },
    { file: '任免通知-2026.md', text: NOTICE_2026 },
  ],

  kinds: {
    source: {
      prefix: 'src',
      // 末段可选：既有文件按体系与文号定位，末段留空；口头捕获的一句话补上捕获时刻，
      // 因为同一位置上的两次表述是两次事件，需要各自留档。
      position: { segments: ['体系', '文号', '捕获'], lastOptional: true },
      fingerprint: { fields: ['data.locator'] },
      asserts: ['role-holder'],
    },
    /** 证据捕获。口头说的一件事要成为事实的依据，必须先有身份。不是通用笔记。 */
    note: {
      prefix: 'note',
      position: { segments: ['分组', '标识'] },
      fingerprint: { fields: ['data.text'] },
    },
    'sop-stage': {
      prefix: 'stg',
      position: { segments: ['流程', '阶段'] },
      fingerprint: { fields: ['title'] },
      conflictPolicy: 'latest-effective',
      // 阶段是步骤的容器：阶段被整体取代时，步骤继承取代关系；现行视图按阶段组装步骤。
      fields: { steps: { description: '这一阶段的操作步骤', unit: 'sop-step', forms: [{ format: 'text/plain', content: 'data.text' }] } },
    },
    'sop-step': {
      prefix: 'sop',
      position: { segments: ['流程', '阶段', '步'] },
      fingerprint: { fields: ['data.text'] },
      conflictPolicy: 'latest-effective',
      mentions: ['role-holder'],
    },
  },

  coverage: {
    scenarios: [
      { scenario: '客服 agent 为了处理跨境退款需要那一步的操作要求', covered: true },
      { scenario: '质检为了核对是否照做需要那一步的稳定 id', covered: true },
      { scenario: '财务为了核对口径需要月结规则', covered: false },
      { scenario: '法务为了应诉需要判例', covered: false },
    ],
  },

  sources: [
    {
      kind: 'source',
      segments: ['客服规', '客服规〔2024〕7号'],
      file: '退款操作规程-2024.md',
      title: '跨境订单退款操作规程',
      docNumber: '客服规〔2024〕7号',
      from: '2024-03-01',
      basis: 'printed',
      mediaType: 'text/markdown',
    },
    {
      kind: 'source',
      segments: ['客服规', '客服规〔2026〕3号'],
      file: '退款操作规程-2026.md',
      title: '跨境订单逆向交易差错处理规程',
      docNumber: '客服规〔2026〕3号',
      from: '2026-05-01',
      basis: 'printed',
      mediaType: 'text/markdown',
      supersedes: ['客服规〔2024〕7号'],
      supersedesText: '本规程施行之日起废止《跨境订单退款操作规程》（客服规〔2024〕7号）。',
    },
    {
      kind: 'source',
      segments: ['客服人', '客服人〔2024〕1号'],
      file: '任职记录-2024.md',
      title: '跨境订单财务复核岗任职记录',
      docNumber: '客服人〔2024〕1号',
      from: '2024-03-01',
      basis: 'human',
      mediaType: 'text/markdown',
    },
    {
      kind: 'source',
      segments: ['客服人', '客服人〔2026〕11号'],
      file: '任免通知-2026.md',
      title: '关于李明同志职务任免的通知',
      docNumber: '客服人〔2026〕11号',
      from: '2026-07-01',
      basis: 'printed',
      mediaType: 'text/markdown',
    },
  ],

  // 边界依据材料上印刷的结构标记，不依据语义相似度，也不依据固定长度。
  extract: {
    process: '跨境退款',
    stagePattern: '^##\\s*第.阶段[　\\s]+(.+?)\\s*$',
    stepPattern: '^(\\d+)\\.\\s+(.+?)\\s*$',
    extractorVersion: 'sop-md/1',
    titleLength: 20,
  },

  editions: [
    {
      docNumber: '客服规〔2024〕7号',
      layers: [
        { layer: 'stage', kind: 'sop-stage' },
        { layer: 'step', kind: 'sop-step' },
      ],
    },
    {
      docNumber: '客服规〔2026〕3号',
      layers: [
        { layer: 'stage', kind: 'sop-stage' },
        { layer: 'step', kind: 'sop-step' },
      ],
      adjudications: [
        {
          kind: 'sop-stage',
          by: '客服内容负责人',
          decisions: [
            {
              key: '跨境退款/受理',
              action: 'supersededBy',
              targetKey: '跨境退款/初审',
              provenance: 'human',
              basis: '2026 版将「受理」改名为「初审」，并将登记差错单一步并入业务系统。无法逐条对应，因此在阶段层级建立取代关系。',
            },
          ],
        },
        {
          kind: 'sop-step',
          by: '客服内容负责人',
          decisions: [
            { key: '跨境退款/受理/01', action: 'inherit', reason: '所属阶段「受理」已被「初审」整体取代，子项按继承取得答案，不逐条建立关系。' },
            { key: '跨境退款/受理/02', action: 'inherit', reason: '所属阶段「受理」已被「初审」整体取代，子项按继承取得答案，不逐条建立关系。' },
            { key: '跨境退款/受理/03', action: 'retire', reason: '登记差错单改由业务系统自动生成，新规程中没有对应的步骤，因此废止且无替代。' },
          ],
        },
      ],
    },
  ],

  // 旧事实先登记，再由任免通知取代：旧事实注销并建立取代关系，不静默覆盖。
  facts: [
    { kind: 'source', subject: '跨境订单财务复核人', attribute: 'role-holder', value: '李明', from: '2024-03-01', evidenceDoc: '客服人〔2024〕1号', provenance: 'human' },
    { kind: 'source', subject: '跨境订单财务复核人', attribute: 'role-holder', value: '王芳', from: '2026-07-01', evidenceDoc: '客服人〔2026〕11号', provenance: 'printed' },
  ],

  sweep: { subject: '跨境订单财务复核人', attribute: 'role-holder', by: '事实负责人（人事）', accept: [1] },

  // 使用者的表述与材料上印刷的用词不一致，第二条超出本轮覆盖范围。两条都会留下未命中记录。
  probes: ['客户说钱退不回来', '财务为了核对口径需要月结规则'],

  nominations: [
    { type: 'alias', from: '钱退不回来', to: '初审', evidence: MISS, provenance: 'human' },
    {
      type: 'entrypoint',
      scenario: '客服 agent 为了处理跨境退款需要那一步的操作要求',
      idKind: 'sop-step',
      idKeys: ['跨境退款/初审/01'],
      evidence: MISS,
      provenance: 'human',
    },
  ],
};
