import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { briefKinds } from '../src/intelligence'
import { clientServiceMenus } from '../src/navigation'
import { screeningMethods } from '../src/screeningMethods'
import { parseWorkspaceRoute, screeningMethodRoute, workspaceRouteHash } from '../src/workspaceRoute'

const catalog = readFileSync(resolve('..', '..', 'skills/kairos/llm-research-workbench/references/web-entries.md'), 'utf8')
const links = Array.from(catalog.matchAll(/\[[^\]]+\]\(([^)]+)\)/g), match => new URL(match[1]))

it('opens distinct website destinations through the workspace router', () => {
  expect(new Set(links.map(link => link.href)).size).toBe(links.length)
  for (const link of links) {
    expect(link.origin + link.pathname + link.search).toBe('https://zjg.dwzq.top/')
    if (!link.hash) continue
    const route = parseWorkspaceRoute(link.hash)
    expect(route, link.hash).toBeTruthy()
    expect(workspaceRouteHash(route), link.hash).toBe(link.hash)
  }
})

it('includes every screening method, intelligence category and client service page', () => {
  const hashes = new Set(links.map(link => link.hash))
  const routes = [
    ...screeningMethods.map(({ id }) => screeningMethodRoute(id)),
    ...briefKinds.map(({ id }) => ({ page: 'intelligence', briefKind: id })),
    ...clientServiceMenus.map(({ id }) => ({ page: 'client-service', serviceView: id })),
  ]
  for (const route of routes) expect(hashes.has(workspaceRouteHash(route)), workspaceRouteHash(route)).toBe(true)
})
