import { useLayoutEffect, useRef, useState } from 'react'
import { fitDesktopViewport } from '../kairosDesktopViewport'

export default function WorkspaceViewport({ address, desktopOnly }: { address: string; desktopOnly: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<ReturnType<typeof fitDesktopViewport>>()
  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    const fit = () => {
      const { clientWidth, clientHeight } = element
      if (clientWidth && clientHeight) setSize(fitDesktopViewport(clientWidth, clientHeight))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [desktopOnly])

  if (!desktopOnly) return <iframe className="kairos-desktop-viewport" src={address} title="投研工作台" />
  return <div className="workspace-desktop-host" ref={host}>
    {size && <iframe className="kairos-desktop-viewport" data-desktop-workspace="" src={address} title="投研工作台" style={size}
      onLoad={event => {
        if (document.hasFocus() && document.activeElement === document.body) event.currentTarget.focus({ preventScroll: true })
      }} />}
  </div>
}
