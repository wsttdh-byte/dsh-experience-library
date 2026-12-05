window.__ModuleLoader__.load({
  id: '@local/dsh-experience-library',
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
      const today = (s && s.today) || { calls: 0, unique: 0, records: 0 }
      const total = (s && s.total) || { calls: 0, records: 0 }
      const recent = (s && s.recent) || []
      return h('div', {
        style: rowStyle,
        title: recent.length ? recent.map((r) => r.title).join('\n') : '经验库使用统计',
      }, [
        h('span', { key: 't', style: { fontWeight: 600 } }, '经验库'),
        h('span', { key: 'a' }, '今日'),
        chip('使用', today.calls),
        chip('条数', today.unique),
        chip('沉淀', today.records),
        h('span', { key: 'b', style: { opacity: 0.6 } }, '累计 ' + total.calls + ' 次'),
      ])
    }

    function RequirementsCard() {
      const s = useJson('http://127.0.0.1:47821/requirements', 15000)
      const domains = (s && s.domains) || []
      const total = (s && s.total) || 0
      const fixed = domains.reduce((a, d) => a + (d.fixed || 0), 0)
      const tip = domains.map((d) => d.name + ' ' + d.count).join('\n')
      return h('div', {
        style: rowStyle,
        title: '需求板（常驻）：' + tip + '\n每次任务开始先 requirements_list，避免做完忘前。',
      }, [
        h('span', { key: 't', style: { fontWeight: 600 } }, '需求板'),
        chip('总数', total),
        chip('领域', domains.length),
        chip('固定', fixed + '📌'),
        ...domains.slice(0, 4).map((d) => h('span', {
          key: d.id,
          style: { opacity: 0.75, fontSize: 12 },
        }, d.name + ' ' + d.count)),
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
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
