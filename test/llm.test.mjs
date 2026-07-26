import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeRepo, createLLMClient } from '../src/llm.mjs';

test('createLLMClient: 无 apiKey 且非 ollama 返回 null', () => {
  const client = createLLMClient({ provider: 'kimi', apiKey: '' });
  assert.equal(client, null);
});

test('createLLMClient: ollama 无 apiKey 也能创建', () => {
  const client = createLLMClient({ provider: 'ollama', apiKey: '' });
  assert.notEqual(client, null);
  assert.equal(client.provider, 'ollama');
});

test('createLLMClient: 默认模型和 baseUrl', () => {
  const client = createLLMClient({ provider: 'kimi', apiKey: 'test-key' });
  assert.equal(client.model, 'kimi-k3');
  assert.equal(client.provider, 'kimi');
});

test('createLLMClient: 自定义模型', () => {
  const client = createLLMClient({ provider: 'openai', apiKey: 'key', model: 'gpt-4o' });
  assert.equal(client.model, 'gpt-4o');
});

test('analyzeRepo: 正常解析 LLM 返回的 JSON', async () => {
  const mockLlm = {
    chat: async () => JSON.stringify({
      description: '高性能向量数据库',
      scene: 'AI 应用语义搜索',
      value: '解决大规模向量检索性能瓶颈',
      audience: '后端开发者',
    }),
  };
  const repo = {
    full_name: 'qdrant/qdrant',
    description: 'Vector database',
    language: 'Rust',
    topics: '["vector-db"]',
    latest_stars: 20000,
  };
  const result = await analyzeRepo(mockLlm, repo, { readme: '# Qdrant\nA vector DB' });
  assert.equal(result.summaryZh, '高性能向量数据库');
  assert.equal(result.scene, 'AI 应用语义搜索');
  assert.equal(result.valueSummary, '解决大规模向量检索性能瓶颈');
  assert.equal(result.audience, '后端开发者');
});

test('analyzeRepo: 清洗 markdown 代码块包裹', async () => {
  const mockLlm = {
    chat: async () => '```json\n{"description":"测试","scene":"场景","value":"价值","audience":"用户"}\n```',
  };
  const repo = { full_name: 'a/b', description: 'test', language: 'Go', topics: '[]', latest_stars: 100 };
  const result = await analyzeRepo(mockLlm, repo);
  assert.equal(result.summaryZh, '测试');
});

test('analyzeRepo: LLM 返回缺字段时给 null', async () => {
  const mockLlm = {
    chat: async () => '{"description":"只有摘要"}',
  };
  const repo = { full_name: 'a/b', description: '', language: null, topics: '[]', latest_stars: 0 };
  const result = await analyzeRepo(mockLlm, repo);
  assert.equal(result.summaryZh, '只有摘要');
  assert.equal(result.scene, null);
  assert.equal(result.valueSummary, null);
  assert.equal(result.audience, null);
});

test('analyzeRepo: LLM 返回非法 JSON 抛异常', async () => {
  const mockLlm = {
    chat: async () => '这不是JSON',
  };
  const repo = { full_name: 'a/b', description: '', language: null, topics: '[]', latest_stars: 0 };
  await assert.rejects(() => analyzeRepo(mockLlm, repo), SyntaxError);
});

test('analyzeRepo: 无 README 也能分析', async () => {
  const mockLlm = {
    chat: async () => '{"description":"摘要","scene":"场景","value":"价值","audience":"用户"}',
  };
  const repo = { full_name: 'a/b', description: 'A tool', language: 'Python', topics: '["cli"]', latest_stars: 50 };
  const result = await analyzeRepo(mockLlm, repo, { readme: '' });
  assert.equal(result.summaryZh, '摘要');
});
