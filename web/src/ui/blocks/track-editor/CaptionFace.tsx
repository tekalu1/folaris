import { useTranslation } from 'react-i18next'
import { CAPTION_LIMIT, captionLength } from '../../../lib/pencil'
import type { ReactNode } from 'react'
import { TextArea } from '../../parts/TextField'
import { LAB, META, type EditorScene, type SceneDraft } from './common'
import { Preview } from './Preview'

export function CaptionFace({
  projectId,
  scene,
  draft,
  put,
  colorMenu,
}: {
  projectId: string
  scene: EditorScene
  draft: SceneDraft
  put: (patch: Partial<SceneDraft>) => void
  colorMenu: ReactNode
}) {
  const { t } = useTranslation()
  const n = captionLength(draft.caption)
  return (
    <div className="flex flex-col gap-sp-2">
      <Preview projectId={projectId} scene={scene} picked={draft.picked} caption={draft.caption} colors={draft.colors} />
      <div className={LAB}>{t('pencil.capText')}</div>
      <TextArea label={t('pencil.capText')} value={draft.caption} onChange={(caption) => put({ caption })} rows={2} />
      <div className="flex justify-end">
        <span className={`${META} ${n > CAPTION_LIMIT ? 'text-ai' : 'text-ink-3'}`}>{t('pencil.capMeta', { n, max: CAPTION_LIMIT })}</span>
      </div>
      {colorMenu}
    </div>
  )
}
