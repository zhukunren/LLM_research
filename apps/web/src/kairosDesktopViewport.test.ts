import { describe, expect, it } from 'vitest'
import { fitDesktopViewport, getWorkspaceFrameUrl } from './kairosDesktopViewport'

const site = 'https://workbench.test/?lang=zh#/observation'
const kairos = 'Mozilla/5.0 开阳同智/1.1.1 Chrome/126.0 Electron/31.7.7'

describe('workspace viewport', () => {
  it('uses a desktop browsing context for any client while desktop layout is selected', () => {
    for (const agent of [kairos, 'Mozilla/5.0 iPhone Mobile Safari', 'Mozilla/5.0 Firefox']) {
      expect(getWorkspaceFrameUrl(site, agent, true)).toBe('https://workbench.test/?lang=zh&llmr_desktop_frame=1#/observation')
    }
    expect(fitDesktopViewport(320, 568)).toEqual({ width: 1280, height: 2272, transform: 'scale(0.25)' })
    expect(fitDesktopViewport(1440, 900)).toEqual({ width: 1440, height: 900, transform: 'scale(1)' })
  })

  it('keeps the address and route when creating the desktop browsing context', () => {
    expect(getWorkspaceFrameUrl(site, kairos)).toBe('https://workbench.test/?lang=zh&llmr_desktop_frame=1#/observation')
    expect(getWorkspaceFrameUrl(site, kairos.replace('开阳同智', '????'))).toContain('llmr_desktop_frame=1')
  })

  it('mounts the ordinary Web app inside its desktop frame', () => {
    expect(getWorkspaceFrameUrl(getWorkspaceFrameUrl(site, kairos)!, kairos)).toBeNull()
  })

  it('leaves normal phone browsers and other desktop apps on the ordinary entry', () => {
    expect(getWorkspaceFrameUrl(site, 'Mozilla/5.0 (Linux; Android 15) Chrome/126.0 Mobile Safari/537.36')).toBeNull()
    expect(getWorkspaceFrameUrl(site, 'Mozilla/5.0 ExampleApp/1.1.1 Electron/31.7.7')).toBeNull()
  })
})
