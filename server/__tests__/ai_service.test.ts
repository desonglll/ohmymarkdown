import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  decryptApiKey,
  deriveAiSecretKey,
  encryptApiKey,
  maskApiKey,
  validateProviderBaseUrl,
} from '../ai/crypto.ts';
import {
  parseMultiCandidateOutput,
  stitchCandidateText,
} from '../ai/pipelines/inlineComplete.ts';
import { chunkMarkdownDocument, tokenizeForFts } from '../ai/rag/chunker.ts';
import { createTypoMarkServer, type TypoMarkServerInstance } from '../index.ts';
import { OssClient } from '../ossClient.ts';

describe('AI Inline Completion, Multi-Candidate Steering, Hybrid RAG & Admin Control Plane', () => {
  let tmpDir: string;
  let running: TypoMarkServerInstance;
  let mockLlm: ReturnType<typeof Bun.serve>;
  let mockLlmUrl: string;
  let lastChatBody: { messages?: Array<{ role: string; content: string }> } | null = null;
  let cookieAdmin: string;
  let cookieUserB: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmymd-ai-test-'));

    // Spin up a lightweight local OpenAI-compatible mock server (models + embeddings + SSE chat)
    mockLlm = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === '/v1/models' && req.method === 'GET') {
          return Response.json({
            data: [{ id: 'mock-fast-writer' }, { id: 'mock-embed-v1' }],
          });
        }
        if (url.pathname === '/v1/embeddings' && req.method === 'POST') {
          const body = (await req.json()) as { input: string[] };
          const data = body.input.map((text, index) => {
            const hasSoftmax = /softmax|概率分布/i.test(text) ? 1 : 0;
            const hasSecret = /topsecretb/i.test(text) ? 1 : 0;
            return {
              index,
              embedding: [hasSoftmax, 1 - hasSoftmax * 0.5, hasSecret, 0.25],
            };
          });
          return Response.json({ data });
        }
        if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
          lastChatBody = (await req.json()) as {
            messages?: Array<{ role: string; content: string }>;
          };
          const reply = [
            '<<<OPTION:顺延展开>>>',
            '通过指数归一化将任意实数向量转化为和为 1 的概率分布。',
            '<<<OPTION:举例说明>>>',
            '例如在多分类输出层中，Softmax 可将 logits [2.0, 1.0, 0.1] 映射为清晰的概率值。',
            '<<<OPTION:总结过渡>>>',
            '综上，理解该归一化机制有助于进一步分析交叉熵损失的梯度性质。',
            '<<<END>>>',
          ].join('\n');

          const encoder = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              const midpoint = Math.floor(reply.length / 2);
              const chunks = [reply.slice(0, midpoint), reply.slice(midpoint)];
              for (const part of chunks) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      choices: [{ delta: { content: part } }],
                    })}\n\n`
                  )
                );
              }
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });
    mockLlmUrl = `http://127.0.0.1:${mockLlm.port}/v1`;

    running = await createTypoMarkServer({
      port: 0,
      hostname: '127.0.0.1',
      dataDir: tmpDir,
      oss: new OssClient({
        endpoint: '',
        bucket: '',
        accessKeyId: '',
        accessKeySecret: '',
        prefix: 'md-online-ai-test',
        localFallbackDir: path.join(tmpDir, 'oss-fallback'),
      }),
      disableRateLimit: true,
    });

    // Bootstrap Admin User A
    const regAdmin = await fetch(`${running.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin_ai',
        displayName: 'Admin AI',
        password: 'Password123!',
      }),
    });
    expect(regAdmin.status).toBe(201);
    cookieAdmin = (regAdmin.headers.get('set-cookie') ?? '').split(';')[0];

    // Register normal User B (separate workspace)
    const regB = await fetch(`${running.url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'user_b_ai',
        displayName: 'User B',
        password: 'Password123!',
      }),
    });
    expect(regB.status).toBe(201);
    cookieUserB = (regB.headers.get('set-cookie') ?? '').split(';')[0];
  });

  afterAll(async () => {
    mockLlm?.stop(true);
    await running?.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('encrypts API keys with AES-256-GCM and enforces SSRF Base URL guardrails', () => {
    const key = deriveAiSecretKey('super-secret-master-key-for-test');
    const enc = encryptApiKey('sk-live-1234567890abcdef', key);
    expect(enc.startsWith('enc:v1:')).toBe(true);
    expect(enc).not.toContain('sk-live-1234567890abcdef');
    expect(decryptApiKey(enc, key)).toBe('sk-live-1234567890abcdef');
    expect(maskApiKey('sk-live-1234567890abcdef')).toBe('sk-l••••cdef');

    // Cloud metadata IP always blocked even when local URLs are enabled
    expect(validateProviderBaseUrl('http://169.254.169.254/latest', true).ok).toBe(false);
    // Localhost blocked by default, allowed with opt-in
    expect(validateProviderBaseUrl('http://127.0.0.1:11434', false).ok).toBe(false);
    expect(validateProviderBaseUrl('http://127.0.0.1:11434/', true)).toEqual({
      ok: true,
      normalized: 'http://127.0.0.1:11434',
    });
  });

  test('chunks Markdown cleanly by heading breadcrumb and parses multi-candidate outputs', () => {
    const md = [
      '---',
      'title: Softmax',
      '---',
      '# 原理',
      'Softmax 将 logits 归一化为概率分布，常用于 [[交叉熵损失]]。',
      '',
      '```python',
      'def softmax(x):',
      '    return np.exp(x) / np.sum(np.exp(x))',
      '```',
    ].join('\n');
    const chunks = chunkMarkdownDocument('Softmax.md', '_concepts', md);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].contextualText).toContain('[文档: Softmax (_concepts) | 章节: 原理]');
    expect(chunks[0].wikiLinks).toContain('交叉熵损失');
    expect(tokenizeForFts('反向传播 Softmax')).toContain('反向');
    expect(tokenizeForFts('反向传播 Softmax')).toContain('softmax');

    // Prefix/suffix overlap stitching
    expect(stitchCandidateText('概率分布用于分类任务。', '转化为概率分布', '分类任务。')).toBe(
      '用于'
    );

    const parsed = parseMultiCandidateOutput(
      '<<<OPTION:方案一>>>\n第一条建议\n<<<OPTION:方案二>>>\n第二条建议\n<<<END>>>',
      '',
      '',
      3
    );
    expect(parsed.length).toBe(2);
    expect(parsed[0].label).toBe('方案一');
    expect(parsed[0].text).toBe('第一条建议');
    expect(parsed[1].label).toBe('方案二');

    // Graceful fallback when model ignores tags
    const fallback = parseMultiCandidateOutput('直接输出续写内容', '', '', 3);
    expect(fallback.length).toBe(1);
    expect(fallback[0].text).toBe('直接输出续写内容');
  });

  test('enforces Admin RBAC, configures dynamic providers/models/slots, and executes workspace-isolated Hybrid RAG + multi-candidate completion', async () => {
    // Non-admin rejected with 403
    const forbidden = await fetch(`${running.url}/api/v1/admin/ai/config`, {
      headers: { Cookie: cookieUserB },
    });
    expect(forbidden.status).toBe(403);

    // Enable AI + allow local URLs for our local mock provider
    const enableRes = await fetch(`${running.url}/api/v1/admin/ai/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({ enabled: true, allowLocalUrls: true }),
    });
    expect(enableRes.status).toBe(200);

    // Create provider with API key
    const provRes = await fetch(`${running.url}/api/v1/admin/ai/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        name: 'Mock OpenAI',
        protocol: 'openai-compatible',
        baseUrl: mockLlmUrl,
        apiKey: 'sk-mock-secret-9999',
      }),
    });
    expect(provRes.status).toBe(201);
    const provBody = (await provRes.json()) as {
      provider: { id: string; hasApiKey: boolean; apiKeyHint: string };
    };
    expect(provBody.provider.hasApiKey).toBe(true);
    expect(provBody.provider.apiKeyHint).toBe('sk-m••••9999');
    expect(JSON.stringify(provBody)).not.toContain('sk-mock-secret-9999');

    // Test connection + fetch remote models
    const testRes = await fetch(
      `${running.url}/api/v1/admin/ai/providers/${provBody.provider.id}/test`,
      { method: 'POST', headers: { Cookie: cookieAdmin } }
    );
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { ok: boolean; modelCount: number };
    expect(testJson.ok).toBe(true);
    expect(testJson.modelCount).toBe(2);

    // Register Completion model + Embedding model (auto-binds slots)
    const compModelRes = await fetch(`${running.url}/api/v1/admin/ai/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        providerId: provBody.provider.id,
        modelId: 'mock-fast-writer',
        label: 'Mock Fast Writer',
        capabilities: ['completion', 'chat'],
      }),
    });
    expect(compModelRes.status).toBe(201);

    const embModelRes = await fetch(`${running.url}/api/v1/admin/ai/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        providerId: provBody.provider.id,
        modelId: 'mock-embed-v1',
        label: 'Mock Embed v1',
        capabilities: ['embedding'],
        dimensions: 4,
      }),
    });
    expect(embModelRes.status).toBe(201);

    // Seed workspace docs for Admin A (Concept card) and User B (isolated secret)
    await fetch(`${running.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        title: 'Softmax.md',
        folder: '_concepts',
        content: '# Softmax\nSoftmax 函数将神经网络 logits 归一化为概率分布，确保各项之和为 1。',
      }),
    });
    await fetch(`${running.url}/api/v1/docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieUserB },
      body: JSON.stringify({
        title: 'SecretB.md',
        folder: 'Notes',
        content: '# Secret\nTopSecretB Softmax 私有数据绝不能泄露给其他用户。',
      }),
    });

    // Check user status endpoint
    const statusRes = await fetch(`${running.url}/api/v1/ai/status`, {
      headers: { Cookie: cookieAdmin },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: { available: boolean; hasEmbedding: boolean };
    };
    expect(statusJson.status.available).toBe(true);
    expect(statusJson.status.hasEmbedding).toBe(true);

    // Call multi-candidate inline completion with Option+Enter Steering instruction (JSON mode)
    const compRes = await fetch(`${running.url}/api/v1/ai/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        docTitle: 'Transformer 架构.md',
        prefix: '在注意力机制中，我们需要通过 [[Softmax]] ',
        suffix: '',
        candidateCount: 3,
        instruction: '结合我的 Softmax 笔记简明举例',
        useKnowledgeBase: true,
        stream: false,
      }),
    });
    expect(compRes.status).toBe(200);
    const compJson = (await compRes.json()) as {
      candidates: Array<{ id: string; label: string; text: string }>;
      sources: Array<{ title: string }>;
      modelLabel: string;
    };
    expect(compJson.candidates.length).toBe(3);
    expect(compJson.candidates[0].label).toBe('顺延展开');
    expect(compJson.candidates[1].label).toBe('举例说明');
    expect(compJson.sources.some((s) => s.title === 'Softmax')).toBe(true);

    // Verify strict multi-user isolation: Admin A's prompt NEVER saw User B's SecretB!
    const serializedPrompt = JSON.stringify(lastChatBody);
    expect(serializedPrompt).toContain('Softmax');
    expect(serializedPrompt).not.toContain('TopSecretB');

    // Also verify SSE streaming mode works cleanly with X-Accel-Buffering: no
    const sseRes = await fetch(`${running.url}/api/v1/ai/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieAdmin },
      body: JSON.stringify({
        docTitle: 'Transformer 架构.md',
        prefix: '在注意力机制中，我们需要通过 Softmax ',
        suffix: '',
        candidateCount: 3,
        stream: true,
      }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');
    const sseText = await sseRes.text();
    expect(sseText).toContain('event: meta');
    expect(sseText).toContain('event: done');
  });
});
