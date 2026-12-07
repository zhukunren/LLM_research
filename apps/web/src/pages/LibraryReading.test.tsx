import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api'
import PatternPage from './PatternPage'
import { choosePatternInput } from '../test/patternInputActions'
import ReportPage from './ReportPage'
import WorkbenchPage from './WorkbenchPage'
import type { ReactNode } from 'react'

vi.mock('../api', () => ({ api: vi.fn() }))
vi.mock('../components/PdfReader', () => ({ default: ({ url, page, pageControls, actions }: { url: string; page: number; pageControls?: ReactNode; actions?: ReactNode }) => <>{pageControls}{actions}<div role="img" aria-label={'PDF ' + page} data-url={url} /></> }))
const mocked = vi.mocked(api)
beforeEach(() => vi.clearAllMocks())
it('keeps the report page across catalog and reader switches', async () => {
  mocked.mockImplementation(async path => path === '/documents' ? { items: [{ id: 'one', title: '第一份报告', filename: '1.pdf', pages: 5, metadata_status: 'ready' }] } : { queued: 0 })
  const user = userEvent.setup()
  render(<ReportPage />)
  await screen.findByRole('img', { name: 'PDF 1' })
  const workspace = screen.getByRole('navigation', { name: '研报列表与阅读切换' }).closest('.library-reading-workspace')!
  await user.click(screen.getByRole('button', { name: /第一份报告/ }))
  expect(workspace).toHaveAttribute('data-mobile-view', 'reader')
  fireEvent.change(screen.getByLabelText('研报页码'), { target: { value: '4' } })
  await user.click(screen.getByRole('navigation', { name: '研报列表与阅读切换' }).querySelector<HTMLButtonElement>('button')!)
  expect(workspace).toHaveAttribute('data-mobile-view', 'catalog')
  await user.click(screen.getByRole('button', { name: '阅读研报' }))
  expect(screen.getByRole('img', { name: 'PDF 4' })).toBeInTheDocument()
  expect(screen.getByLabelText('研报页码')).toHaveValue(4)
})

it('keeps all four input tools in the workbench without replacing the saved target', async () => {
  const pattern = { id: 'pattern', version: 1, name: '目标走势', representation: 'price_path', input_type: 'drawing', points: Array.from({ length: 10 }, (_, i) => i), params: {}, target_bars: 10 }
  mocked.mockImplementation(async path => path === '/patterns' ? { items: [pattern] } : { bars: [{ trade_date: '2026-09-14', open: 10, close: 11, high: 12, low: 9 }], stock_code: '600000.SH', similarity: 95, start_date: '2026-09-01', end_date: '2026-09-14', scope: '本地行情' })
  const user = userEvent.setup()
  render(<PatternPage />)
  for (const name of ['截取行情区间', '上传截图', '描述目标走势', '绘制新形态']) expect(screen.getByRole('button', { name })).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: '我的形态' }))
  expect(await screen.findByRole('img', { name: 'K线主图叠加指标走势' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '原始曲线' }))
  expect(screen.getByRole('img', { name: '目标走势原始曲线' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '载入对照' }))
  expect(await screen.findByRole('button', { name: /查看 600000.SH/ })).toBeInTheDocument()
  await choosePatternInput(user, '描述目标走势')
  expect(screen.getByLabelText('形态需求描述')).toBeInTheDocument()
  await choosePatternInput(user, '上传截图')
  expect(screen.getByRole('region', { name: '输入工具' })).toHaveTextContent('上传截图')
  await user.click(screen.getByRole('button', { name: '替换目标' }))
  expect(screen.getByRole('menuitem', { name: '绘制新形态' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.getByLabelText('模板名称')).toHaveValue('目标走势')
  const matching = screen.getByText('选股设置').closest('details')!
  expect(matching).not.toHaveAttribute('open')
  await user.click(within(matching).getByText('选股设置'))
  expect(matching).toHaveAttribute('open')
  expect(screen.getByRole('spinbutton', { name: '最低相似度' })).toBeVisible()
  expect(screen.queryByText('行情对照')).not.toBeInTheDocument()
})

it('restores a generated pattern editor after navigating away without saving the template', async () => {
  const user = userEvent.setup()
  mocked.mockImplementation(async path => path === '/patterns' ? { items: [] } : { id: 'draft', prompt: '双底形态', status: 'ready', name: '双底草稿', points: Array.from({ length: 20 }, (_, index) => index / 19), target_bars: 20, min_similarity: 85, assumptions: [], issues: [], description: '测试草稿' })
  const view = render(<PatternPage />)
  await choosePatternInput(user, '描述目标走势')
  await user.type(screen.getByLabelText('形态需求描述'), '双底形态')
  await user.click(screen.getByRole('button', { name: '生成形态草稿' }))
  const candidate = await screen.findByRole('region', { name: '建议候选形态' })
  expect(screen.queryByLabelText('模板名称')).not.toBeInTheDocument()
  await user.click(within(candidate).getByRole('button', { name: '应用候选' }))
  await screen.findByDisplayValue('双底草稿')
  await user.clear(screen.getByLabelText('模板名称'))
  await user.type(screen.getByLabelText('模板名称'), '尚未保存的形态编辑')
  view.unmount()
  render(<PatternPage />)
  expect(screen.getByLabelText('模板名称')).toHaveValue('尚未保存的形态编辑')
  expect(screen.getByRole('tab', { name: '形态匹配' })).toHaveAttribute('aria-selected', 'true')
})

it('automatically catalogs reports and opens the PDF source without manual candidate forms', async () => {
  mocked.mockImplementation(async path => path === '/documents' ? { items: [{ id: 'report', title: '公司研究', filename: 'source.pdf', pages: 3, parse_status: 'indexed', metadata_status: 'ready', stock_code: '600000.SH', publication_date: '2026-09-14', metadata: { fields: { analysts: { value: '张三' }, stock_name: { value: '浦发银行' } } } }] } : { queued: 0 })
  const user = userEvent.setup()
  render(<ReportPage />)
  const pdf = await screen.findByRole('img', { name: 'PDF 1' })
  expect(pdf).toHaveAttribute('data-url', '/api/v1/documents/report/pdf')
  expect(screen.getByRole('link', { name: '在浏览器中打开' })).toHaveAttribute('href', '/api/v1/documents/report/pdf#page=1')
  expect(screen.queryByText('确认归属')).not.toBeInTheDocument()
  expect(mocked.mock.calls.some(([path]) => path === '/documents/catalog')).toBe(true)
  const page = screen.getByRole('spinbutton', { name: '研报页码' })
  await user.clear(page); await user.type(page, '2')
  expect(screen.getByRole('img', { name: 'PDF 2' })).toBeInTheDocument()
  expect(mocked.mock.calls.some(([path]) => path.includes('/pages/'))).toBe(false)
})

it('keeps research and screening actions on the selected report page', async () => {
  const describe = vi.fn(), define = vi.fn(), user = userEvent.setup()
  mocked.mockImplementation(async path => path === '/documents' ? { items: [
    { id: 'one', title: '第一份报告', filename: '1.pdf', pages: 5, metadata_status: 'ready' },
    { id: 'two', title: '第二份报告', filename: '2.pdf', pages: 2, metadata_status: 'ready' },
  ] } : { queued: 0 })
  render(<ReportPage onDescribe={describe} onDefineCondition={define} />)
  await screen.findByRole('img', { name: 'PDF 1' })
  fireEvent.change(screen.getByLabelText('研报页码'), { target: { value: '4' } })
  await user.click(screen.getByRole('button', { name: '研究当前资料' }))
  expect(describe).toHaveBeenLastCalledWith({ source_document_id: 'one', source_page: 4, title: '第一份报告' })
  await user.click(screen.getByRole('button', { name: /第二份报告/ }))
  await user.click(screen.getByRole('button', { name: '用于选股' }))
  expect(define).toHaveBeenLastCalledWith({ source_document_id: 'two', source_page: 1, title: '第二份报告' })
  await user.click(screen.getByRole('button', { name: /第一份报告/ }))
  await user.click(screen.getByRole('button', { name: '用于选股' }))
  expect(define).toHaveBeenLastCalledWith({ source_document_id: 'one', source_page: 4, title: '第一份报告' })
})

it('runs report indexing and upload only through the management actions', async () => {
  const user = userEvent.setup(), describe = vi.fn()
  let uploaded = false
  const one = { id: 'one', title: '第一份报告', filename: '1.pdf', pages: 3, metadata_status: 'ready' }
  const two = { id: 'two', title: '上传的新报告', filename: 'new.pdf', pages: 2, metadata_status: 'ready' }
  mocked.mockImplementation(async (path, options) => {
    if (path === '/documents') return { items: uploaded ? [one, two] : [one] }
    if (path === '/documents/import-local') return { imported: 1, failed: 0 }
    if (path === '/documents/upload') { uploaded = true; expect((options!.body as FormData).get('file')).toBeInstanceOf(File); return { result: { id: 'two', status: 'indexed' } } }
    return { queued: 0 }
  })
  render(<ReportPage onDescribe={describe} />)
  await screen.findByRole('img', { name: 'PDF 1' })
  expect(screen.queryByRole('menuitem', { name: '索引本地研报' })).not.toBeInTheDocument()
  expect(mocked.mock.calls.some(([path]) => path === '/documents/import-local')).toBe(false)
  await user.click(screen.getByRole('button', { name: '资料管理' }))
  await user.click(screen.getByRole('menuitem', { name: '索引本地研报' }))
  await screen.findByText('新增 1 份研报。')
  await waitFor(() => expect(screen.getByRole('button', { name: '资料管理' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: '资料管理' }))
  await user.click(screen.getByRole('menuitem', { name: '批量上传 PDF' }))
  await user.upload(screen.getByLabelText('上传研报 PDF'), new File(['%PDF-test'], 'new.pdf', { type: 'application/pdf' }))
  await screen.findByText('PDF 已导入，正在整理研报字典。')
  await user.click(screen.getByRole('button', { name: '研究当前资料' }))
  expect(describe).toHaveBeenLastCalledWith({ source_document_id: 'two', source_page: 1, title: '上传的新报告' })
})

it('uploads a selection in order and refreshes the catalog for the successful PDFs', async () => {
  const user = userEvent.setup()
  const first = new File(['%PDF-test'], 'report.pdf', { type: 'application/pdf' })
  const tooLarge = new File(['%PDF-test'], 'large.pdf', { type: 'application/pdf' })
  Object.defineProperty(tooLarge, 'size', { value: 50 * 1024 * 1024 + 1 })
  const invalid = new File(['invalid'], 'invalid.pdf', { type: 'application/pdf' })
  const unindexed = new File(['%PDF-test'], 'unindexed.pdf', { type: 'application/pdf' })
  const scan = new File(['%PDF-test'], 'scan.pdf')
  const documents = [
    { id: 'report', title: '新研报', filename: first.name, pages: 2, parse_status: 'indexed', metadata_status: 'ready' },
    { id: 'scan', title: '扫描版公告', filename: scan.name, pages: 1, parse_status: 'no_text', metadata_status: 'ready' },
  ]
  const imported: typeof documents = []
  const sent: string[] = []
  let finishFirst!: () => void
  const firstUpload = new Promise<void>(resolve => { finishFirst = resolve })
  mocked.mockImplementation(async (path, options) => {
    if (path === '/documents') return { items: [...imported] }
    if (path !== '/documents/upload') return { queued: 0 }
    const file = (options!.body as FormData).get('file') as File
    expect(file.type).toBe('application/pdf')
    sent.push(file.name)
    if (file.name === first.name) await firstUpload
    if (file.name === invalid.name) throw new Error('文件内容不是有效 PDF')
    if (file.name === unindexed.name) return { result: { status: 'failed', reason: '无法读取正文' } }
    const document = documents.find(item => item.filename === file.name)!
    imported.push(document)
    return { result: { id: document.id, status: document.parse_status } }
  })
  render(<ReportPage />)
  await screen.findByText('暂无研报。')
  await user.click(screen.getByRole('button', { name: '资料管理' }))
  await user.click(screen.getByRole('menuitem', { name: '批量上传 PDF' }))
  const input = screen.getByLabelText('上传研报 PDF')
  await user.upload(input, [first, tooLarge, invalid, unindexed, scan])
  expect(sent).toEqual([first.name])
  expect(screen.getByRole('button', { name: '资料管理' })).toBeDisabled()

  await act(async () => { finishFirst() })
  await screen.findByText('已导入 2 / 5 份 PDF。其中 1 份没有可提取文字。')
  expect(sent).toEqual([first.name, invalid.name, unindexed.name, scan.name])
  const errors = screen.getByRole('alert')
  expect(errors).toHaveTextContent('「large.pdf」超过单份 PDF 的 50 MB 上限。')
  expect(errors).toHaveTextContent('「invalid.pdf」上传失败。文件内容不是有效 PDF')
  expect(errors).toHaveTextContent('「unindexed.pdf」已保存，正文索引失败。无法读取正文')
  expect(await screen.findByRole('button', { name: /扫描版公告/ })).toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'PDF 1' })).toHaveAttribute('data-url', '/api/v1/documents/report/pdf')
  expect(input).toBeEnabled()
})

it('does not submit the remaining PDFs after the report page closes', async () => {
  const user = userEvent.setup()
  let finishUpload!: () => void
  const pending = new Promise<void>(resolve => { finishUpload = resolve })
  mocked.mockImplementation(async path => {
    if (path === '/documents') return { items: [] }
    if (path === '/documents/upload') {
      await pending
      return { result: { id: 'report', status: 'indexed' } }
    }
    return { queued: 0 }
  })
  const view = render(<ReportPage />)
  await user.upload(screen.getByLabelText('上传研报 PDF'), ['first.pdf', 'second.pdf'].map(name => new File(['%PDF-test'], name, { type: 'application/pdf' })))
  const uploadCalls = () => mocked.mock.calls.filter(([path]) => path === '/documents/upload')
  expect(uploadCalls()).toHaveLength(1)
  view.unmount()
  expect(uploadCalls()[0][1]?.signal?.aborted).toBe(true)
  await act(async () => { finishUpload() })
  expect(uploadCalls()).toHaveLength(1)
})

it('fills a recent description and sends the news date range with the requirement', async () => {
  const match = { candidate_count: 0, matched_count: 0, items: [], start_date: '2026-09-01', end_date: '2026-09-14' }
  const draft = { id: 'draft', prompt: '已签署订单', conditions: [], assumptions: [], issues: [], status: 'matched', tree: null, news_matches: match }
  mocked.mockImplementation(async path => path === '/condition-drafts/draft' || path === '/condition-drafts' ? draft : path.startsWith('/condition-drafts?') ? { items: [{ id: 'draft', prompt: draft.prompt, saved: false }] } : { items: [] })
  const user = userEvent.setup()
  render(<WorkbenchPage scope="news" view="create" data={null} onReports={vi.fn()} />)
  await user.click(await screen.findByRole('button', { name: draft.prompt }))
  expect(screen.getByLabelText('选股条件描述')).toHaveValue(draft.prompt)
  expect(screen.getByLabelText('匹配资讯开始日期')).toHaveValue('2026-09-01')
  expect(screen.queryByText('从一个想法开始')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '匹配资讯' }))
  await waitFor(() => expect(mocked.mock.calls.some(([path, init]) => path === '/condition-drafts' && init?.method === 'POST')).toBe(true))
  const call = mocked.mock.calls.find(([path, init]) => path === '/condition-drafts' && init?.method === 'POST')!
  expect(JSON.parse(call[1]!.body as string)).toMatchObject({ prompt: draft.prompt, start_date: '2026-09-01', end_date: '2026-09-14' })
})

it('ignores stale report search results and preserves matches from report metadata', async () => {
  const documents = [
    { id: 'one', title: '第一份报告', filename: '1.pdf', pages: 4, metadata_status: 'ready', metadata: { fields: { analysts: { value: '张三' } } } },
    { id: 'two', title: '第二份报告', filename: '2.pdf', pages: 2, metadata_status: 'ready' },
  ]
  let oldSearch: (value: unknown) => void = () => {}
  mocked.mockImplementation(async (path, init) => {
    if (path === '/documents') return { items: documents }
    if (path === '/documents/search') {
      const query = JSON.parse(init!.body as string).query
      if (query === '旧查询') return new Promise(resolve => { oldSearch = resolve })
      return { items: [] }
    }
    return { queued: 0 }
  })
  render(<ReportPage />)
  await screen.findByRole('img', { name: 'PDF 1' })
  fireEvent.change(screen.getByLabelText('搜索研报'), { target: { value: '旧查询' } })
  await waitFor(() => expect(mocked.mock.calls.some(([path]) => path === '/documents/search')).toBe(true))
  fireEvent.change(screen.getByLabelText('搜索研报'), { target: { value: '张三' } })
  await waitFor(() => expect(screen.queryByText('正在检索正文…')).not.toBeInTheDocument())
  await act(async () => oldSearch({ items: [{ document_id: 'two', page_number: 2, snippet: '过期命中' }] }))
  expect(screen.getByRole('button', { name: /第一份报告/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /第二份报告/ })).not.toBeInTheDocument()
})

it('restores the last page of each report after changing reports and remounting', async () => {
  mocked.mockImplementation(async path => path === '/documents' ? { items: [
    { id: 'one', title: '第一份报告', filename: '1.pdf', pages: 5, metadata_status: 'ready' },
    { id: 'two', title: '第二份报告', filename: '2.pdf', pages: 3, metadata_status: 'ready' },
  ] } : { queued: 0 })
  const user = userEvent.setup()
  const view = render(<ReportPage />)
  await screen.findByRole('img', { name: 'PDF 1' })
  fireEvent.change(screen.getByLabelText('研报页码'), { target: { value: '4' } })
  await user.click(screen.getByRole('button', { name: /第二份报告/ }))
  expect(screen.getByRole('img', { name: 'PDF 1' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /第一份报告/ }))
  expect(screen.getByRole('img', { name: 'PDF 4' })).toBeInTheDocument()
  view.unmount()
  render(<ReportPage />)
  expect(await screen.findByRole('img', { name: 'PDF 4' })).toBeInTheDocument()
})

it('filters patterns without mixing a saved current window with an editor draft', async () => {
  const user = userEvent.setup()
  sessionStorage.setItem('pattern.editor', JSON.stringify({ activeId: '', version: 0, name: '未保存', mode: 'price_path', source: 'drawing', panel: 'browse', draft: null, sourceDraftId: '', minSimilarity: 80, matchMode: 'recent', recentBars: 20, dirty: true, targetBars: 40, rawPoints: [], candles: [], selectedCandle: 0, imageData: '', savedImageUrl: '', imageMime: 'image/png', imageName: '', crop: { x: 0, y: 0, width: 100, height: 100 }, quality: null }))
  const base = { version: 1, input_type: 'drawing', points: Array.from({ length: 10 }, (_, i) => i), params: { match_mode: 'current' }, target_bars: 10 }
  mocked.mockImplementation(async path => path === '/patterns' ? { items: [{ ...base, id: 'one', name: '双底走势', representation: 'price_path' }, { ...base, id: 'two', name: '锤头蜡烛', representation: 'ohlc_sequence' }] } : { bars: [], reason: '暂无匹配' })
  render(<PatternPage />)
  expect(screen.getByRole('tab', { name: '形态匹配' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.queryByLabelText('模板名称')).not.toBeInTheDocument()
  fireEvent(window, new Event('pagehide'))
  expect(JSON.parse(sessionStorage.getItem('pattern.editor')!).target.name).toBe('未保存')
  await user.click(screen.getByRole('tab', { name: '我的形态' }))
  await screen.findByRole('heading', { name: '双底走势' })
  await user.type(screen.getByRole('searchbox', { name: '搜索形态' }), '双底')
  expect(screen.queryByRole('heading', { name: '锤头蜡烛' })).not.toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('形态类型筛选'), 'ohlc_sequence')
  expect(screen.getByRole('heading', { name: '没有找到匹配的形态' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '查看全部形态' }))
  await user.click(within(screen.getByRole('heading', { name: '双底走势' }).closest('article')!).getByRole('button', { name: '加入组合' }))
  expect(JSON.parse(localStorage.getItem('workbench.tree')!).children[0]).toMatchObject({ pattern_id: 'one', match_mode: 'current' })
  await user.click(screen.getByRole('tab', { name: '形态匹配' }))
  expect(screen.queryByLabelText('模板名称')).not.toBeInTheDocument()
  fireEvent(window, new Event('pagehide'))
  expect(JSON.parse(sessionStorage.getItem('pattern.editor')!).target.name).toBe('未保存')
})
