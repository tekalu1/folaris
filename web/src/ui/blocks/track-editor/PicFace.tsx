import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { subjectSuggestions } from '../../../lib/subjects'
import { Icon } from '../../parts/Icon'
import { Segmented } from '../../parts/Segmented'
import type { RefChoice, Sources } from '../../../lib/sources'
import { SourcePicker } from '../SourcePicker'
import type { EditorScene, SceneDraft } from './common'
import { Preview } from './Preview'

// i18n-dynamic: studio.kind.

export function PicFace({
  projectId,
  scene,
  sources,
  references,
  draft,
  put,
}: {
  projectId: string
  scene: EditorScene
  sources: Sources
  references?: readonly RefChoice[]
  draft: SceneDraft
  put: (patch: Partial<SceneDraft>) => void
}) {
  const { t } = useTranslation()
  const subjects = useMemo(() => subjectSuggestions(scene.query, scene.narration), [scene.query, scene.narration])
  const word = subjects[0] ?? scene.query
  return (
    <div className="flex flex-col gap-sp-2">
      <Preview projectId={projectId} scene={scene} picked={draft.picked} />
      {scene.unverified ? (
        <span className="flex items-start gap-sp-1 text-12 leading-snug text-ink-2">
          <Icon name="question" size="xs" className="mt-sp-0 flex-none" />
          <span className="min-w-0 break-words">{t('studio.unverified')}</span>
        </span>
      ) : null}
      <div className="flex">
        <Segmented
          label={t('pencil.picKind')}
          items={(['image', 'video'] as const).map((k) => ({ value: k, icon: k === 'image' ? 'image' : 'film', text: t(`studio.kind.${k}`) }))}
          value={draft.picKind}
          onChange={(k) => put({ picKind: k, picked: null })}
        />
      </div>
      <SourcePicker
        kind={draft.picKind}
        sources={sources}
        value={draft.picked?.key ?? null}
        onPick={(item) => put({ picked: item })}
        defaultQuery={draft.picKind === 'video' ? scene.videoQuery || word : word}
        defaultPrompt={scene.query}
        subjects={subjects}
        references={references}
        defaultRefIds={scene.refIds}
      />
    </div>
  )
}
