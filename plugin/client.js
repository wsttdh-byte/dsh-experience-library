window.__ModuleLoader__.load({
  id: 'dsh-experience-library',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ID = 'dsh-experience-library'
    const KIND = 'experience-library'
    const BASE = 'http://127.0.0.1:47821'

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
      row: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: C.muted, lineHeight: 1.6 },
      card: { padding: '8px 10px', border: '1px solid ' + C.border, borderRadius: 9, background: C.layer, marginBottom: 8 },
      title: { fontSize: 12.5, fontWeight: 600, color: C.text },
      link: { cursor: 'pointer', color: C.brand, fontSize: 11.5, whiteSpace: 'nowrap' },
      item: { cursor: 'pointer', padding: '3px 4px', borderRadius: 6, fontSize: 11.5, color: C.muted, lineHeight: 1.5 },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
    }

    const ICON = { search: '🔍', get: '📖', record: '✏️' }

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

    function useJson(url, interval) {
      const [data, setData] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        const load = () => {
          fetch(url).then((r) => r.json()).then((d) => { if (alive) setData(d) }).catch(() => {})
        }
        load()
        const t = setInterval(load, interval)
        return () => { alive = false; clearInterval(t) }
      }, [url, interval])
      return data
    }

    function chip(label, value, tone) {
      return h('span', {
        key: label + String(value),
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '1px 7px', borderRadius: 999,
          background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.12))',
          color: tone || C.muted, fontSize: 11.5, whiteSpace: 'nowrap',
        },
      }, h('span', { style: { opacity: 0.7 } }, label), h('b', { style: { fontWeight: 600 } }, String(value)))
    }

    // 近 7 天迷你柱：高度按当天调用量，沉淀数用另一色叠加
    function Trend(props) {
      const days = (props && props.days) || []
      if (!days.length) return null
      const max = Math.max.apply(null, days.map((d) => Number(d.calls) || 0)) || 1
      return h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: 3, height: 26, margin: '2px 0 4px' } },
        days.map((d) => {
          const hgt = 3 + Math.round(19 * ((Number(d.calls) || 0) / max))
          return h('div', {
            key: d.date,
            title: `${d.date}：使用 ${d.calls} 次，沉淀 ${d.records} 条`,
            style: {
              width: 13, height: hgt, borderRadius: 3,
              background: Number(d.records) > 0 ? C.success : C.strongBorder,
              opacity: Number(d.calls) > 0 ? 0.95 : 0.35,
            },
          })
        }))
    }

    function EntryDetail(props) {
      const id = props.id
      const [data, setData] = React.useState(null)
      const [state, setState] = React.useState('loading')
      React.useEffect(() => {
        let alive = true
        setState('loading')
        fetch(`${BASE}/entry?id=${encodeURIComponent(id)}`)
          .then((r) => r.json())
          .then((d) => { if (!alive) return; setData(d); setState(d && d.found ? 'ok' : 'miss') })
          .catch(() => { if (alive) setState('error') })
        return () => { alive = false }
      }, [id])
      const body = state === 'loading' ? '读取中…'
        : state === 'ok' ? String((data && data.content) || '').slice(0, 2400)
        : state === 'miss' ? '本地与云端缓存都没有这条经验。'
        : '读取失败（服务未连接）。'
      return h('div', { style: { ...S.card, borderColor: C.strongBorder } }, [
        h('div', { key: 'h', style: { ...S.row, justifyContent: 'space-between', marginBottom: 4 } }, [
          h('span', { key: 't', style: S.title }, (data && data.title) || id),
          h('span', { key: 'x', style: S.link, onClick: props.onClose }, '关闭 ✕'),
        ]),
        state === 'ok'
          ? h('div', { key: 'meta', style: { ...S.row, fontSize: 11, marginBottom: 4 } }, [
            data.category ? chip('类目', data.category) : null,
            data.evidence ? chip('证据', data.evidence) : null,
            data.cloud ? chip('来源', '云端') : null,
          ])
          : null,
        h('pre', {
          key: 'b',
          style: {
            margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            fontSize: 11.5, lineHeight: 1.6, color: C.muted, maxHeight: 260, overflowY: 'auto',
            background: C.layer2, borderRadius: 7, padding: '6px 8px',
          },
        }, body),
      ])
    }

    function useDetail() {
      const [pick, setPick] = React.useState('')
      const node = pick ? h(EntryDetail, { key: pick, id: pick, onClose: () => setPick('') }) : null
      return [pick, setPick, node]
    }

    function StatusCard(props) {
      const s = props.data
      const lib = (s && s.library) || {}
      const emb = (s && s.embedding) || {}
      const today = (s && s.today) || {}
      const total = (s && s.total) || {}
      const tone = emb.ready ? C.success : C.warn
      return h('div', { style: S.card }, [
        h('div', { key: 'r1', style: { ...S.row, marginBottom: 4 } }, [
          h('span', { key: 't', style: S.title }, '经验库'),
          chip('有效', lib.active || 0),
          chip('已精修', lib.refined || 0),
          chip('类目', lib.categories || 0),
          chip('缺口', lib.gaps || 0, (lib.gaps || 0) > 0 ? C.warn : C.muted),
        ]),
        h('div', { key: 'r2', style: { ...S.row, marginBottom: 2 } }, [
          h('span', { key: 'e', style: { color: tone, fontSize: 11 } }, '检索：' + (emb.label || '未知')),
        ]),
        h('div', { key: 'r3', style: S.row }, [
          chip('今日用', today.calls || 0),
          chip('今日沉淀', today.records || 0),
          chip('累计用', total.calls || 0),
          chip('累计沉淀', total.records || 0),
        ]),
        h('div', { key: 'r4', style: { ...S.row, fontSize: 10.5, opacity: 0.75 } }, '近 7 天使用（绿=当天有沉淀）'),
        h(Trend, { key: 'tr', days: s && s.days }),
        h('div', { key: 'r5', style: { ...S.row, fontSize: 10.5, opacity: 0.75, marginTop: 2 } }, [
          '上次同步 ' + ago(s && s.sync && s.sync.lastPullAt) + ' · 云端新增 ' + (((s && s.sync) || {}).cloudAdded || 0) + ' 条',
          (s && s.version) ? h('span', { key: 'v', style: { marginLeft: 'auto', opacity: 0.9 } }, 'v' + s.version) : null,
        ]),
      ])
    }

    // 有新版本才出现；点「升级」→ 二次确认 → POST /upgrade（装完提示重启）
    function UpdateCard() {
      const [info, setInfo] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [result, setResult] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        fetch(`${BASE}/update?nocache=1`).then((r) => r.json()).then((d) => { if (alive) setInfo(d) }).catch(() => {})
        return () => { alive = false }
      }, [])
      if (!info || !info.behind) return null
      const start = () => {
        if (busy) return
        const yes = window.confirm(
          `升级到 v${info.latest}？\n\n` +
          '会下载新版本并安装到当前 DSH 配置。\n' +
          '装完需要重启 DSH 才会生效；你的经验库数据和需求板不会被改动。',
        )
        if (!yes) return
        setBusy(true)
        setResult(null)
        fetch(`${BASE}/upgrade`, { method: 'POST' })
          .then((r) => r.json())
          .then((d) => { setResult(d); setBusy(false) })
          .catch((e) => { setResult({ ok: false, error: String(e) }); setBusy(false) })
      }
      return h('div', { style: { ...S.card, borderColor: C.brand } }, [
        h('div', { key: 'h', style: { ...S.row, justifyContent: 'space-between' } }, [
          h('span', { key: 't', style: { ...S.title, color: C.brand } }, `有新版本 v${info.latest}`),
          h('button', {
            key: 'b',
            type: 'button',
            onClick: start,
            disabled: busy,
            style: {
              height: 24, padding: '0 10px', borderRadius: 6,
              border: '1px solid ' + C.brand, background: busy ? C.layer2 : C.brand,
              color: busy ? C.muted : '#fff', fontSize: 11.5, cursor: busy ? 'default' : 'pointer',
            },
          }, busy ? '升级中…' : '升级'),
        ]),
        result
          ? h('div', { key: 'r', style: { fontSize: 11, marginTop: 4, lineHeight: 1.6, color: result.ok ? C.success : C.error } },
            result.ok
              ? `已装好 v${result.version}，重启 DSH 后生效。`
              : `没成功：${result.error || '未知原因'}`)
          : null,
      ])
    }

    function SearchCard(props) {
      const [q, setQ] = React.useState('')
      const [res, setRes] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      React.useEffect(() => {
        const term = q.trim()
        if (!term) { setRes(null); setBusy(false); return }
        let alive = true
        setBusy(true)
        const t = setTimeout(() => {
          fetch(`${BASE}/search?q=${encodeURIComponent(term)}&limit=6`)
            .then((r) => r.json())
            .then((d) => { if (alive) { setRes(d); setBusy(false) } })
            .catch(() => { if (alive) { setRes({ matches: [] }); setBusy(false) } })
        }, 260)
        return () => { alive = false; clearTimeout(t) }
      }, [q])
      const matches = (res && res.matches) || []
      return h('div', { style: S.card }, [
        h('input', {
          key: 'q',
          value: q,
          placeholder: '搜经验库（动作 + 对象 + 症状）',
          onChange: (e) => setQ(e.target.value),
          style: {
            width: '100%', boxSizing: 'border-box', height: 28, padding: '0 8px',
            border: '1px solid ' + C.border, borderRadius: 7,
            background: C.layer2, color: C.text, fontSize: 11.5, outline: 'none',
          },
        }),
        q.trim()
          ? h('div', { key: 'l', style: { marginTop: 5, maxHeight: 190, overflowY: 'auto' } },
            busy && !matches.length
              ? h('div', { style: { fontSize: 11.5, color: C.muted } }, '检索中…')
              : matches.length
                ? matches.map((m) => h('div', {
                  key: m.id,
                  style: S.item,
                  title: m.snippet || m.title,
                  onClick: () => props.onPick(m.id),
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.layer2 },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent' },
                }, `${m.id} · ${m.title}${m.category ? '（' + m.category + '）' : ''}`))
                : h('div', { style: { fontSize: 11.5, color: C.muted } }, '没有命中：换个词，或让模型记一条缺口。'))
          : null,
      ])
    }

    function UsageCard(props) {
      const s = props.data
      const recent = (s && s.recent) || []
      const [open, setOpen] = React.useState(false)
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: { ...S.row, justifyContent: 'space-between' } }, [
          h('span', { key: 't', style: S.title }, '最近使用记录'),
          h('span', { key: 'm', style: S.link, onClick: () => setOpen(!open) }, open ? '收起 ▲' : `展开最近 ${recent.length} 条 ▼`),
        ]),
        open
          ? h('div', { key: 'l', style: { marginTop: 4, maxHeight: 200, overflowY: 'auto' } },
            recent.length
              ? recent.map((r, i) => h('div', {
                key: i,
                style: S.item,
                title: '点击查看这条经验的内容',
                onClick: () => props.onPick(r.id),
                onMouseEnter: (e) => { e.currentTarget.style.background = C.layer2 },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent' },
              }, h('span', { style: S.mono }, `${String(r.time || '').slice(11, 19)} `), `${ICON[r.tool] || '·'} ${r.title || r.id}`))
              : h('div', { style: { fontSize: 11.5, color: C.muted } }, '本次还没调用过经验库。'))
          : null,
      ])
    }

    function RequirementsCard(props) {
      const s = props.data
      const [openDomain, setOpenDomain] = React.useState('')
      const [expanded, setExpanded] = React.useState(false)
      const domains = (s && s.domains) || []
      const total = (s && s.total) || 0
      const fixed = domains.reduce((a, d) => a + (d.fixed || 0), 0)
      return h('div', { style: S.card }, [
        h('div', { key: 'h', style: { ...S.row, justifyContent: 'space-between' } }, [
          h('span', { key: 't', style: S.title }, '需求板'),
          h('span', { key: 'm', style: S.link, onClick: () => { setExpanded(!expanded); setOpenDomain('') } }, expanded ? '收起 ▲' : '展开 ▼'),
        ]),
        h('div', { key: 'c', style: { ...S.row, marginTop: 4 } }, [chip('总数', total), chip('领域', domains.length), chip('固定', fixed + '📌')]),
        expanded
          ? h('div', { key: 'b', style: { marginTop: 5, maxHeight: 240, overflowY: 'auto' } },
            domains.map((d) => h('div', { key: d.id }, [
              h('div', {
                key: 'dh',
                style: { ...S.item, cursor: 'pointer' },
                onClick: () => setOpenDomain(openDomain === d.id ? '' : d.id),
              }, `${openDomain === d.id ? '▾' : '▸'} ${d.name}（${d.count}）`),
              openDomain === d.id
                ? h('div', { key: 'di', style: { paddingLeft: 12 } },
                  (d.items || []).map((it) => h('div', {
                    key: it.id,
                    style: { fontSize: 11, lineHeight: 1.55, opacity: it.status && it.status.indexOf('已落') === 0 ? 0.6 : 1 },
                  }, `${it.fixed ? '📌' : '·'} [${it.priority}] ${it.title}${it.status ? '（' + it.status + '）' : ''}`)))
                : null,
            ])))
          : null,
      ])
    }

    function Body() {
      const usage = useJson(`${BASE}/usage`, 5000)
      const reqs = useJson(`${BASE}/requirements`, 15000)
      const [pick, setPick, detailNode] = useDetail()
      return h('div', { style: { padding: '8px 8px 18px', color: C.text } }, [
        detailNode || h('div', { key: 'gap', style: { height: 0 } }),
        h(UpdateCard, { key: 'up' }),
        h(StatusCard, { key: 's', data: usage }),
        h(SearchCard, { key: 'q', onPick: setPick }),
        h(UsageCard, { key: 'u', data: usage, onPick: setPick }),
        h(RequirementsCard, { key: 'r', data: reqs }),
      ])
    }

    // 输入框左侧一键入口：不用去右侧栏「+」菜单里找标签
    function OpenButton(props) {
      const [hover, setHover] = React.useState(false)
      return h('button', {
        type: 'button',
        title: '打开经验库面板（统计 / 使用记录 / 需求板）',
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
            title: () => '经验库面板',
            description: () => '有效/精修/缺口、7 天趋势、使用记录（可点开看全文）、经验检索、需求板',
            icon: BookIcon,
          }],
        }), 'experience-library: right-sidebar tab type')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: ID,
        }, Body)), 'experience-library: right-sidebar body')

        ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'experience-library-open',
          order: 9,
          inject: () => ({ open: () => { ctx.sidebarRight.openTab(KIND) } }),
        }, OpenButton)), 'experience-library: composer shortcut')

        // 输入框下方常驻卡片保留（需求板固定需求：侧边栏常驻卡片）
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'experience-usage',
          order: 20,
        }, function DockUsage() {
          const s = useJson(`${BASE}/usage`, 5000)
          const today = (s && s.today) || {}
          const total = (s && s.total) || {}
          const lib = (s && s.library) || {}
          return h('div', { style: S.row }, [
            h('span', { key: 't', style: { fontWeight: 600 } }, '经验库'),
            chip('有效', lib.active || 0),
            chip('今日用', today.calls || 0),
            chip('今日沉淀', today.records || 0),
            chip('累计用', total.calls || 0),
          ])
        }))

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'requirement-board',
          order: 21,
        }, function DockRequirements() {
          const s = useJson(`${BASE}/requirements`, 15000)
          const domains = (s && s.domains) || []
          const fixed = domains.reduce((a, d) => a + (d.fixed || 0), 0)
          return h('div', { style: S.row }, [
            h('span', { key: 't', style: { fontWeight: 600 } }, '需求板'),
            chip('总数', (s && s.total) || 0),
            chip('领域', domains.length),
            chip('固定', fixed + '📌'),
          ])
        }))
      },
    }
  },
})
