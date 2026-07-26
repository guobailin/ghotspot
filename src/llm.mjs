/**
 * LLM provider 抽象层 + 仓库分析。
 * 支持 kimi (moonshot) / openai 兼容接口 / ollama。
 * 通过 config.llm 配置切换。
 */

const PROVIDERS = {
  kimi: {
    defaultModel: 'kimi-k3',
    defaultBaseUrl: 'https://api.kimi.com/coding/v1',
  },
  openai: {
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  ollama: {
    defaultModel: 'qwen2.5',
    defaultBaseUrl: 'http://localhost:11434/v1',
  },
};

export function createLLMClient({ provider = 'kimi', apiKey = '', model = '', baseUrl = '', fetchImpl = fetch } = {}) {
  const p = PROVIDERS[provider] ?? PROVIDERS.kimi;
  const resolvedModel = model || p.defaultModel;
  const resolvedBaseUrl = baseUrl || p.defaultBaseUrl;

  if (!apiKey && provider !== 'ollama') {
    return null; // 无 key 时返回 null，调用方 graceful skip
  }

  async function chat(prompt) {
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;

    const body = {
      model: resolvedModel,
      messages: [{ role: 'user', content: prompt }],
      temperature: 1,
      response_format: { type: 'json_object' },
    };

    const res = await fetchImpl(`${resolvedBaseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM API failed: ${res.status} ${text.slice(0, 200)}`);
    }

    const data = await res.json();
    return data.choices?.[0]?.message?.content ?? '';
  }

  return { chat, model: resolvedModel, provider };
}

/** 清洗 LLM 输出：剥离 markdown 代码块包裹 */
function cleanJsonText(raw) {
  let text = raw.trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  return text;
}

/** 清洗 README：去 HTML 标签、badge 图片、多余空行 */
function cleanReadme(raw) {
  return raw
    .replace(/<[^>]+>/g, '')           // HTML 标签
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接保留文字
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 2000);
}

const ANALYZE_PROMPT = `你是一个开源项目分析师。根据以下信息，用中文分析这个仓库。

仓库: {fullName}
描述: {description}
语言: {language}
Topics: {topics}
Stars: {stars}
README 摘要: {readmeExcerpt}

请严格返回 JSON（不要多余文字）：
{
  "description": "一句话中文描述（50字以内）",
  "scene": "典型使用场景（30字以内）",
  "value": "核心价值/解决了什么问题（50字以内）",
  "audience": "目标用户（20字以内）"
}`;

/**
 * 分析单个仓库，返回 { summaryZh, scene, valueSummary, audience }。
 * 失败抛异常，调用方负责计数。
 */
export async function analyzeRepo(llm, repo, { readme = '' } = {}) {
  const prompt = ANALYZE_PROMPT
    .replace('{fullName}', repo.full_name)
    .replace('{description}', repo.description ?? '无')
    .replace('{language}', repo.language ?? '未知')
    .replace('{topics}', repo.topics ?? '[]')
    .replace('{stars}', String(repo.latest_stars ?? repo.stars ?? 0))
    .replace('{readmeExcerpt}', readme ? cleanReadme(readme) : '无');

  const raw = await llm.chat(prompt);
  const cleaned = cleanJsonText(raw);
  const parsed = JSON.parse(cleaned);

  return {
    summaryZh: parsed.description ?? null,
    scene: parsed.scene ?? null,
    valueSummary: parsed.value ?? null,
    audience: parsed.audience ?? null,
  };
}
