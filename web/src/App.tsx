import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { StudioScreen } from './screens/studio/StudioScreen'
import { HelpScreen } from './screens/help/HelpScreen'
import { ListScreen } from './screens/list/ListScreen'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/help" element={<HelpScreen />} />
        <Route path="/" element={<ListScreen />} />
        <Route path="/p/:id/:step?" element={<StudioScreen />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
