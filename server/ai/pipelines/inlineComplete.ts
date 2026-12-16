import type { WorkspaceRagEngine } from '../rag/retriever.ts';
import type { AiRouter } from '../router.ts';
import type {
  ChatMessage,
  InlineCompletionCandidate,
  InlineCompletionRequest,
  RagSourceRef,
} from '../types.ts';

const OPTION_HEADER_RE = /<<<OPTION:([^\n>]{1,28})>>>[ \t]*\r?\n?/g;
const END_TAG_RE = /<<<END>>>[\s\S]*$/;

/**
 * Strip accidental echo of prefix tail or suffix head so ghost text stitches
 * cleanly onto the exact cursor position without duplicated words or punctuation.
 */
export function stitchCandidateText(
  rawText: string,
  prefix: string,
  suffix: string
): string {
  let text = rawText.replace(/\r\n/g, '\n');

  // Strip stray outer ```markdown wrapper if model added one around prose
  const trimmed = text.trim();
  if (
    /^```(?:markdown|md)?\n[\s\S]*\n```$/i.test(trimmed) &&
    !prefix.trimEnd().endsWith('```')
  ) {
    text = trimmed.replace(/^```(?:markdown|md)?\n/i, '').replace(/\n```$/, '');
  }

  // Strip trailing whitespace-only blank lines
  text = text.replace(/[ \t]+$/, '').replace(/\n{3,}$/, '\n\n');

  // Guard against accidental leading spaces/tabs emitted by LLMs on flush-left Markdown prose
  // (e.g. when continuing on a blank line right after an indented bullet list).
  // Strictly preserve indentation inside fenced code blocks or nested list items.
  const fenceCount = (prefix.match(/^[ \t]{0,3}(?:`{3,}|~{3,})/gm) ?? []).length;
  const inCodeFence = fenceCount % 2 === 1;
  const lastLineOfPrefix = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (!inCodeFence && lastLineOfPrefix.trim() === '') {
    // Strip accidental leading spaces/tabs before plain prose/headings (keep list markers intact)
    text = text.replace(/^[ \t]+(?!(?:[-*+]\s|\d+[.)]\s))/, '');
    // Also normalize flush-left prose paragraphs separated by blank lines
    text = text.replace(/(\n\n)[ \t]+(?!(?:[-*+]\s|\d+[.)]\s))/g, '$1');
  }

  // Remove accidental leading overlap with prefix tail (up to 40 chars)
  const prefixTail = prefix.slice(-40);
  if (prefixTail.length >= 4 && text.length >= 4) {
    const maxOverlap = Math.min(prefixTail.length, text.length);
    for (let len = maxOverlap; len >= 4; len--) {
      if (prefixTail.endsWith(text.slice(0, len))) {
        text = text.slice(len);
        break;
      }
    }
  }

  // Remove accidental trailing overlap with suffix head (up to 40 chars)
  const suffixHead = suffix.slice(0, 40);
  if (suffixHead.length >= 4 && text.length >= 4) {
    const maxOverlap = Math.min(suffixHead.length, text.length);
    for (let len = maxOverlap; len >= 4; len--) {
      if (suffixHead.startsWith(text.slice(-len))) {
        text = text.slice(0, -len);
        break;
      }
    }
  }

  return text;
}

/**
 * Parse streamed or completed multi-candidate output using `<<<OPTION:label>>>...<<<END>>>`.
 * Gracefully falls back to a single candidate if a model ignores delimiter tags.
 */
export function parseMultiCandidateOutput(
  rawBuffer: string,
  prefix: string,
  suffix: string,
  expectedCount: number
): InlineCompletionCandidate[] {
  const cleanedBuffer = rawBuffer.replace(END_TAG_RE, '');
  OPTION_HEADER_RE.lastIndex = 0;

  const headers: Array<{ label: string; start: number; contentStart: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = OPTION_HEADER_RE.exec(cleanedBuffer)) !== null) {
    headers.push({
      label: match[1].trim() || `选项 ${headers.length + 1}`,
      start: match.index,
      contentStart: match.index + match[0].length,
    });
  }

  const results: InlineCompletionCandidate[] = [];
  const seenTexts = new Set<string>();

  if (headers.length > 0) {
    for (let i = 0; i < headers.length; i++) {
      const contentEnd = i + 1 < headers.length ? headers[i + 1].start : cleanedBuffer.length;
      let chunk = cleanedBuffer.slice(headers[i].contentStart, contentEnd);
      // Trim trailing newline separator inserted before next <<<OPTION:
      chunk = chunk.replace(/\r?\n$/, '');
      const stitched = stitchCandidateText(chunk, prefix, suffix);
      const dedupeKey = stitched.trim();
      if (!dedupeKey || seenTexts.has(dedupeKey)) continue;
      seenTexts.add(dedupeKey);
      results.push({
        id: `cand_${results.length + 1}`,
        label: headers[i].label,
        text: stitched,
      });
      if (results.length >= expectedCount) break;
    }
    return results;
  }

  // Fallback: model emitted raw continuation without <<<OPTION:...>>> markers
  // Wait if buffer currently only holds an incomplete opening tag like "<<<OPT"
  if (/^\s*<{1,3}(?:O(?:P(?:T(?:I(?:O(?:N(?::[^\n>]*)?)?)?)?)?)?)?$/.test(cleanedBuffer)) {
    return [];
  }
  const stitched = stitchCandidateText(cleanedBuffer, prefix, suffix);
  if (!stitched.trim()) return [];
  return [
    {
      id: 'cand_1',
      label: '推荐续写',
      text: stitched,
    },
  ];
}

function buildCompletionMessages(params: {
  docTitle: string;
  folder: string;
  prefix: string;
  suffix: string;
  ragContext: string;
  candidateCount: number;
  instruction?: string;
  previousCandidate?: string;
  instructionHistory?: string[];
}): ChatMessage[] {
  const {
    docTitle,
    folder,
    prefix,
    suffix,
    ragContext,
    candidateCount,
    instruction,
    previousCandidate,
    instructionHistory,
  } = params;

  const isMulti = candidateCount > 1;
  const isSteering = Boolean(instruction && instruction.trim());

  const systemLines = [
    'You are an inline Markdown writing co-pilot inside OhMyMarkdown (like Cursor Tab for technical & knowledge writing).',
    'Your job is to seamlessly continue the user’s document AT THE EXACT <CURSOR> POSITION.',
    'Core rules:',
    '1. Match the user’s exact language (Chinese/English/mixed), tone, formatting style (Markdown lists, LaTeX $...$, code, headings), and indentation.',
    '2. Output ONLY the continuation text to insert at <CURSOR>. Never repeat text already before <CURSOR> or after <CURSOR>. Never add meta-commentary, explanations, or greeting.',
    '3. Keep each continuation concise, natural, and immediately usable (typically 1–3 sentences or 2–4 crisp list items unless the user instruction explicitly asks for more).',
    '4. When workspace knowledge snippets are provided below, ground factual details, terminology, or examples in them naturally without fabricating facts or awkwardly citing raw filenames unless helpful.',
  ];

  if (isMulti) {
    systemLines.push(
      `5. Provide ${candidateCount} DISTINCT continuation options representing genuinely different, useful directions (e.g., 顺延阐述 / 举例说明 / 深入原理 / 总结过渡 / 列表要点 — pick short 2–5 char Chinese or concise English labels fitting the context).`,
      '6. Strictly use this exact delimiter format with NO extra text before or after:',
      '<<<OPTION:简短方向标签>>>',
      '<ready-to-insert continuation text>',
      '<<<OPTION:简短方向标签>>>',
      '<ready-to-insert continuation text>',
      '<<<END>>>'
    );
  } else {
    systemLines.push(
      '5. Output ONLY the raw continuation text with zero wrapper tags or markdown fences around it.'
    );
  }

  const userParts: string[] = [];
  userParts.push(
    `Document: ${docTitle || 'Untitled'}${folder ? ` (Folder: ${folder})` : ''}`
  );

  if (ragContext) {
    userParts.push(`=== Related Knowledge From User's Workspace ===\n${ragContext}`);
  }

  const boundedPrefix = prefix.slice(-2200);
  const boundedSuffix = suffix.slice(0, 700);
  userParts.push(
    `=== Document Context Around Cursor ===\n${boundedPrefix}<CURSOR>${boundedSuffix}`
  );

  if (isSteering) {
    const historyLines = (instructionHistory ?? [])
      .map((h) => h.trim())
      .filter(Boolean)
      .slice(-4);
    const steeringParts: string[] = ['=== User Steering Direction (Option+Enter) ==='];
    if (previousCandidate) {
      steeringParts.push(`Previous draft candidate:\n${previousCandidate.slice(0, 600)}`);
    }
    if (historyLines.length > 0) {
      steeringParts.push(`Earlier direction notes:\n- ${historyLines.join('\n- ')}`);
    }
    steeringParts.push(
      `Current instruction (MUST follow closely): ${instruction!.trim()}`
    );
    userParts.push(steeringParts.join('\n\n'));
  }

  return [
    { role: 'system', content: systemLines.join('\n') },
    { role: 'user', content: userParts.join('\n\n') },
  ];
}

export type InlineCompletionStreamEvent =
  | { type: 'meta'; sources: RagSourceRef[]; modelLabel: string }
  | { type: 'candidates'; candidates: InlineCompletionCandidate[]; partial: boolean }
  | { type: 'done'; candidates: InlineCompletionCandidate[]; sources: RagSourceRef[]; modelLabel: string; latencyMs: number }
  | { type: 'error'; message: string };

/**
 * Orchestrates Hybrid RAG + FIM context assembly + Single-call Multi-Candidate streaming generation.
 */
export async function* runInlineCompletionStream(params: {
  workspaceId: string;
  request: InlineCompletionRequest;
  router: AiRouter;
  rag: WorkspaceRagEngine;
  signal?: AbortSignal;
}): AsyncGenerator<InlineCompletionStreamEvent> {
  const startedAt = Date.now();
  const { workspaceId, request, router, rag, signal } = params;

  const candidateCount = Math.max(1, Math.min(3, Math.round(request.candidateCount ?? 3)));
  const isSteering = Boolean(request.instruction && request.instruction.trim());
  const role = isSteering ? 'steeringRefine' : 'inlineCompletion';

  const targets = router.resolveTargets(role);
  if (targets.length === 0) {
    yield { type: 'error', message: '管理员尚未配置或启用 AI 续写模型' };
    return;
  }

  // Retrieve relevant workspace knowledge (bounded token budget, low RAM)
  let ragContext = '';
  let sources: RagSourceRef[] = [];
  if (request.useKnowledgeBase !== false) {
    try {
      const retrieval = await rag.retrieveForCompletion({
        workspaceId,
        currentDocId: request.docId,
        currentFolder: request.folder,
        currentTags: request.tags,
        prefix: request.prefix,
        suffix: request.suffix,
        instruction: request.instruction,
        maxContextTokens: 1300,
        maxChunks: 4,
        signal,
      });
      ragContext = retrieval.contextText;
      sources = retrieval.sources;
    } catch {
      // Never fail completion just because RAG failed
    }
  }

  if (signal?.aborted) return;

  const messages = buildCompletionMessages({
    docTitle: request.docTitle ?? 'Untitled',
    folder: request.folder ?? '',
    prefix: request.prefix,
    suffix: request.suffix,
    ragContext,
    candidateCount,
    instruction: request.instruction,
    previousCandidate: request.previousCandidate,
    instructionHistory: request.instructionHistory,
  });

  // Scale maxTokens sensibly for multi-candidate generation (including headroom for fast hybrid/reasoning models)
  const baseMaxTokens = targets[0].maxTokens ?? (isSteering ? 520 : 380);
  const maxTokens =
    candidateCount > 1
      ? Math.min(1800, Math.max(baseMaxTokens, candidateCount * 420))
      : Math.max(baseMaxTokens, 420);

  let modelLabel = targets[0].model.label;
  yield { type: 'meta', sources, modelLabel };

  let fullBuffer = '';
  let lastEmitAt = 0;

  try {
    for await (const chunk of router.streamRoleChat(
      role,
      messages,
      {
        maxTokens,
        temperature: isSteering ? 0.55 : candidateCount > 1 ? 0.6 : 0.4,
      },
      signal
    )) {
      modelLabel = chunk.modelLabel;
      fullBuffer += chunk.delta;

      // Throttle live partial candidate parsing to ~20fps so editor never thrashes
      const now = Date.now();
      if (now - lastEmitAt >= 55) {
        lastEmitAt = now;
        const partialCandidates = parseMultiCandidateOutput(
          fullBuffer,
          request.prefix,
          request.suffix,
          candidateCount
        );
        if (partialCandidates.length > 0) {
          yield {
            type: 'candidates',
            candidates: partialCandidates,
            partial: true,
          };
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) return;
    const message = err instanceof Error ? err.message : 'AI 生成失败，请稍后重试';
    console.warn(`[ai] inline completion error (${modelLabel}):`, message);
    yield {
      type: 'error',
      message,
    };
    return;
  }

  if (signal?.aborted) return;

  const finalCandidates = parseMultiCandidateOutput(
    fullBuffer,
    request.prefix,
    request.suffix,
    candidateCount
  );

  yield {
    type: 'done',
    candidates: finalCandidates,
    sources,
    modelLabel,
    latencyMs: Date.now() - startedAt,
  };
}
