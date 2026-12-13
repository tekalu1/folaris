import type { TFunction } from 'i18next'
import type { ClipObject, ObjectKind } from '@shared/types'

// i18n-dynamic: studio.addObject

export function objectName(t: TFunction, kind: ObjectKind, object: Pick<ClipObject, 'prompt'> | undefined): string {
  return object?.prompt ?? t(kind === 'object2d' ? 'studio.addObject2d' : 'studio.addObject3d')
}
