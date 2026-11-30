const desktopFrameParameter = 'llmr_desktop_frame'

export function workspaceNavigationWindow(): Window {
  return window.frameElement?.matches('iframe[data-desktop-workspace]') ? window.parent : window
}

export function getWorkspaceFrameUrl(href: string, userAgent: string, desktopOnly = false): string | null {
  // Kairos reports its Chinese app name, which some environments replace with question marks.
  if (!desktopOnly && (!/Electron\//i.test(userAgent) || !/(?:开阳同智|\?{4})\/\d/.test(userAgent))) return null
  const url = new URL(href)
  if (!desktopOnly && url.searchParams.get(desktopFrameParameter) === '1') return null
  url.searchParams.append(desktopFrameParameter, '1')
  return url.toString()
}

export function fitDesktopViewport(availableWidth: number, availableHeight: number) {
  const width = Math.max(1280, availableWidth)
  const scale = availableWidth / width
  return { width, height: Math.ceil(availableHeight / scale), transform: `scale(${scale})` }
}
