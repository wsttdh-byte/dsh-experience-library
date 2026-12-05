window.__ModuleLoader__.load({
  id: 'dsh-experience-library',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const chip = (label, value, extra) => h('span', {
      key: label + value,
      style: {
        display: 'inline-flex', alignItems: 'center', gap: 4,
        padding: '1px 8px', borderRadius: 999,
        background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.12))',
        color: 'var(--dsw-alias-text-secondary, #666)',
        fontSize: 12, whiteSpace: 'nowrap',
      },
    }, h('span', { style: { opacity: 0.7 } }, label), h('b', { style: { fontWeight: 600 } }, String(value)), extra || null)

    const rowStyle = {
      display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
      padding: '2px 4px', fontSize: 12,
      color: 'var(--dsw-alias-text-secondary, #666)',
    }

    const panelStyle = {
      margin: '4px 0 6px', padding: '6px 8px', borderRadius: 8,
      background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.08))',
      fontSize: 12, lineHeight: 1.5, maxHeight: 220, overflowY: 'auto',
    }

    const linkStyle = { cursor: 'pointer', opacity: 0.7, textDecoration: 'underline dotted' }

    function useJson(url, interval) {
      const [data, setData] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        const load = () => {
          fetch(url).then((r) => r.json()).then((d) => { if (alive) setData(d) }).catch(() => { /* host not reachable */ })
        }
        load()
        const t = setInterval(load, interval)
        return () => { alive = false; clearInterval(t) }
      }, [url, interval])
      return data
    }

    function UsageCard() {
      const s = useJson('http://127.0.0.1:47821/usage', 5000)
      const [open, setOpen] = React.useState(false)
      const today = (s && s.today) || { calls: 0, unique: 0, records: 0 }
      const total = (s && s.total) || { calls: 0, records: 0 }
      const lib = (s && s.library) || { active: 0, refined: 0, categories: 0, gaps: 0 }
      const recent = (s && s.recent) || []
      const icon = { search: '🔍', get: '📖', record: '✏️' }
      return h('div', {}, [
        h('div', { key: 'bar', style: rowStyle }, [
          h('span', { key: 't', style: { fontWeight: 600 } }, '经验库'),
          chip('有效', lib.active),
          chip('今日用', today.calls),
          chip('今日沉淀', today.records),
          chip('累计用', total.calls),
          h('span', { key: 'more', style: linkStyle, onClick: () => setOpen(!open) }, open ? '收起使用记录 ▲' : '使用记录 ▼'),
        ]),
        open ? h('div', { key: 'panel', style: panelStyle },
          recent.length
            ? recent.map((r, i) => h('div', { key: i }, `${icon[r.tool] || '·'} ${String(r.time || '').slice(11, 19)}  ${r.title || r.id}`))
            : h('div', { style: { opacity: 0.6 } }, '暂无使用记录')) : null,
      ])
    }

    function RequirementsCard() {
      const s = useJson('http://127.0.0.1:47821/requirements', 15000)
      const [openDomain, setOpenDomain] = React.useState('')
      const [expanded, setExpanded] = React.useState(false)
      const domains = (s && s.domains) || []
      const total = (s && s.total) || 0
      const fixed = domains.reduce((a, d) => a + (d.fixed || 0), 0)
      return h('div', {}, [
        h('div', { key: 'bar', style: rowStyle }, [
          h('span', { key: 't', style: { fontWeight: 600 } }, '需求板'),
          chip('总数', total),
          chip('领域', domains.length),
          chip('固定', fixed + '📌'),
          h('span', { key: 'more', style: linkStyle, onClick: () => { setExpanded(!expanded); setOpenDomain('') } }, expanded ? '收起需求 ▲' : '展开需求 ▼'),
        ]),
        expanded ? h('div', { key: 'panel', style: panelStyle }, [
          ...domains.map((d) => h('div', { key: d.id }, [
            h('div', {
              key: 'h', style: { cursor: 'pointer', padding: '2px 0' },
              onClick: () => setOpenDomain(openDomain === d.id ? '' : d.id),
            }, `${openDomain === d.id ? '▾' : '▸'} ${d.name}（${d.count}）`),
            openDomain === d.id
              ? h('div', { key: 'items', style: { paddingLeft: 14 } },
                (d.items || []).map((it) => h('div', { key: it.id, style: { opacity: it.status && it.status.includes('已落') ? 0.65 : 1 } },
                  `${it.fixed ? '📌' : '·'} [${it.priority}] ${it.title}${it.status ? '（' + it.status + '）' : ''}`)))
              : null,
          ])),
        ]) : null,
      ])
    }

    function SidePanel() {
      return h('div', { style: { padding: '6px 6px 16px' } }, [
        h(UsageCard, { key: 'u' }),
        h(RequirementsCard, { key: 'r' }),
      ])
    }

    const BookIcon = (props) => h('svg', { width: (props && props.size) || 16, height: (props && props.size) || 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
      h('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16.5H6.5A2.5 2.5 0 0 0 4 22V5.5Z', stroke: 'currentColor', strokeWidth: 1.6 }),
      h('path', { d: 'M4 18.5A2.5 2.5 0 0 1 6.5 16H20', stroke: 'currentColor', strokeWidth: 1.6 }))

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: 'dsh-experience-library',
          kind: 'experience-library',
          priority: 'extension',
          title: () => '经验库',
          guide: [{
            id: 'main', order: 41,
            title: () => '经验库面板',
            description: () => '有效经验/沉淀统计、最近使用记录、需求板',
            icon: BookIcon,
          }],
        }), 'experience-library: right-sidebar tab type')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: 'dsh-experience-library',
        }, SidePanel)), 'experience-library: right-sidebar body')
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'experience-usage',
          order: 20,
        }, UsageCard))
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'requirement-board',
          order: 21,
        }, RequirementsCard))
      },
    }
  },
})
