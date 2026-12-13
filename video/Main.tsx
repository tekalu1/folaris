import { composition, group, image, seq, sound, text, video } from 'xinema'
import type { Composition, Node } from 'xinema'
import { TEXT_FONTS } from '../shared/types'
import type { CaptionLine, Format, VideoProps } from '../shared/types'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { canvasOf, CAPTION, CAPTION_COLORS } from '../shared/style'
import type { Canvas } from '../shared/style'
import { audioOptions, playback, sample } from '../shared/clip-playback'
import { hasBase } from '../shared/tracks'
import { backgroundScale, placeholder } from './Beat'
import { captionFontSize, captionNode, captionPlate, fitCaptionLines } from './Caption'
import { drawObject } from './objects'
import { captionBand } from './page-layout'
import type { Band } from './page-layout'
import { countNode } from './Count'
import { hookNode } from './Hook'
import type { Hook } from './hook-layout'
import { pageNode } from './Page'
import { textNode } from './Text'
import { versusNode } from './Versus'
import type { Versus } from './versus-layout'

function joinUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, '')
  const p = path.replace(/^\/+/, '')
  return `${b}/${p}`
}

type Plan = ReturnType<typeof playback>
type Span = Plan['spans'][number]

/** A caption clip's lines: the beat's own (with their colours) while the text is unchanged, else the clip's text. */
function captionLines(clip: Span['clip'], beat: Span['beat']): CaptionLine[] {
  const old = beat?.caption ?? []
  return clip.text === old.map(l => l.text).join('\n') ? old
    : (clip.text ?? '').split('\n').map(text => ({ text, color: 'white' as const }))
}

/**
 * The strip of the frame the captions cover while `span` plays (the page scene keeps its mark out of it).
 * Every caption that overlaps in time counts: one page can run under several scenes of a sentence.
 */
function captionBandOf(plan: Plan, span: Span, canvas: Canvas): Band | undefined {
  const bands = plan.spans.flatMap((s) => {
    if ((s.clip.role ?? s.clip.appearance) !== 'caption') return []
    if (s.from >= span.from + span.frames || span.from >= s.from + s.frames) return []
    const lines = fitCaptionLines(captionLines(s.clip, s.beat), canvas)
    if (!lines.some(l => l.text.trim())) return []
    const v = sample(s, Math.floor(s.frames / 2), canvas.fps)
    const size = captionFontSize(lines, canvas)
    // The caption's spring overshoots a little, and its stroke and shadow reach past the letters.
    const outline = CAPTION.strokePx * (size / CAPTION.fontSizePx) / 2 + CAPTION.shadowPx * 5
    return [captionBand(v.y * canvas.height, lines.length, size, CAPTION.lineHeight, v.w * 1.06, outline)]
  })
  return joined(bands)
}

function joined(bands: readonly (Band | undefined)[]): Band | undefined {
  const all = bands.filter((b): b is Band => !!b)
  return all.length ? { top: Math.min(...all.map(b => b.top)), bottom: Math.max(...all.map(b => b.bottom)) } : undefined
}

const roleOf = (clip: Span['clip']) => clip.role ?? clip.appearance

/**
 * The pair a scene belongs to, while its picture is still its page and the two scenes still follow each
 * other on the timeline (`video/stage.ts`), with the strip both captions cover so the windows stay put.
 */
function pairOf(plan: Plan, span: Span, canvas: Canvas): { versus: Versus; band?: Band } | undefined {
  const versus = span.beat?.asset?.versus
  if (!versus || span.clip.file !== versus.pages[versus.side].file) return undefined
  const [a, b] = versus.beatIds.map(id => plan.ends.get(id))
  if (!a || !b || a.to !== b.from) return undefined
  const visuals = plan.spans.filter(s => roleOf(s.clip) === 'visual' && s.beat && versus.beatIds.includes(s.beat.id))
  return { versus, band: joined(visuals.map(s => captionBandOf(plan, s, canvas))) }
}

/**
 * The opening (`video/hook-layout.ts`): it takes the first scene, drawing where the scene's picture would.
 * Its words are the first caption as it is on the timeline, shown in place of that caption.
 */
function openingOf(plan: Plan): { id: string; frames: number; hook: Hook } | undefined {
  const span = plan.spans.find(s => s.beat?.asset?.hook && roleOf(s.clip) === 'visual' && s.from === 0)
  const beat = span?.beat
  const scene = beat && plan.ends.get(beat.id)
  if (!span || !beat?.asset.hook || !scene || scene.from !== 0) return undefined
  // The whole first scene, as far as its picture runs.
  const frames = Math.min(scene.to - scene.from, span.frames)
  if (frames <= 0) return undefined
  const captions = plan.spans.filter(s => s.beat?.id === beat.id && roleOf(s.clip) === 'caption' && s.from < frames)
  const said = captions.flatMap(s => captionLines(s.clip, beat)).map(l => l.text.trim()).filter(Boolean).join(' ')
  return { id: beat.id, frames, hook: said ? { ...beat.asset.hook, text: said } : beat.asset.hook }
}

function renderMain(props: VideoProps, canvas: Canvas, plan: Plan): Node[] {
  const { fileBase, bgm, voiceGainDb, voiceLevelDb } = props
  const { fps, width, height } = canvas
  const nodes: Node[] = []
  const opening = openingOf(plan)
  if (!props.timeline && bgm?.url && hasBase(props.tracks, 'bgm')) {
    nodes.push(sound(bgm.url, { loop: true, volume: 10 ** ((bgm.gainDb ?? -12) / 20) }))
  }
  if (!props.beats.length && !plan.spans.length) {
    nodes.push(text('No content yet', { font: 'Arial, sans-serif', size: 36, color: 'rgba(255,255,255,0.45)', align: 'center' }))
  }
  for (const planned of plan.spans) {
    const first = opening && planned.beat?.id === opening.id && planned.from < opening.frames
    // The opening has shown these words; drawn after it, a longer caption would say them twice.
    if (first && roleOf(planned.clip) === 'caption') continue
    // The first scene's picture waits for the opening (the voice does not).
    const opened = first && roleOf(planned.clip) === 'visual'
    const span = opened ? { ...planned, from: opening.frames, frames: planned.frames - (opening.frames - planned.from) } : planned
    const { track, clip, beat, from, frames } = span
    const url = clip.file ? joinUrl(fileBase, clip.file) : ''
    if (track.kind === 'voice' || track.kind === 'sound') {
      const level = clip.file ? voiceLevelDb?.[clip.file] : undefined
      nodes.push(seq(frames, sound(url, audioOptions(span, plan.voices, fps, voiceGainDb, level)), { from }))
      continue
    }
    const kind = track.kind
    // A cited page, while the picture is still the page (a picture swapped in on the timeline draws as itself).
    // The scenes' track is a `video` track whatever its pictures are.
    const visual = (kind === 'image' || kind === 'video') && roleOf(clip) === 'visual'
    // The opening draws where the first scene's picture would, before it (or instead of it, when it takes it all).
    if (opened && opening && visual && planned.from === 0) {
      const { hook, frames: length } = opening
      nodes.push(seq(length, (frame) => hookNode(hook, frame, length, canvas, file => joinUrl(fileBase, file)), { from: 0 }))
    }
    if (frames <= 0) continue
    const offset = Math.round((clip.offsetSec ?? 0) * fps)
    const duration = clip.effectLenSec ? Math.round(clip.effectLenSec * fps) : frames
    // Two pages for one finding, drawn as one picture across the two scenes.
    const pair = visual ? pairOf(plan, span, canvas) : undefined
    const page = visual && !pair ? beat?.asset?.page : undefined
    const paged = page && clip.file === page.file ? page : undefined
    // The same for the "1 request" scene: drawn while the picture is still its still.
    const tally = visual && !paged && !pair ? beat?.asset?.count : undefined
    const counted = tally && clip.file === tally.file ? tally : undefined
    const band = paged || counted ? captionBandOf(plan, span, canvas) : pair?.band
    // Captions over a document's pages sit on a dark plate, so the page's print never shows through.
    const plated = !!(beat?.asset?.page || beat?.asset?.count || beat?.asset?.versus)
    const source = seq(frames + offset, (sourceFrame) => {
      const frame = sourceFrame - offset
      const v = sample(span, frame, fps)
      const x = v.x * width
      const y = v.y * height
      const style = { ...(v.rot ? { rotate: v.rot } : {}), ...(v.opacity < 1 ? { opacity: v.opacity } : {}) }
      if (kind === 'image' || kind === 'video') {
        const main = (clip.role ?? clip.appearance) === 'visual' ? beat : undefined
        const scale = main ? backgroundScale(main, duration, sourceFrame, f => f === sourceFrame ? v.w : sample(span, f - offset, fps).w) : v.w
        if (!url) return group([placeholder(beat?.asset?.query ?? '', scale, canvas)], style)
        // The page scene moves its own camera; the clip's size only adds the cut's punch.
        if (pair) return group([versusNode(pair.versus, sourceFrame, duration, canvas, file => joinUrl(fileBase, file), band, v.w ? scale / v.w : 1)], style)
        if (paged) return group([pageNode(paged, sourceFrame, duration, canvas, file => joinUrl(fileBase, file), band, v.w ? scale / v.w : 1)], style)
        if (counted) return group([countNode(counted, sourceFrame, duration, canvas, band, v.w ? scale / v.w : 1)], style)
        const box = main ? {
          scale, origin: [0.5, 0.48] as const,
          focus: [v.x, v.y] as const,
        } : { x: x - width * scale / 2, y: y - height * scale / 2, width: width * scale, height: height * scale }
        const options = { ...box, ...style, fit: 'cover' as const, alt: clip.title ?? main?.asset?.query ?? track.name ?? '' }
        return (main ? main.asset?.mediaType === 'video' : (clip.mediaType ?? kind) === 'video')
          ? video(url, { ...options, loop: true, muted: true }) : image(url, options)
      }
      if ((clip.role ?? clip.appearance) === 'caption') {
        const old = beat?.caption ?? []
        const lines = fitCaptionLines(captionLines(clip, beat), canvas)
        const color = clip.look?.color
        const keepLines = old[0] && CAPTION_COLORS[old[0].color] === color
        const node = captionNode(lines, sourceFrame, canvas, keepLines ? undefined : color)
        const glow = v.glow ? { shadow: { color: color ?? '#FFFFFF', blur: v.glow / 2 } } : {}
        const scale = (node.scale ?? 1) * v.w
        const opacity = (node.opacity ?? 1) * v.opacity
        if (plated && lines.some(l => l.text.trim())) {
          const plate = captionPlate(lines, x, y, canvas)
          // The entrance overshoots; a plate as wide as the frame would poke past its sides, so the overshoot stops at the edge.
          const pop = Math.min(node.scale ?? 1, Math.max(1, width / (plate.width ?? width)))
          return group([plate, { ...node, x, y, scale: 1, opacity: 1, ...glow }], { ...style, scale: pop * v.w, opacity, origin: [x / width, y / height] })
        }
        return { ...node, ...style, x, y, scale, opacity, ...glow }
      }
      const node = kind === 'text' ? textNode(clip, v, canvas, v.glow) : drawObject(kind, clip, v, canvas, fileBase)
      return !node ? group([]) : v.rot ? group([node], { rotate: v.rot, origin: [v.x, v.y] }) : node
    }, { from: -offset })
    nodes.push(seq(frames, source, { from }))
  }
  return nodes
}

export function createMainComposition(fontUrl: string, format?: Format | null): Composition<VideoProps> {
  const canvas = canvasOf(format)
  const plans = new WeakMap<VideoProps, Plan>()
  function plan(props: VideoProps) {
    let result = plans.get(props)
    if (!result) plans.set(props, result = playback(props, canvas.fps))
    return result
  }
  return composition<VideoProps>({
    width: canvas.width,
    height: canvas.height,
    fps: canvas.fps,
    duration: (props) => plan(props).frames,
    background: '#000000',
    fonts: fontUrl
      ? TEXT_FONTS.map((name) => {
          const face = TEXT_FONT_FILES[name]
          return { family: face.family, src: name === 'gothic' ? fontUrl : fontUrl.replace(/[^/]+$/, face.file), weight: face.weight, style: 'normal' as const }
        })
      : [],
    render: (props) => renderMain(props, canvas, plan(props)),
  })
}
