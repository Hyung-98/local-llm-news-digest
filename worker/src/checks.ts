// 정답이 정해진 문제로 모델의 분류와 묶기를 채점한다. 글은 모두 지어냈다.
import type { Source } from '../../supabase/functions/_shared/feeds.ts'
import { classify, type Kind } from './classify.ts'
import { findSameStory } from './dedupe.ts'
import type { Generate } from './llm.ts'
import type { Candidate } from './store.ts'

export interface Check { name: string; expected: string; run: (gen: Generate) => Promise<string> }

const kindCheck = (expected: Kind, title: string, text: string): Check => ({
  name: `분류: ${title}`,
  expected,
  run: (gen) => classify(gen, { source: 'techcrunch', title, text }),
})

const CANDIDATES: Candidate[] = [
  { storyId: 11, titleKo: 'Moonriver, 글로 3D 공간을 만드는 모델 Riverworld 공개', firstLine: 'Moonriver가 글을 3D 공간으로 바꾸는 모델 Riverworld를 공개했다.', originalTitles: ['Moonriver releases Riverworld, a model that builds 3D worlds'] },
  { storyId: 12, titleKo: 'Pinecliff, 4억 달러 투자 유치', firstLine: 'AI 칩 스타트업 Pinecliff가 4억 달러를 유치했다.', originalTitles: ['AI chip startup Pinecliff raises $400M'] },
  { storyId: 13, titleKo: 'Larkfield 병원, 환자 기록 유출 확인', firstLine: 'Larkfield 병원이 AI 예약 도구를 통한 기록 유출을 확인했다.', originalTitles: ['Larkfield Hospital confirms leak through AI booking tool'] },
]

const sameCheck = (expected: number | null, source: Source, title: string, text: string): Check => ({
  name: `묶기: ${title}`,
  expected: String(expected),
  run: async (gen) => String(await findSameStory(gen, { source, title, text }, CANDIDATES)),
})

export const CHECKS: Check[] = [
  kindCheck('news', 'Brightloom launches a pocket translator', 'Brightloom on Monday released a pocket translator that runs without a network. It costs $129 and ships in March. The company says it covers 40 languages.'),
  kindCheck('news', 'Why regulators just fined Copperline', 'The fictional data agency fined Copperline $12 million on Friday for training on customer calls without consent. Copperline said it will appeal. The rules it broke took effect last year and require written consent.'),
  kindCheck('info', 'How to pick a vector database', 'This guide walks through five questions to ask before choosing a vector database: data size, update rate, filters, budget, and who will run it. We end with a checklist you can copy.'),
  kindCheck('info', 'The year AI got boring, and why that is good', 'I spent the year watching demos turn into plumbing. In my opinion that is progress. Looking back at twelve months of launches, the tools I still use are the dull ones.'),
  kindCheck('info', 'How Maple Bakery plans its ovens with an assistant', 'Maple Bakery has used an assistant for two years to plan its ovens. The owner explains how she writes the daily prompt, what she checks by hand, and what other small shops can copy.'),
  kindCheck('info', 'A conversation with a robot choreographer', 'We sat down with a choreographer who works with robots. She talks about rhythm, failure, and what dancers teach machines. The interview has been edited for length.'),
  sameCheck(12, 'decoder', 'Pinecliff lands $400 million to build inference chips', 'Chip startup Pinecliff has raised $400 million in new funding, the company announced. The money will go toward its first inference chip.'),
  sameCheck(13, 'marktechpost', 'Patient files exposed at Larkfield after booking bot flaw', 'A flaw in an AI booking bot exposed patient files at Larkfield Hospital, the hospital confirmed. It has switched the tool off.'),
  // 실제로 틀렸던 모양이다. 공식 블로그가 '우리'라고만 쓰고, 주제가 다른 회사의 소식과 비슷하다.
  sameCheck(null, 'openai', 'Building worlds from a sentence', 'Today we are sharing research on turning a sentence into a 3D world you can walk through. Our model keeps rooms consistent as you move. We are releasing a research preview.'),
  sameCheck(null, 'techcrunch', 'Pinecliff hires a new finance chief', 'AI chip startup Pinecliff has hired a finance chief from a rival chip maker. She starts in January and will report to the founder.'),
  sameCheck(null, 'techcrunch', 'AI chip startup Stonewell raises $400M', 'Stonewell, which designs AI chips for cars, has raised $400 million. The round was led by an investor that has not backed chip firms before.'),
  sameCheck(null, 'mit', 'Hospitals are rethinking AI booking tools', 'After several leaks this year, hospital leaders describe how they now review booking tools. Most ask vendors for an outside audit first.'),
]
