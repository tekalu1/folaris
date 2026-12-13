export type OpenPane = 'chat' | 'history' | null

export type SidePane = 'chat' | 'history' | 'export' | 'pencil'

export function sidePaneOf({ pane, pencil, exporting }: { pane: OpenPane; pencil: boolean; exporting: boolean }): SidePane | null {
  if (pencil) return 'pencil'
  if (exporting) return pane === 'history' ? 'history' : 'export'
  return pane
}
