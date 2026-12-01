window.__ModuleLoader__.load({
  id: '@local/dsh-experience-library',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    function UsageCard() {
      const [s, setS] = React.useState(null)
      React.useEffect(() => {
        let alive = true
        const load = () => {
          fetch('http://127.0.0.1:47821/usage')
            .then((r) => r.json())
            .then((d) => { if (alive) setS(d) })
            .catch(() => { /* plugin host not reachable: keep quiet */ })
        }
        load()
        const t = setInterval(load, 5000)
        return () => { alive = false; clearInterval(t) }
      }, [])

      const today = (s && s.today) || { calls: 0, unique: 0, records: 0 }
      const total = (s && s.total) || { calls: 0, records: 0 }
      const recent = (s && s.recent) || []
      const chip = (label, value) => h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '1px 8px', borderRadius: 999,
          background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.12))',
          color: 'var(--dsw-alias-text-secondary, #666)',
          fontSize: 12, whiteSpace: 'nowrap',
        },
      }, h('span', { style: { opacity: 0.7 } }, label), h('b', { style: { fontWeight: 600 } }, String(value)))

      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
          padding: '2px 4px', fontSize: 12,
          color: 'var(--dsw-alias-text-secondary, #666)',
        },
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

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'experience-usage',
          order: 20,
        }, UsageCard))
      },
    }
  },
})
