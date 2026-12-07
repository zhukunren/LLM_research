import LoadingState from '../components/LoadingState'
import ModelModeSwitch from '../components/ModelModeSwitch'
import type { ModelMode } from '../modelSelection'
import { StockText } from '../components/StockMentions'
import EmptyState from '../components/EmptyState'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, RefreshCw, Search, Upload, X } from 'lucide-react'
import { api, type ConversationSourceReference, type WorkflowType } from '../api'
import PdfReader from '../components/PdfReader'
import LibraryManagementMenu from '../components/LibraryManagementMenu'
import LibraryReadingActions from '../components/LibraryReadingActions'
import { isText, useSessionState } from '../useSessionState'
import { useMobileReadingPosition } from './useMobileReadingPosition'
import type { LibrarySeed } from '../libraryContext'
import '../report-search.css'

type Document = {
  id: string; filename: string; title: string; publication_date: string | null; stock_code: string | null; pages: number
  metadata_status: string; metadata_error?: string; parse_status: string
  metadata?: { fields?: Record<string, { value: string; page: number; quote: string }> }
}
type SearchMode = 'smart' | 'exact'
type Hit = {
  document_id: string; title: string; page_number: number; snippet: string
  matched_terms?: string[]; match_type?: string; retrieval_method?: string; relevance_score?: number
}
type SearchResult = {
  items: Hit[]; query_terms?: string[]; expanded_terms?: string[]; coverage_note?: string
  total?: number; next_offset?: number | null
}
const validSearchMode = (value: unknown): value is SearchMode => value === 'smart' || value === 'exact'
const validPositions = (value: unknown): value is Record<string, number> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(n => Number.isInteger(n) && Number(n) >= 1)
const fieldLabels: Record<string, string> = {
  stock_code: '证券代码', stock_name: '股票名称', title: '研报标题', analysts: '分析师', broker: '券商名称',
  theme: '主题', main_points: '主要观点', publication_date: '发布日期',
}

export default function ReportPage({ onDescribe, onDefineCondition, onSourceChange, selectingFor }: { selectingFor?: WorkflowType; contentOnly?: boolean; onSourceChange?: (source: { reference: ConversationSourceReference; label: string } | null) => void; onDescribe?: (seed?: Omit<LibrarySeed, 'id'>) => void; onDefineCondition?: (seed?: Omit<LibrarySeed, 'id'>) => void }) {
  const [docs, setDocs] = useState<Document[]>([])
  const [selectedId, setSelectedId] = useSessionState('report.selected', '', isText)
  const [positions, setPositions] = useSessionState<Record<string, number>>('report.pages', {}, validPositions)
  const [query, setQuery] = useSessionState('report.query', '', isText)
  const [searchMode, setSearchMode] = useSessionState<SearchMode>('report.searchMode', 'smart', validSearchMode)
  const [pageInput, setPageInput] = useState('1')
  const [hits, setHits] = useState<Hit[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [searchRetry, setSearchRetry] = useState(0)
  const [searchInfo, setSearchInfo] = useState<SearchResult | null>(null)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState('')
  const [actionErrors, setActionErrors] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [modelMode, setModelMode] = useState<ModelMode>('instant')
  const [mobileView, setMobileView] = useSessionState<'catalog' | 'reader'>('report.mobileView', 'catalog', (value): value is 'catalog' | 'reader' => value === 'catalog' || value === 'reader')
  const uploadInput = useRef<HTMLInputElement>(null)
  const actionRequest = useRef<AbortController | null>(null)
  const searchVersion = useRef(0)
  const searchRequest = useRef<AbortController | null>(null)
  const selected = docs.find(item => item.id === selectedId)
  const { mobile, reader, catalog, rememberCatalog } = useMobileReadingPosition(mobileView, !!selected)
  const page = Math.min(positions[selectedId] ?? 1, selected?.pages || 1)
  const pdfUrl = selected ? '/api/v1/documents/' + selected.id + '/pdf#page=' + page : ''
  const normalizedQuery = query.trim().toLowerCase()
  const filteredDocs = useMemo(() => {
    if (!normalizedQuery) return docs
    const hitOrder = new Map<string, number>()
    hits.forEach((hit, index) => { if (!hitOrder.has(hit.document_id)) hitOrder.set(hit.document_id, index) })
    return docs.filter(item => {
      const metadata = Object.values(item.metadata?.fields ?? {}).map(field => field.value).join(' ')
      return [item.title, item.filename, item.stock_code, metadata].join(' ').toLowerCase().includes(normalizedQuery) || hitOrder.has(item.id)
    }).sort((left, right) => (hitOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (hitOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER))
  }, [docs, normalizedQuery, hits])
  const outsideResults = !!normalizedQuery && !filteredDocs.some(item => item.id === selectedId)
  const canCite = !!selected && !outsideResults && (!selectingFor || selected.parse_status === 'indexed')
  useEffect(() => {
    onSourceChange?.(selected && canCite ? { reference: { kind: 'report_page', source_id: selected.id, page_number: page }, label: `${selected.title} · 第${page}页` } : null)
  }, [selected, canCite, page, onSourceChange])
  useEffect(() => () => onSourceChange?.(null), [onSourceChange])
  const selectedHits = hits.filter(hit => hit.document_id === selectedId)
  const pending = docs.filter(item => ['queued', 'running'].includes(item.metadata_status)).length

  useEffect(() => { setPageInput(String(page)) }, [page, selectedId])
  useEffect(() => () => actionRequest.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const result = await api<{ items: Document[] }>('/documents', { signal: controller.signal })
        if (controller.signal.aborted) return
        setDocs(result.items); setLoadError('')
        setSelectedId(current => result.items.some(item => item.id === current) ? current : result.items[0]?.id ?? '')
        if (result.items.some(item => ['queued', 'running'].includes(item.metadata_status))) timer = setTimeout(load, 3000)
      } catch (error) { if (!controller.signal.aborted) setLoadError((error as Error).message) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [refresh])
  useEffect(() => {
    let active = true
    void api<{ queued: number; message?: string }>('/documents/catalog', { method: 'POST' }).then(result => {
      if (!active) return
      if (result.message) setNotice(current => current || result.message || '')
      if (result.queued) setRefresh(value => value + 1)
    }).catch(error => { if (active) setActionErrors(current => current.length ? current : [error.message]) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    searchRequest.current?.abort()
    searchRequest.current = controller
    const version = ++searchVersion.current
    setHits([]); setSearchError(''); setSearchInfo(null); setNextOffset(null); setLoadingMore(false); setMoreError('')
    if (!normalizedQuery) { setSearching(false); return }
    setSearching(true)
    const timer = setTimeout(() => {
      void api<SearchResult>('/documents/search', { method: 'POST', body: JSON.stringify({ query: query.trim(), mode: searchMode, limit: 30, offset: 0 }), signal: controller.signal })
        .then(result => {
          if (controller.signal.aborted || version !== searchVersion.current) return
          setHits(result.items); setSearchInfo(result); setNextOffset(result.next_offset ?? null)
        })
        .catch(error => { if (!controller.signal.aborted && version === searchVersion.current) setSearchError(error.message) })
        .finally(() => { if (!controller.signal.aborted && version === searchVersion.current) setSearching(false) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort(); searchRequest.current?.abort() }
  }, [query, searchMode, searchRetry])

  function resetSearch() {
    ++searchVersion.current
    searchRequest.current?.abort()
    setHits([]); setSearchInfo(null); setNextOffset(null); setSearchError(''); setMoreError(''); setLoadingMore(false)
  }
  function changeQuery(value: string) {
    if (value !== query) resetSearch()
    setQuery(value)
  }
  function changeSearchMode(value: SearchMode) {
    if (value === searchMode) return
    resetSearch(); setSearchMode(value)
  }
  function retrySearch() {
    resetSearch(); setSearchRetry(value => value + 1)
  }
  async function loadMore() {
    if (nextOffset === null || searching || loadingMore) return
    const version = searchVersion.current
    const controller = new AbortController()
    searchRequest.current = controller
    setLoadingMore(true); setMoreError('')
    try {
      const result = await api<SearchResult>('/documents/search', { method: 'POST', body: JSON.stringify({ query: query.trim(), mode: searchMode, limit: 30, offset: nextOffset }), signal: controller.signal })
      if (controller.signal.aborted || version !== searchVersion.current) return
      setHits(current => {
        const seen = new Set(current.map(hit => hit.document_id + ':' + hit.page_number))
        return [...current, ...result.items.filter(hit => {
          const key = hit.document_id + ':' + hit.page_number
          if (seen.has(key)) return false
          seen.add(key); return true
        })]
      })
      setSearchInfo(result); setNextOffset(result.next_offset ?? null)
    } catch (error) {
      if (!controller.signal.aborted && version === searchVersion.current) setMoreError((error as Error).message)
    } finally {
      if (!controller.signal.aborted && version === searchVersion.current) setLoadingMore(false)
    }
  }

  async function action(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (actionRequest.current) return
    const controller = new AbortController()
    actionRequest.current = controller
    setBusy(label)
    setNotice('')
    setActionErrors([])
    try {
      await task(controller.signal)
      if (!controller.signal.aborted) setRefresh(value => value + 1)
    } catch (error) {
      if (!controller.signal.aborted) setActionErrors([(error as Error).message])
    } finally {
      actionRequest.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }
  async function upload(files: File[]) {
    if (!files.length) return
    await action('正在上传…', async signal => {
      let imported = 0
      let withoutText = 0
      let firstImportedId: string | undefined
      const errors: string[] = []
      for (const [index, file] of files.entries()) {
        if (signal.aborted) return
        if (file.size > 50 * 1024 * 1024) {
          errors.push(`「${file.name}」超过单份 PDF 的 50 MB 上限。`)
          continue
        }
        if (files.length > 1) setBusy(`正在上传 ${index + 1} / ${files.length}…`)
        try {
          const form = new FormData()
          const pdf = file.type ? file : file.slice(0, file.size, 'application/pdf')
          form.append('file', pdf, file.name)
          const { result } = await api<{ result: { id?: string; status: string; reason?: string } | null }>('/documents/upload', { method: 'POST', body: form, signal })
          if (signal.aborted) return
          if (!result || result.status === 'failed') {
            errors.push(`「${file.name}」已保存，正文索引失败。${result?.reason || '请检查文件后重新索引。'}`)
            continue
          }
          firstImportedId ??= result.id
          imported += 1
          if (result.status === 'no_text') withoutText += 1
        } catch (error) {
          if (signal.aborted) return
          errors.push(`「${file.name}」上传失败。${(error as Error).message}`)
        }
      }
      if (firstImportedId) setSelectedId(firstImportedId)
      setActionErrors(errors)
      if (files.length === 1 && imported) {
        setNotice(withoutText ? 'PDF 已导入，可直接阅读。此文件没有可提取文字。' : 'PDF 已导入，正在整理研报字典。')
      } else if (imported) {
        setNotice(`已导入 ${imported} / ${files.length} 份 PDF。${withoutText ? `其中 ${withoutText} 份没有可提取文字。` : ''}`)
      }
    })
  }
  function setPage(number: number) {
    if (!selected) return
    setPositions(current => ({ ...current, [selected.id]: Math.max(1, Math.min(selected.pages, number)) }))
  }
  function select(id: string, number?: number, trigger?: HTMLButtonElement) {
    rememberCatalog(trigger)
    setSelectedId(id)
    if (number) setPositions(current => ({ ...current, [id]: number }))
    setMobileView('reader')
  }
  function commitPage() {
    const next = Math.max(1, Math.min(selected?.pages || 1, Math.floor(Number(pageInput)) || 1))
    setPage(next); setPageInput(String(next))
  }
  return <StockText><div className="report-reading-workspace library-reading-workspace" data-mobile-view={mobileView}>
    {notice && <div className="library-feedback workspace-feedback workspace-feedback-success" role="status">{notice}<button className="icon-button workspace-button" aria-label="关闭研报提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
    {!!actionErrors.length && <div className="library-error workspace-error" role="alert">
      {actionErrors.length === 1 ? actionErrors[0] : <ul className="report-upload-errors" tabIndex={0}>
        {actionErrors.map((message, index) => <li key={index}>{message}</li>)}
      </ul>}
      <button className="icon-button workspace-button" aria-label="关闭研报错误" onClick={() => setActionErrors([])}><X size={14} /></button>
    </div>}
    <nav className="library-mobile-switch" aria-label="研报列表与阅读切换"><button type="button" aria-pressed={mobileView === 'catalog'} onClick={() => setMobileView('catalog')} className="workspace-button">研报列表</button><button type="button" aria-pressed={mobileView === 'reader'} disabled={!selected} onClick={() => setMobileView('reader')} className="workspace-button">阅读研报</button></nav>
    <div className="report-reading-layout">
      <aside className="report-catalog library-catalog-pane" ref={catalog} aria-label="研报列表">
        <div className="report-catalog-heading library-catalog-heading"><div className="library-catalog-title"><strong>本地研报</strong><span>{filteredDocs.length} / {docs.length} 份</span></div><LibraryManagementMenu context={'report:' + selectedId} busy={busy}>{close => <>
          <button type="button" role="menuitem" className="workspace-button" onClick={() => { close(); uploadInput.current?.click() }}><Upload size={14} />批量上传 PDF</button>
          <button type="button" role="menuitem" className="workspace-button" onClick={() => {
            close()
            void action('正在索引…', async signal => {
              const result = await api<{ imported: number; failed: number }>('/documents/import-local', { method: 'POST', signal })
              if (!signal.aborted) setNotice('新增 ' + result.imported + ' 份研报' + (result.failed ? '，' + result.failed + ' 份未能读取。' : '。'))
            })
          }}><RefreshCw size={14} />索引本地研报</button>
          <button type="button" role="menuitem" className="workspace-button" disabled={loading} onClick={() => { close(); setRefresh(value => value + 1) }}><RefreshCw size={14} />刷新资料列表</button>
        </>}</LibraryManagementMenu>{pending > 0 && <small>{pending} 份整理中</small>}</div>
        <input ref={uploadInput} type="file" accept=".pdf,application/pdf" multiple disabled={!!busy} aria-label="上传研报 PDF" className="library-hidden-upload" onChange={event => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void upload(files)
        }} />
        <form onSubmit={event => { event.preventDefault(); retrySearch() }} className="library-search report-search workspace-form workspace-field-shell"><Search size={16} /><input aria-label="搜索研报" placeholder="标题、代码、分析师或正文" value={query} onChange={event => changeQuery(event.target.value)} className="workspace-field" />{query && <button type="button" className="icon-button workspace-button" aria-label="清除研报搜索" onClick={() => changeQuery('')}><X size={14} /></button>}<button className="text-button workspace-button" aria-label="搜索" type="submit" disabled={searching}>{searching ? '检索中…' : '搜索'}</button></form>
        <div className="segmented compact-segment" role="group" aria-label="研报搜索方式"><button type="button" className={["workspace-button", searchMode === 'smart' ? 'selected' : ''].filter(Boolean).join(' ')} aria-pressed={searchMode === 'smart'} onClick={() => changeSearchMode('smart')}>扩展搜索</button><button type="button" className={["workspace-button", searchMode === 'exact' ? 'selected' : ''].filter(Boolean).join(' ')} aria-pressed={searchMode === 'exact'} onClick={() => changeSearchMode('exact')}>精确匹配</button></div>
        {normalizedQuery && (searchInfo?.coverage_note || !!searchInfo?.expanded_terms?.length) && <p className="workbench-help">{searchInfo?.coverage_note}{!!searchInfo?.expanded_terms?.length && <span> 相关词：{searchInfo.expanded_terms.join('、')}</span>}</p>}
        <div className="library-catalog-rows">
        {loadError && <div className="library-error workspace-error" role="alert">{loadError}<button className="text-button workspace-button" onClick={() => setRefresh(value => value + 1)}>重新加载研报</button></div>}
        {searchError && <div className="library-error workspace-error" role="alert">正文检索失败，当前仅显示字典匹配。<button className="text-button workspace-button" onClick={retrySearch}>重试搜索</button></div>}
        {filteredDocs.map(item => {
          const documentHits = hits.filter(hit => hit.document_id === item.id)
          const firstHit = documentHits[0]
          return <button key={item.id} data-stock-ignore aria-current={selectedId === item.id ? 'true' : undefined} className={["workspace-button", selectedId === item.id ? 'selected' : ''].filter(Boolean).join(' ')} onClick={event => select(item.id, firstHit?.page_number, event.currentTarget)}>
            <strong>{item.title}</strong><span className="report-security">{item.metadata?.fields?.stock_name?.value || item.stock_code || '行业研究'}{item.metadata?.fields?.stock_name && item.stock_code && <small>{item.stock_code}</small>}</span><small>{item.metadata?.fields?.broker?.value || '券商待识别'} · {item.publication_date ?? '日期待识别'} · {item.pages} 页</small>{firstHit && <><span className="report-hit-badge workspace-status">正文命中 {documentHits.length} 页 · 第 {firstHit.page_number} 页</span><span className="report-result-snippet">{firstHit.snippet}</span>{!!firstHit.matched_terms?.length && <small>命中词：{firstHit.matched_terms.join('、')}</small>}</>}
          </button>
        })}
        {normalizedQuery && searchInfo && !!hits.length && <p className="workbench-help">已显示 {hits.length} / {searchInfo.total ?? hits.length} 处原文命中</p>}
        {moreError && <div className="library-error workspace-error" role="alert">更多结果加载失败：{moreError}</div>}
        {nextOffset !== null && <button type="button" className="text-button workspace-button" disabled={searching || loadingMore} onClick={() => void loadMore()}>{loadingMore ? '正在加载更多命中…' : moreError ? '重试加载更多' : '加载更多命中'}</button>}
        {(loading || searching) && <LoadingState compact label={loading ? '正在加载研报…' : '正在检索正文…'} />}
        {!loading && !searching && !filteredDocs.length && !loadError && <EmptyState compact title={docs.length ? '没有找到相关研报。' : '暂无研报。'} description={docs.length ? '试试公司名称、证券代码，或缩短搜索关键词。' : '上传 PDF 或索引本地研报后，即可在这里阅读。'} actions={query && <button className="secondary-button workspace-button" onClick={() => changeQuery('')}>查看全部研报</button>} />}
        </div>
      </aside>
      <section className="report-pdf-reader library-reader-pane" ref={reader} aria-label="研报阅读">
        {selected ? <>
          <div className="report-reader-heading"><div><button className="text-button reader-back workspace-button" onClick={() => setMobileView('catalog')}><ArrowLeft size={14} />研报列表</button><h2>{selected.title}</h2></div>{!mobile && <a className="quiet-button workspace-button" href={pdfUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={14} />在浏览器中打开</a>}</div>
          {outsideResults && !searching && <div className="reader-context-note workspace-feedback workspace-feedback-info">
            <span>当前研报不在搜索结果中。</span> <button type="button" data-stock-ignore className="text-button workspace-button" onClick={() => changeQuery('')}>
              清除搜索并选用「{selected.metadata?.fields?.stock_name?.value || selected.stock_code || selected.title}」第 {page} 页
            </button>
          </div>}
          <div className="report-reader-summary">
          <div className="report-reading-meta"><span>{selected.metadata?.fields?.stock_name?.value} {selected.stock_code}</span><span>{selected.metadata?.fields?.broker?.value || '券商待识别'}</span><span>{selected.publication_date ?? '日期待识别'}</span></div>
          <details key={selected.id} className="report-info-details"><summary>{selected.metadata_status === 'failed' ? '研报信息 · 待核对' : '研报信息'}</summary>
          {mobile && <a className="quiet-button workspace-button" href={pdfUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={14} />在浏览器中打开原文</a>}
          {selected.metadata_status === 'failed' && <div className="library-error workspace-error">{selected.metadata_error?.replace(/研报字典字段 (\w+) 的第 (\d+) 页证据无法在原文核对/, (_, field: string, number: string) => `第 ${number} 页未能核实「${fieldLabels[field] || '研报信息'}」。`) || '研报信息待核对。'} <ModelModeSwitch value={modelMode} disabled={!!busy} onChange={setModelMode} /> <button className="text-button workspace-button" disabled={!!busy} onClick={() => action('正在整理…', async signal => { await api('/documents/catalog?retry_failed=true&model_mode=' + modelMode, { method: 'POST', signal }) })}>重新整理</button></div>}
          <dl className="report-dictionary">{[
            ['代码', selected.stock_code], ['股票名称', selected.metadata?.fields?.stock_name?.value],
            ['标题', selected.metadata?.fields?.title?.value ?? selected.title], ['分析师', selected.metadata?.fields?.analysts?.value],
            ['券商名称', selected.metadata?.fields?.broker?.value], ['主题', selected.metadata?.fields?.theme?.value],
            ['主要观点', selected.metadata?.fields?.main_points?.value], ['发布日期', selected.publication_date],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
          </details>
          </div>
          {selected.parse_status === 'indexed' && ['queued', 'running'].includes(selected.metadata_status) && <p className="workbench-help">正在整理研报字典。</p>}
          {selected.parse_status === 'no_text' && <p className="workbench-help">此 PDF 没有可提取文字，字典信息暂缺。</p>}
          {selectingFor && selected.parse_status !== 'indexed' && <p className="workbench-help">可以阅读原 PDF。页级正文索引完成后即可引用此页。</p>}
          {!!selectedHits.length && <details className="report-search-hits" open={!!normalizedQuery && !mobile}><summary>正文命中 {selectedHits.length} 页</summary>{selectedHits.map(hit => <button key={hit.page_number} onClick={() => setPage(hit.page_number)} className="workspace-button"><strong>第 {hit.page_number} 页</strong><span>{hit.snippet}</span>{!!hit.matched_terms?.length && <small>命中词：{hit.matched_terms.join('、')}</small>}</button>)}</details>}
          <PdfReader key={selected.id} compactTools={mobile} url={'/api/v1/documents/' + selected.id + '/pdf'} page={page} onPageChange={setPage}
            pageControls={<label className="pdf-page-jump workspace-field-label"><input aria-label="研报页码" type="number" min={1} max={selected.pages} value={pageInput} onBlur={commitPage} onKeyDown={event => { if (event.key === 'Enter') commitPage() }} onChange={event => { setPageInput(event.target.value); const next = Number(event.target.value); if (Number.isInteger(next) && next >= 1 && next <= selected.pages) setPage(next) }} className="workspace-field" /><span>/ {selected.pages}</span></label>}
            actions={onDescribe || onDefineCondition ? <LibraryReadingActions disabled={!canCite}
              researchLabel={selectingFor === 'screening' ? '将此页带回选股' : selectingFor === 'research' ? '用此页继续研究' : undefined}
              screeningLabel={selectingFor ? '带此页去选股' : undefined} context={`当前第 ${page} 页`} onResearch={onDescribe ? () => onDescribe({ source_document_id: selected.id, source_page: page, title: selected.title }) : undefined} onScreening={onDefineCondition ? () => onDefineCondition({ source_document_id: selected.id, source_page: page, title: selected.title }) : undefined} /> : undefined} />
        </> : loading ? <LoadingState compact label="正在加载…" /> : <EmptyState title="未选择研报" description="从左侧列表选择一份研报，阅读 PDF 原文并核对研究依据。" />}
      </section>
    </div>
  </div></StockText>
}
