import { describe, expect, test } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import {
  buildDocumentOovContext,
  findNextWordEndInDoc,
  findPrevWordStartInDoc,
  findTokenAtColumn,
  findWordBoundsInDoc,
  resolveDoubleClickRange,
  segmentLine,
} from '../index';
import { toggleInlineMarker, type CommandTarget } from '@/editor/keymaps/markdownCommands';

function wordsOnly(line: string, docForOov?: string): string[] {
  const ctx = docForOov ? buildDocumentOovContext(docForOov) : undefined;
  return segmentLine(line, ctx)
    .filter((t) => t.kind === 'word')
    .map((t) => t.text);
}

describe('4-Stage Hybrid CJK + English + Markdown Word Segmentation', () => {
  test('strictly partitions mixed Chinese + English without spaces (UAX #24)', () => {
    expect(wordsOnly('用TTFT、TPOT和吞吐量(Tokens/s)来描述端到端推理延迟')).toEqual([
      '用',
      'TTFT',
      'TPOT',
      '和',
      '吞吐量',
      'Tokens',
      's',
      '来',
      '描述',
      '端到端',
      '推理',
      '延迟',
    ]);

    expect(wordsOnly('使用React19和TypeScript开发大模型知识库与微服务网关')).toEqual([
      '使用',
      'React19',
      '和',
      'TypeScript',
      '开发',
      '大模型',
      '知识库',
      '与',
      '微服务',
      '网关',
    ]);

    expect(wordsOnly('视频A的标签，压测llmgateway，图片压缩控制在200KB以内')).toEqual([
      '视频',
      'A',
      '的',
      '标签',
      '压测',
      'llmgateway',
      '图片',
      '压缩',
      '控制',
      '在',
      '200KB',
      '以内',
    ]);
  });

  test('Viterbi DAG-DP + Domain Lexicon repairs modern Chinese & tech terms split by raw ICU', () => {
    expect(wordsOnly('点击下划线、高亮标注、侧边栏、快捷键、代码块和工作区')).toEqual([
      '点击',
      '下划线',
      '高亮',
      '标注',
      '侧边栏',
      '快捷键',
      '代码块',
      '和',
      '工作区',
    ]);

    expect(wordsOnly('异步并发压测脚本，验证PagedAttention分页注意力解决显存浪费')).toEqual([
      '异步',
      '并发',
      '压测',
      '脚本',
      '验证',
      'PagedAttention',
      '分页注意力',
      '解决',
      '显存',
      '浪费',
    ]);

    expect(wordsOnly('虚拟内存分页(Paging)与block页表和KV缓存命中率')).toEqual([
      '虚拟内存',
      '分页',
      'Paging',
      '与',
      'block',
      '页表',
      '和',
      'KV',
      '缓存',
      '命中率',
    ]);

    expect(wordsOnly('反向代理、负载均衡、容器化部署、消息队列、死锁、协程、闭包')).toEqual([
      '反向代理',
      '负载均衡',
      '容器化',
      '部署',
      '消息队列',
      '死锁',
      '协程',
      '闭包',
    ]);
  });

  test('preserves atomic technical tokens & genuine CJK-Latin hybrid nouns', () => {
    expect(wordsOnly('假设你打开B站想学做菜，面向对象C端用户')).toEqual([
      '假设',
      '你',
      '打开',
      'B站',
      '想学',
      '做菜',
      '面向',
      '对象',
      'C端',
      '用户',
    ]);

    expect(wordsOnly('在2026年12月发布v2.3.1版本，支持UTF-8与C++和Node.js')).toEqual([
      '在',
      '2026',
      '年',
      '12',
      '月',
      '发布',
      'v2.3.1',
      '版本',
      '支持',
      'UTF-8',
      '与',
      'C++',
      '和',
      'Node.js',
    ]);

    expect(wordsOnly('CamelCaseIdentifier和snake_case_var以及kebab-case-name')).toEqual([
      'CamelCaseIdentifier',
      '和',
      'snake_case_var',
      '以及',
      'kebab',
      'case',
      'name',
    ]);
  });

  test('isolates Markdown inline syntax markers so words never fuse with ** / <u> / == / `', () => {
    const line = '我们支持**加粗文本**、<u>下划线</u>、`inlineCode`和==高亮==';
    const tokens = segmentLine(line);
    const texts = tokens.map((t) => t.text);

    expect(texts).toContain('**');
    expect(texts).toContain('<u>');
    expect(texts).toContain('</u>');
    expect(texts).toContain('==');
    expect(texts).toContain('`');
    expect(wordsOnly(line)).toEqual([
      '我们',
      '支持',
      '加粗',
      '文本',
      '下划线',
      'inlineCode',
      '和',
      '高亮',
    ]);
  });

  test('discovers document-specific OOV terms via Bouma NPMI + Left/Right Entropy', () => {
    const doc = [
      '今天我们在星云引擎上做了全量压测，发现星云引擎的冷启动非常快。',
      '接着我们把星云引擎部署到新节点，验证星云引擎在高负载下的稳定性。',
      '团队决定采用星云引擎作为下一代核心底座。',
    ].join('\n');

    const ctx = buildDocumentOovContext(doc);
    expect(ctx.discoveredTerms).toContain('星云引擎');
    expect(wordsOnly('今天我们在星云引擎上做了全量压测', doc)).toContain('星云引擎');
  });

  test('disambiguates clicks right on the Han-Latin seam using pointer side assoc', () => {
    const line = '使用React19开发';
    // Boundary at col 2 sits directly between '使用' (0..2) and 'React19' (2..9)
    const leftSide = findTokenAtColumn(line, 2, -1);
    const rightSide = findTokenAtColumn(line, 2, 1);

    expect(leftSide?.text).toBe('使用');
    expect(rightSide?.text).toBe('React19');
  });

  test('compensates Live Preview reveal shift when click #2 lands on revealed ** or <u>', () => {
    const line = '点击<u>下划线</u>测试';
    // Suppose click #1 had placed cursor at pos 6 (inside '下划线' at 5..8),
    // revealing '<u>' (2..5) so click #2 at the same pixel now lands on '<u>' at pos 3.
    const resolved = resolveDoubleClickRange(line, 0, line, 3, 1, {
      pos: 6,
      sameLine: true,
    });

    expect(line.slice(resolved.from, resolved.to)).toBe('下划线');
  });

  test('keyboard word navigation (forward/backward) steps cleanly across CJK & mixed tokens', () => {
    const text = '使用React19开发大模型';
    const p1 = findNextWordEndInDoc(text, 0, 1);
    expect(text.slice(0, p1)).toBe('使用');

    const p2 = findNextWordEndInDoc(text, p1, 1);
    expect(text.slice(p1, p2)).toBe('React19');

    const p3 = findNextWordEndInDoc(text, p2, 1);
    expect(text.slice(p2, p3)).toBe('开发');

    const p4 = findNextWordEndInDoc(text, p3, 1);
    expect(text.slice(p3, p4)).toBe('大模型');

    const back1 = findPrevWordStartInDoc(text, p4, 1);
    expect(text.slice(back1, p4)).toBe('大模型');

    const back2 = findPrevWordStartInDoc(text, back1, 1);
    expect(text.slice(back2, back1)).toBe('开发');

    const back3 = findPrevWordStartInDoc(text, back2, 1);
    expect(text.slice(back3, back2)).toBe('React19');
  });

  test('collapsed-caret inline formatting (Cmd+B / Cmd+U) wraps only the exact Chinese word', () => {
    const doc = '解决显存浪费问题';
    // Caret sits between '显' and '存' (offset 3)
    const bounds = findWordBoundsInDoc(doc, 3);
    expect(bounds).toEqual({ from: 2, to: 4 });

    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(3),
    });
    const target: CommandTarget = {
      get state() {
        return state;
      },
      dispatch: ((spec: Parameters<EditorState['update']>[0]) => {
        state = state.update(spec).state;
      }) as CommandTarget['dispatch'],
    };

    toggleInlineMarker(target, '<u>', '</u>');
    expect(state.doc.toString()).toBe('解决<u>显存</u>浪费问题');
  });
});
