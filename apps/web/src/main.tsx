import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AuthBoundary from './AuthBoundary'
import { workspaceName } from './workspaceBrand'
import WorkspaceTooltips from './components/WorkspaceTooltips'
import { SecuritiesProvider } from './components/StockSearch'
import { StockInteractionsProvider } from './components/StockMentions'
import WorkspaceViewport from './components/KairosDesktopViewport'
import { getWorkspaceFrameUrl, workspaceNavigationWindow } from './kairosDesktopViewport'
import './tokens.css'
import './reset-and-shell.css'
import './components.css'
import './libraries.css'
import './workbench.css'
import './conversation.css'
import './usability.css'
import './news.css'
import './observation.css'
import './visual-polish.css'
import './research-results.css'
import './page-experience.css'
import './workspace-redesign.css'
import './research-redesign.css'
import './library-redesign.css'
import './conversation-redesign.css'
import './condition-workflow.css'
import './condition-studio.css'
import './screening-conversation.css'
import './observation-redesign.css'
import './news-reading-polish.css'
import './experience-polish.css'
import './task-progress.css'
import './task-guidance.css'
import './chat-layout.css'
import './minimalist-workspace.css'
import './library-minimal.css'
import './workspace-screen.css'
import './research-chat.css'
import './workspace-tabs.css'
import './compact-workspace.css'
import './workspace-tools.css'
import './detail-surfaces.css'
import './data-surfaces.css'
import './control-states.css'
import './chart-feedback.css'
import './library-layout.css'
import './workspace-chrome.css'
import './deployment-layout.css'
import './research-navigation.css'
import './mobile-workspace.css'

document.title = workspaceName

const navigationWindow = workspaceNavigationWindow()
const layout = document.documentElement.dataset.workspaceLayout
const tabbedNavigation = layout === 'tabs'
const desktopOnly = !tabbedNavigation && layout !== 'responsive'
const desktopFrame = !tabbedNavigation && navigationWindow === window ? getWorkspaceFrameUrl(window.location.href, navigator.userAgent, desktopOnly) : null
if (navigationWindow !== window) {
  // Links and sign-in redirects use the visible browser address and its history.
  window.history.replaceState(null, '', navigationWindow.location.href)
  const base = document.createElement('base')
  base.target = '_parent'
  document.head.append(base)
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {desktopFrame ? <WorkspaceViewport address={desktopFrame} desktopOnly={desktopOnly} />
      : <WorkspaceTooltips><AuthBoundary><SecuritiesProvider><StockInteractionsProvider><App tabbedNavigation={tabbedNavigation} /></StockInteractionsProvider></SecuritiesProvider></AuthBoundary></WorkspaceTooltips>}
  </React.StrictMode>,
)
