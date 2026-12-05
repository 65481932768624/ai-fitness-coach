import io
p='src/pages/LiveTrainingPage.tsx'
s=io.open(p,encoding='utf-8').read()

old = """                <StatusBanner
                  visible={bannerVisible}
                  kind={bannerKind}
                  message={bannerMessage}
                />
              </>
            }
          />"""

new = """                <StatusBanner
                  visible={bannerVisible}
                  kind={bannerKind}
                  message={bannerMessage}
                />
                {/*
                  * AI 判定面板（L2 层）。
                  *
                  * 只在配置了大模型后显示。规则引擎逐帧跑（L1），
                  * 每次动作完成时大模型看完整轨迹给语义判断（L2）。
                  */}
                {aiEnabled && aiResult ? (
                  <div className="pointer-events-none absolute inset-x-3 bottom-3 rounded-xl bg-black/70 px-3.5 py-2.5 backdrop-blur-sm">
                    <div className="mb-1 flex items-center gap-1.5">
                      <span
                        className={`inline-block h-1.5 w-1.5 rounded-full ${
                          aiResult.severity === 'error'
                            ? 'bg-[#FF6B6B]'
                            : aiResult.severity === 'warn'
                              ? 'bg-[#FFC94D]'
                              : 'bg-[#8FD44A]'
                        }`}
                      />
                      <span className="text-[10px] font-medium tracking-wide text-white/60">
                        AI 判定
                      </span>
                    </div>
                    {aiResult.hasIssue && aiResult.issues.length > 0 ? (
                      <>
                        <div className="text-[12px] font-medium leading-snug text-white">
                          {aiResult.issues[0].detail}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-white/70">
                          {aiResult.issues[0].advice}
                        </div>
                      </>
                    ) : (
                      <div className="text-[12px] font-medium leading-snug text-white">
                        {aiResult.summary || '这次动作没问题'}
                      </div>
                    )}
                  </div>
                ) : null}
              </>
            }
          />"""
assert old in s
s=s.replace(old,new,1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('AI panel added')
