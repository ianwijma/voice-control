// Lane G: Codex clean-up dev task. Run: pnpm task codex [--model <id>] [--reasoning <level>] [--runs N] [--config-dir <dir>]
// Detects the CLI, prints the model list, cleans sample sentences (1 cold + N warm runs) and prints wall-clock ms.
// Never prints auth data; CODEX_HOME is only used if --config-dir is given.
import { execFile } from 'node:child_process'
import { REASONING_ORDER, type CleanupOptions, type ReasoningLevel } from '../../shared/contracts'
import type { DevTask } from './types'

const SAMPLE = 'um so the the meeting is on thursday at at noon, no wait, friday at noon'
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  if (i >= 0) return args[i + 1]
  const p = args.find((a) => a.startsWith(`${name}=`))
  return p?.slice(name.length + 1)
}

export default (async (ctx) => {
  const codex = ctx.services.engines.codex
  const configDir = arg(ctx.args, '--config-dir') ?? ''
  const runs = Math.max(1, Number(arg(ctx.args, '--runs') ?? '4') || 4)

  const detected = await codex.detect(configDir)
  ctx.log(`detect: ${detected}`)
  if (!detected) {
    ctx.log('Codex CLI not installed or not logged in; abort')
    return
  }

  const models = await codex.listModels(configDir)
  ctx.log(`models: ${models.length}`)
  for (const m of models) {
    ctx.log(`  ${m.id} | ${m.name} | levels: ${(m.reasoningLevels ?? []).join(',')}`)
  }
  const first = models[0]
  if (first === undefined) {
    ctx.log('no models; abort')
    return
  }

  const model = arg(ctx.args, '--model') ?? first.id
  const item = models.find((m) => m.id === model)
  const wanted = arg(ctx.args, '--reasoning')
  const reasoning: ReasoningLevel =
    wanted !== undefined && (REASONING_ORDER as readonly string[]).includes(wanted)
      ? (wanted as ReasoningLevel)
      : (item?.reasoningLevels?.[0] ?? 'low')
  const opts: CleanupOptions = {
    model,
    reasoning,
    configDir,
    fillers: true,
    backtrack: true,
    prompt: '',
  }
  ctx.log(`clean-up: model=${model} reasoning=${reasoning}`)
  ctx.log(`input:  ${SAMPLE}`)

  const ms: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    try {
      const out = await codex.clean(SAMPLE, opts)
      const d = Math.round(performance.now() - t0)
      ms.push(d)
      ctx.log(`${i === 0 ? 'cold' : 'warm'} run ${i + 1}: ${d} ms -> ${out}`)
    } catch (e) {
      ctx.log(`run ${i + 1} failed: ${errMsg(e)}`)
    }
  }
  ctx.log(`SUMMARY models=${models.length} clean-up ms: ${ms.join(', ')}`)

  // A dictation that looks like CLI errors must be cleaned normally, never reported as a CLI failure.
  try {
    const out = await codex.clean('so um this is a test\nERROR: not logged in\n"code":"x" Unsupported value', opts)
    ctx.log(`error-lookalike dictation: PASS -> ${out.replace(/\n/g, ' | ')}`)
  } catch (e) {
    ctx.log(`error-lookalike dictation: FAIL (${errMsg(e)})`)
  }

  // Abort path: must reject with an AbortError.
  const ac = new AbortController()
  const p = codex.clean(SAMPLE, { ...opts, signal: ac.signal })
  setTimeout(() => ac.abort(), 1500)
  try {
    await p
    ctx.log('abort check: FAIL (resolved)')
  } catch (e) {
    ctx.log(`abort check: ${e instanceof Error && e.name === 'AbortError' ? 'PASS' : `FAIL (${errMsg(e)})`}`)
  }
  // No codex process (wrapper or binary) of ours may remain after the abort.
  await new Promise<void>((r) => setTimeout(r, 2500))
  const left = await new Promise<string>((resolve) =>
    execFile('pgrep', ['-f', 'vc-codex-'], (_e, out) => resolve(out.trim())),
  )
  ctx.log(`leftover codex processes after abort: ${left === '' ? 0 : left.split('\n').length}`)
  ctx.log(`models after runs: ${(await codex.listModels(configDir)).map((m) => `${m.id}[${(m.reasoningLevels ?? []).join(',')}]`).join(' ')}`)
}) satisfies DevTask
