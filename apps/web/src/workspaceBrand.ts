import workspaceBranches from './workspaceBranches.json'

const workspaceNames = new Map(Object.entries(workspaceBranches))
export const workspaceName = workspaceNames.get(window.location.hostname.toLowerCase()) ?? '投研工作台'
