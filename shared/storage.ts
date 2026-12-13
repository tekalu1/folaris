/** One piece of a chunked upload. The last one may be shorter. */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024


export function unreadableMessage(name: string): string {
  return `${name} could not be loaded.`
}

export type FileGroup = 'uploads' | 'made' | 'exported'

export interface ProjectFileItem {
  /** What `DELETE /api/projects/:id/files` takes back. */
  id: string
  name: string
  kind: 'image' | 'video' | 'audio'
  bytes: number
  durationSec?: number
  /** Relative to the project, for `/files/:id/<file>`. */
  file: string
}

/** An upload still on its way into the library. */
export interface UploadJobView {
  id: string
  name: string
  kind: 'image' | 'video' | 'unknown'
  state: 'waiting' | 'converting' | 'failed'
  progress?: number
  error?: string
}

interface FileGroupView {
  bytes: number
  items: ProjectFileItem[]
}

/** `GET /api/projects/:id/files`. */
export interface ProjectFiles {
  /** Everything under the video's folder, the records included. */
  totalBytes: number
  groups: Record<FileGroup, FileGroupView>
  jobs: UploadJobView[]
}

/** `POST /api/uploads` / `GET /api/uploads/:id`: where to send the next piece from. */
export interface UploadSession {
  id: string
  offset: number
  size: number
  state: 'receiving' | 'waiting' | 'converting' | 'failed' | 'done'
  progress?: number
  error?: string
}
