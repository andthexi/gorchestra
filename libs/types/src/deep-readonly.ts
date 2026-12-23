export type DeepReadonly<Value> = Value extends (...arguments_: never[]) => unknown
	? Value
	: Value extends Date
		? Value
		: Value extends ReadonlyMap<infer Key, infer Entry>
			? ReadonlyMap<DeepReadonly<Key>, DeepReadonly<Entry>>
			: Value extends ReadonlySet<infer Entry>
				? ReadonlySet<DeepReadonly<Entry>>
				: Value extends readonly unknown[]
					? { readonly [Index in keyof Value]: DeepReadonly<Value[Index]> }
					: Value extends object
						? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
						: Value

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('preserves nested records, literal unions and optional/rest tuple positions', () => {
		const input: {
			kind: 'node' | 'edge'
			optional?: { count: number }
			sequence: [head: 'start', optional?: { value: number }, ...tail: { label: string }[]]
		} = {
			kind: 'node',
			optional: { count: 2 },
			sequence: ['start', { value: 3 }, { label: 'tail' }],
		}
		const view: DeepReadonly<typeof input> = input
		const literalUnion: DeepReadonly<'ready' | 'paused'> = 'ready'
		const labels = ['primary', 'secondary'] as const
		const labelsView: DeepReadonly<typeof labels> = labels
		const primaryLabel: 'primary' = labelsView[0]

		expect(view.kind).toBe('node')
		expect(literalUnion).toBe('ready')
		expect(primaryLabel).toBe('primary')
		expect(view.optional?.count).toBe(2)
		expect(view.sequence[0]).toBe('start')
		expect(view.sequence[1]?.value).toBe(3)
		expect(view.sequence[2]?.label).toBe('tail')
	})

	it('narrows nested discriminated unions and reads recursive interface payloads', () => {
		type Payload =
			| { kind: 'text'; data: { kind: 'plain'; content: string } }
			| { kind: 'count'; data: { kind: 'integer'; value: number } }

		const describe = (payload: DeepReadonly<Payload>): string => {
			switch (payload.data.kind) {
				case 'plain': {
					const format: 'plain' = payload.data.kind
					const content: string = payload.data.content
					return `${format}:${content}`
				}
				case 'integer': {
					const format: 'integer' = payload.data.kind
					const value: number = payload.data.value
					return `${format}:${value}`
				}
				default:
					throw new Error('unreachable')
			}
		}

		interface RecursivePayload {
			name: string
			child?: RecursivePayload
		}

		const recursive: RecursivePayload = { name: 'root', child: { name: 'branch', child: { name: 'leaf' } } }
		const recursiveView: DeepReadonly<RecursivePayload> = recursive
		const leafName: string | undefined = recursiveView.child?.child?.name

		expect(describe({ kind: 'text', data: { kind: 'plain', content: 'hello' } })).toBe('plain:hello')
		expect(describe({ kind: 'count', data: { kind: 'integer', value: 7 } })).toBe('integer:7')
		expect(leafName).toBe('leaf')
	})

	it('preserves generic and overloaded callable signatures unchanged', () => {
		type GenericCallback = <Value extends { value: number }>(value: Value) => Value
		const generic: GenericCallback = (value) => value
		const genericView: DeepReadonly<GenericCallback> = generic
		const genericResult = genericView({ value: 4 as const, label: 'kept' as const })

		function overloaded(value: string): number
		function overloaded(value: number): string
		function overloaded(value: string | number): string | number {
			return typeof value === 'string' ? value.length : String(value)
		}
		const overloadedView: DeepReadonly<typeof overloaded> = overloaded

		expect(genericResult.label).toBe('kept')
		expect(overloadedView('four')).toBe(4)
		expect(overloadedView(4)).toBe('4')
	})

	it('keeps collection views typed read-only while preserving shared runtime identity', () => {
		const map = new Map([[{ namespace: { name: 'tasks' } }, { detail: { count: 1 } }]])
		const set = new Set([{ detail: { count: 2 } }])
		const mapView: DeepReadonly<typeof map> = map
		const setView: DeepReadonly<typeof set> = set
		const [key, value] = mapView.entries().next().value!
		const namespace: string = key.namespace.name
		const mapCount: number = value.detail.count
		const setCount: number = setView.values().next().value!.detail.count

		expect(namespace).toBe('tasks')
		expect(mapCount).toBe(1)
		expect(setCount).toBe(2)
		expect(mapView).toBe(map)
		expect(setView).toBe(set)

		map.set(key, { detail: { count: 3 } })
		expect(mapView.get(key)?.detail.count).toBe(3)
	})

	it('preserves callable values and their attached properties unchanged', () => {
		const callback = Object.assign((value: number) => String(value), { metadata: { label: 'format' } })
		const callbackView: DeepReadonly<typeof callback> = callback
		const label: string = callbackView.metadata.label

		callbackView.metadata.label = 'render'

		expect(callbackView(4)).toBe('4')
		expect(label).toBe('format')
		expect(callback.metadata.label).toBe('render')
	})

	it('does not freeze values, Date instances or class method behavior', () => {
		class Counter {
			count = 0
			increment() {
				this.count += 1
			}
		}

		const date = Object.assign(new Date(0), { label: 'expiry' as const })
		const source = { nested: { value: 1 }, date, counter: new Counter() }
		const view: DeepReadonly<typeof source> = source
		const dateLabel: 'expiry' = view.date.label

		expect(view).toBe(source)
		source.nested.value = 8
		view.date.setTime(1)
		view.counter.increment()

		expect(view.nested.value).toBe(8)
		expect(source.date.getTime()).toBe(1)
		expect(dateLabel).toBe('expiry')
		expect(source.counter.count).toBe(1)
	})
}
