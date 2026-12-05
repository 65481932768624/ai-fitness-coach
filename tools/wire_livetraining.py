import io

p = 'src/pages/LiveTrainingPage.tsx'
s = io.open(p, encoding='utf-8').read()

# 1) import
marker = "import { usePoseEngine } from '../hooks/usePoseEngine';"
assert marker in s
s = s.replace(
    marker,
    marker
    + "\nimport { loadConfig as loadLlmConfig } from '../services/coachChat';"
    + "\nimport type { JudgeResult } from '../engine/llmJudge';",
    1,
)

# 2) 在 usePoseEngine 之后加 AI 判定状态与接线
old = "  const engine = usePoseEngine(videoRef, canvasRef);"
new = """  const engine = usePoseEngine(videoRef, canvasRef);

  /*
   * ============ 大模型实时判定（L2 层） ============
   *
   * 复用问答页已保存的 LLM 配置（localStorage 里的同一份）。
   * 用户在问答页配过一次，训练时自动生效，不用重复配置。
   *
   * 没配置时自动关闭 AI，纯规则工作，不报错不打扰。
   */
  const [aiEnabled, setAiEnabled] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<JudgeResult | null>(null);

  useEffect(() => {
    const cfg = loadLlmConfig();
    const eng = engine.engineRef.current;
    if (!eng) {
      return;
    }
    if (cfg && cfg.apiKey) {
      eng.setJudgeConfig({
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        apiKey: cfg.apiKey,
        temperature: 0.2,
        timeoutMs: 2500,
      });
      eng.onJudge((r: JudgeResult) => setAiResult(r));
      setAiEnabled(true);
    } else {
      eng.setJudgeConfig(null);
      setAiEnabled(false);
    }
  }, [engine.engineRef, engine.isRunning]);"""
assert old in s
s = s.replace(old, new, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('LiveTrainingPage wired')
