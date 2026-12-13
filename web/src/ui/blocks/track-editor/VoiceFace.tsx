import { useTranslation } from 'react-i18next'
import { estimateSpeechSec } from '@shared/style'
import type { Voice } from '@shared/types'
import { fileUrl } from '../../../lib/api'
import { captionLength } from '../../../lib/pencil'
import { toggle as togglePreview, usePreview } from '../../../lib/track-player'
import { Button } from '../../parts/Button'
import { Icon } from '../../parts/Icon'
import { Level } from '../../parts/motion/Level'
import { Swap } from '../../parts/motion/Swap'
import { TextArea } from '../../parts/TextField'
import { LAB, META, VOICE_BARS, type EditorScene, type SceneDraft } from './common'
import { VoiceChoices, VolumeRow } from './VoFace'

function VoicePlay({ projectId, scene }: { projectId: string; scene: EditorScene }) {
  const { t } = useTranslation()
  const key = `voice:${scene.id}`
  const { playing } = usePreview(key)
  const file = scene.voice
  return (
    <>
      <Button
        icon="playCircle"
        size="sm"
        tone="ghost"
        disabled={!file}
        onClick={() => file && togglePreview(key, fileUrl(projectId, file))}
        lead={
          <Swap
            className="flex-none"
            active={playing ? 'pause' : 'play'}
            items={[
              { key: 'play', node: <Icon name="playCircle" size="sm" /> },
              { key: 'pause', node: <Icon name="pause" size="sm" /> },
            ]}
          />
        }
      >
        {playing ? t('pencil.stop') : t('pencil.listen')}
      </Button>
      <Level on={playing} bars={VOICE_BARS} className="h-lv-h min-w-0 flex-1" />
    </>
  )
}

export function VoiceFace({
  projectId,
  scene,
  speed,
  voices,
  voiceName,
  draft,
  put,
  onSample,
}: {
  projectId: string
  scene: EditorScene
  speed: number
  voices: readonly Voice[]
  voiceName: string
  draft: SceneDraft
  put: (patch: Partial<SceneDraft>) => void
  onSample: (voiceId: string, speed: number) => Promise<string | null>
}) {
  const { t } = useTranslation()
  const sec = estimateSpeechSec([draft.text], speed)
  const len = scene.to - scene.from
  return (
    <div className="flex flex-col gap-sp-2">
      <div className={LAB}>{t('pencil.voText')}</div>
      <TextArea label={t('pencil.voText')} value={draft.text} onChange={(text) => put({ text })} rows={4} disabled={scene.silent} />
      <div className="flex flex-wrap items-center gap-sp-2">
        <VoicePlay projectId={projectId} scene={scene} />
        <span className={`${META} ${sec > len ? 'text-ai' : 'text-ink-3'}`}>
          {t('pencil.voiceMeta', { n: captionLength(draft.text), sec: sec.toFixed(1), len: len.toFixed(1) })}
        </span>
      </div>
      {!scene.silent && (
        <>
          <div className={LAB}>
            <Icon name="mic" size="xs" />
            <span>{t('pencil.sceneVoice')}</span>
          </div>
          <VoiceChoices voices={voices} value={draft.voiceId} speed={speed} same={voiceName} label={t('pencil.sceneVoice')} onPick={(voiceId) => put({ voiceId })} onSample={onSample} />
          <VolumeRow value={draft.gainDb} onChange={(gainDb) => put({ gainDb })} />
        </>
      )}
    </div>
  )
}
