window.__ModuleLoader__.load({
  id: 'dsh-experience-library',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ID = 'dsh-experience-library'
    const KIND = 'experience-library'
    const BASE = 'http://127.0.0.1:47821'
    const PANEL_WIDTH = 340

    const C = {
      text: 'var(--dsw-alias-label-primary)',
      muted: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      strongBorder: 'var(--dsw-alias-border-l2)',
      layer: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      brand: 'var(--dsw-alias-brand-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
    }

    const S = {
      wrap: { width: PANEL_WIDTH, maxWidth: '100%', padding: '10px 10px 20px', boxSizing: 'border-box', color: C.text },
      card: { padding: '10px 12px', border: '1px solid ' + C.border, borderRadius: 10, background: C.layer, marginBottom: 10 },
      head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
      title: { fontSize: 13, fontWeight: 600 },
      muted: { fontSize: 11, color: C.muted },
      link: { cursor: 'pointer', color: C.brand, fontSize: 11.5, whiteSpace: 'nowrap' },
    }

    const ICON = { search: '🔍', get: '📖', record: '✏️' }

    function useJson(url, interval) {
      const [data, setData] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        const load = () => {
          fetch(url, { cache: 'no-store' })
            .then((r) => r.json())
            .then((d) => { if (alive) setData(d) })
            .catch(() => {})
        }
        load()
        const t = setInterval(load, interval)
        return () => { alive = false; clearInterval(t) }
      }, [url, interval])
      return data
    }

    function ago(iso) {
      if (!iso) return '还没同步过'
      const t = Date.parse(iso)
      if (!t) return '还没同步过'
      const sec = Math.max(0, Math.round((Date.now() - t) / 1000))
      if (sec < 90) return '刚刚'
      const min = Math.round(sec / 60)
      if (min < 60) return min + ' 分钟前'
      const hr = Math.round(min / 60)
      if (hr < 24) return hr + ' 小时前'
      return Math.round(hr / 24) + ' 天前'
    }

    // 顶部四个指标：已验证 / 有效 / 新增 / 缺口
    function Metric(props) {
      return h('div', {
        style: {
          flex: 1, minWidth: 0, padding: '8px 6px', borderRadius: 8,
          background: C.layer2, textAlign: 'center',
        },
      }, [
        h('div', { key: 'v', style: { fontSize: 17, fontWeight: 700, color: props.tone || C.text, lineHeight: 1.2 } }, String(props.value)),
        h('div', { key: 'l', style: { fontSize: 10.5, color: C.muted, marginTop: 2 } }, props.label),
      ])
    }

    // 近 7 天柱状图：悬停显示当天明细
    function Trend(props) {
      const days = props.days || []
      const [hover, setHover] = React.useState(-1)
      if (!days.length) return null
      const max = Math.max.apply(null, days.map((d) => Number(d.calls) || 0)) || 1
      const cur = hover >= 0 ? days[hover] : null
      return h('div', { style: { marginTop: 10 } }, [
        h('div', {
          key: 'bars',
          style: { display: 'flex', alignItems: 'flex-end', gap: 4, height: 44 },
        }, days.map((d, i) => {
          const v = Number(d.calls) || 0
          const hgt = 4 + Math.round(34 * (v / max))
          const has = Number(d.records) > 0
          return h('div', {
            key: d.date,
            onMouseEnter: () => setHover(i),
            onMouseLeave: () => setHover(-1),
            title: `${d.date}：使用 ${v} 次，沉淀 ${d.records} 条`,
            style: {
              flex: 1, height: hgt, borderRadius: 4,
              background: has ? C.success : C.strongBorder,
              opacity: hover === -1 || hover === i ? (v ? 0.95 : 0.35) : 0.35,
              transition: 'opacity .15s, height .15s',
              cursor: 'default',
            },
          })
        })),
        h('div', { key: 'tip', style: { ...S.muted, marginTop: 6, height: 15 } },
          cur ? `${cur.date} · 使用 ${cur.calls} 次 · 沉淀 ${cur.records} 条` : '近 7 天（绿=当天有沉淀，指到柱子上看明细）'),
      ])
    }

    function LibraryCard(props) {
      const u = props.data
      const lib = (u && u.library) || {}
      const today = (u && u.today) || {}
      const emb = (u && u.embedding) || {}
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: S.head }, [
          h('span', { key: 't', style: S.title }, '经验库'),
          h('span', { key: 'v', style: S.muted }, (u && u.version ? 'v' + u.version : '')),
        ]),
        h('div', { key: 'm', style: { display: 'flex', gap: 6 } }, [
          h(Metric, { key: 'v', label: '已验证', value: lib.verified || 0, tone: C.success }),
          h(Metric, { key: 'a', label: '有效', value: lib.active || 0 }),
          h(Metric, { key: 'n', label: '新增', value: today.records || 0, tone: C.brand }),
          h(Metric, { key: 'g', label: '缺口', value: lib.gaps || 0, tone: (lib.gaps || 0) > 0 ? C.warn : C.text }),
        ]),
        h(Trend, { key: 'tr', days: (u && u.days) || [] }),
        h('div', { key: 'f1', style: { ...S.muted, marginTop: 6, lineHeight: 1.6 } }, emb.label || '检索模式未知'),
        h('div', { key: 'f2', style: { ...S.muted, marginTop: 2, lineHeight: 1.6 } }, `上次同步 ${ago(u && u.sync && u.sync.lastPullAt)}`),
      ])
    }

    // 一句话总结：优先短标题；取第一句，超长截断
    function short(s, n) {
      let t = String(s || '').replace(/\s+/g, ' ').trim()
      const m = t.match(/^[^。；;！!？?]{1,60}/)
      if (m) t = m[0]
      t = t.replace(/[，,、]$/, '')
      return t.length > n ? t.slice(0, n) + '…' : t
    }

    // 需求板：一条需求一个节点；历史里被淘汰的写法划掉，新写法缩进一行
    function ReqLine(props) {
      const it = props.it
      const hist = Array.isArray(it.history) ? it.history : []
      const oldOnes = hist.length > 1 ? hist.slice(0, -1) : []
      const cur = short(it.title || it.text, 34)
      const detail = String(it.text || it.title || '')
      // 只有"被新写法替换"的历史版本才划线；已完成/已取消只是变灰，不划掉
      const finished = /已落|已完成/.test(it.status || '')
      const cancelled = /已取消/.test(it.status || '')
      return h('div', { style: { padding: '5px 0', borderTop: props.first ? 'none' : '1px dashed ' + C.border } }, [
        ...oldOnes.map((x, i) => h('div', {
          key: 'o' + i,
          title: String(x.text || ''),
          style: { fontSize: 11.5, color: C.muted, textDecoration: 'line-through', opacity: 0.65, lineHeight: 1.7 },
        }, '→ ' + short(x.text, 30))),
        h('div', {
          key: 'c',
          title: detail,
          style: {
            fontSize: 12.5, lineHeight: 1.7,
            paddingLeft: oldOnes.length ? 14 : 0,
            color: finished ? C.muted : C.text,
            // 已取消 = 不做了，直接划掉；已完成只是变灰
            textDecoration: cancelled ? 'line-through' : 'none',
            opacity: cancelled ? 0.7 : 1,
          },
        }, '→ ' + cur + (it.fixed ? ' 📌' : '')),
      ])
    }

    function RequirementsCard(props) {
      const s = props.data
      const all = props.all
      const domains = ((s && s.domains) || []).filter((d) => d.count > 0)
      const [open, setOpen] = React.useState('')
      const total = (s && s.total) || 0
      const legacy = Math.max(0, ((all && all.total) || 0) - total)
      const fixed = domains.reduce((a, d) => a + (d.fixed || 0), 0)
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: S.head }, [
          h('span', { key: 't', style: S.title }, '需求板'),
          h('span', { key: 'c', style: S.muted }, `${total} 条 · ${domains.length} 域${fixed ? ' · 📌' + fixed : ''}`),
        ]),
        h('div', { key: 'b', style: { display: total ? 'block' : 'none' } },
          domains.map((d) => h('div', { key: d.id, style: { marginBottom: 4 } }, [
            h('div', {
              key: 'dh',
              onClick: () => setOpen(open === d.id ? '' : d.id),
              style: { cursor: 'pointer', fontSize: 11.5, color: C.brand, padding: '3px 0', userSelect: 'none' },
            }, `${open === d.id ? '▾' : '▸'} ${d.name}（${d.count}）`),
            open === d.id ? h('div', { key: 'di' },
              (d.items || []).map((it, i) => h(ReqLine, { key: it.id, it, first: i === 0 }))) : null,
          ]))),
        !total ? h('div', { key: 'e', style: { ...S.muted, padding: '10px 0' } },
          '这个对话还没有登记需求。') : null,
        legacy > 0 ? h('div', { key: 'lg', style: { ...S.muted, marginTop: 6, lineHeight: 1.6 } },
          `另有 ${legacy} 条历史需求没有对话归属（早期版本记录），不再混入本对话。`) : null,
      ])
    }

    function UsageCard(props) {
      const s = props.data
      const recent = (s && s.recent) || []
      const today = (s && s.today) || {}
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: S.head }, [
          h('span', { key: 't', style: S.title }, '最近使用记录'),
          h('span', { key: 'c', style: S.muted }, `本对话 ${today.calls || 0} 次`),
        ]),
        recent.length
          ? h('div', { key: 'l' }, recent.map((r, i) => h('div', {
            key: i,
            style: { fontSize: 11.5, color: C.muted, lineHeight: 1.8, borderTop: i ? '1px dashed ' + C.border : 'none', padding: '3px 0' },
          }, `${ICON[r.tool] || '·'} ${String(r.time || '').slice(11, 19)}  ${(r.title || r.id || '').slice(0, 42)}`)))
          : h('div', { key: 'e', style: S.muted }, '本对话还没用过经验库。'),
      ])
    }

    /**
     * 使用记录刷新策略：不按固定秒数刷界面。
     * 每 2.5 秒只探一次"文件有没有变"（几字节的 brief），
     * 变了先挂起，等这一轮回复结束（idle）再拉一次完整记录。
     */
    function useUsage(sid, idle) {
      const [data, setData] = React.useState(null)
      const lastKey = React.useRef('')
      const pending = React.useRef(false)
      const idleRef = React.useRef(true)
      idleRef.current = idle
      React.useEffect(() => {
        let alive = true
        const q = sid ? '?session=' + encodeURIComponent(sid) : ''
        const full = () => {
          fetch(BASE + '/usage' + q, { cache: 'no-store' })
            .then((r) => r.json())
            .then((d) => { if (alive) setData(d) })
            .catch(() => {})
        }
        const probe = () => {
          fetch(BASE + '/usage?brief=1', { cache: 'no-store' })
            .then((r) => r.json())
            .then((b) => {
              if (!alive || !b) return
              const key = String(b.size) + ':' + Math.round(b.mtime || 0)
              if (!lastKey.current) { lastKey.current = key; full(); return }
              if (key !== lastKey.current) { lastKey.current = key; pending.current = true }
              if (pending.current && idleRef.current) { pending.current = false; full() }
            })
            .catch(() => {})
        }
        full()
        probe()
        const t = setInterval(probe, 2500)
        return () => { alive = false; clearInterval(t) }
      }, [sid])
      return data
    }

    // 任何渲染异常都在面板内显示原因，而不是让整个右侧栏空白
    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { err: '' }
      }
      static getDerivedStateFromError(e) {
        return { err: String((e && e.message) || e || '未知错误') }
      }
      render() {
        if (this.state.err) {
          return h('div', { style: { padding: 12, fontSize: 12, color: '#dc2626', lineHeight: 1.7 } }, [
            h('div', { key: 't', style: { fontWeight: 600, marginBottom: 6 } }, '经验库面板渲染出错'),
            h('div', { key: 'm', style: { fontFamily: 'ui-monospace, Consolas, monospace', wordBreak: 'break-word' } }, this.state.err),
          ])
        }
        return this.props.children
      }
    }

    function Body(props) {
      const sid = (props && props.sessionId) ? String(props.sessionId) : ''
      const q = sid ? '?session=' + encodeURIComponent(sid) : ''
      // 只依赖"文件有没有变"来决定刷新，不调用不认识的宿主 hook（形状不对会让整块渲染失败）
      const usage = useUsage(sid, true)
      const reqs = useJson(BASE + '/requirements' + q, 10000)
      const reqsAll = useJson(BASE + '/requirements', 30000)
      return h('div', { style: S.wrap }, [
        h(LibraryCard, { key: 'l', data: usage }),
        h(RequirementsCard, { key: 'r', data: reqs, all: reqsAll }),
        h(UsageCard, { key: 'u', data: usage }),
        !sid ? h('div', { key: 'nosid', style: S.muted }, '（未取到会话 id，当前显示全部范围）') : null,
      ])
    }

    function Panel(props) {
      return h(PanelBoundary, null, h(Body, props))
    }

    function OpenButton(props) {
      const [hover, setHover] = React.useState(false)
      return h('button', {
        type: 'button',
        title: '打开经验库面板',
        'aria-label': '打开经验库面板',
        onClick: () => props.open && props.open(),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 5,
          height: 28, padding: '0 9px', border: '1px solid ' + C.border, borderRadius: 7,
          background: hover ? C.layer2 : C.layer, color: C.text,
          fontFamily: 'inherit', fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap',
        },
      }, ['📚', h('span', { key: 'l' }, '经验库')])
    }

    const BookIcon = (props) => h('svg', { width: (props && props.size) || 16, height: (props && props.size) || 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
      h('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16.5H6.5A2.5 2.5 0 0 0 4 22V5.5Z', stroke: 'currentColor', strokeWidth: 1.6 }),
      h('path', { d: 'M4 18.5A2.5 2.5 0 0 1 6.5 16H20', stroke: 'currentColor', strokeWidth: 1.6 }))

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          priority: 'extension',
          title: () => '经验库',
          guide: [{
            id: 'main', order: 41,
            title: () => '经验库',
            description: () => '已验证/有效/新增/缺口、近 7 天趋势、本对话需求板、最近使用记录',
            icon: BookIcon,
          }],
        }), 'experience-library: right-sidebar tab type')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: ID,
        }, Panel)), 'experience-library: right-sidebar body')

        ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'experience-library-open',
          order: 9,
          inject: () => ({ open: () => { ctx.sidebarRight.openTab(KIND) } }),
        }, OpenButton)), 'experience-library: composer shortcut')
      },
    }
  },
})
