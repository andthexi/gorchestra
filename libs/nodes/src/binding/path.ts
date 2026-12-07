import { PipeError, v } from 'valleyed'

export type PathSegment = string | number

declare const invalidSelection: unique symbol
type InvalidSelection = { readonly [invalidSelection]: true }

type Tail<T extends readonly unknown[]> = T extends readonly [unknown?, ...infer Rest] ? Rest : []
type BelowRequiredLength<T extends readonly unknown[], Count extends unknown[] = []> = T extends readonly [
	unknown,
	...infer Rest,
]
	? Count['length'] | BelowRequiredLength<Rest, [...Count, unknown]>
	: never

type PrefixNegative<T extends readonly unknown[], N extends number> = '0' extends keyof T
	? | (number extends T['length']
				? N extends BelowRequiredLength<T>
					? never
					: Exclude<T[0], undefined>
				: N extends T['length']
					? Exclude<T[0], undefined>
					: never)
		| PrefixNegative<Tail<T>, N>
	: number extends T['length']
		? Exclude<T[number], undefined>
		: never

type NegativeElement<
	T extends readonly unknown[],
	N extends number,
	Count extends unknown[] = [unknown],
> = T extends readonly [...infer Initial, infer Last]
	? N extends Count['length']
		? Exclude<Last, undefined>
		: NegativeElement<Initial, N, [...Count, unknown]>
	: PrefixNegative<T, N>

type FixedTuple<T extends readonly unknown[]> = '0' extends keyof T
	? true
	: T extends readonly [...unknown[], unknown]
		? true
		: number extends T['length']
			? false
			: true

type ArrayElement<T extends readonly unknown[], Index extends number> = number extends Index
	? FixedTuple<T> extends true
		? InvalidSelection
		: number extends T['length']
			? Exclude<T[number], undefined>
			: InvalidSelection
	: `${Index}` extends `${bigint}`
		? `${Index}` extends `-${infer Magnitude extends number}`
			? [NegativeElement<T, Magnitude>] extends [never]
				? InvalidSelection
				: NegativeElement<T, Magnitude>
			: `${Index}` extends keyof T
				? Exclude<T[Index], undefined>
				: number extends T['length']
					? Exclude<T[Index], undefined>
					: InvalidSelection
		: InvalidSelection

type SegmentValue<Source, Segment extends PathSegment> = Source extends unknown
	? Segment extends unknown
		? Source extends readonly unknown[]
			? Segment extends number
				? ArrayElement<Source, Segment>
				: InvalidSelection
			: Source extends object
				? Segment extends string
					? Segment extends keyof Source
						? Exclude<Source[Segment], undefined>
						: InvalidSelection
					: InvalidSelection
				: InvalidSelection
		: never
	: never

export type SelectedValue<Source, Path extends readonly PathSegment[]> = number extends Path['length']
	? InvalidSelection
	: Path extends readonly [infer Segment extends PathSegment, ...infer Rest extends readonly PathSegment[]]
		? SegmentValue<Source, Segment> extends infer Selected
			? Extract<Selected, InvalidSelection> extends never
				? SelectedValue<Selected, Rest>
				: InvalidSelection
			: never
		: Source

export type CheckedPath<Source, Path extends readonly PathSegment[]> =
	Extract<SelectedValue<Source, Path>, InvalidSelection> extends never ? Path : never

const validatePath = v.compile(
	v.array(
		v.or([
			v.string(),
			v.number().pipe(v.custom<number>((value) => Number.isInteger(value), 'Path index must be an integer')),
		]),
	),
)

export function capturePath(path: unknown): readonly PathSegment[] {
	const parsed = validatePath(path)
	if (parsed instanceof PipeError) throw new TypeError('Invalid Binding path')
	return Object.freeze([...parsed])
}

function selectSegment(value: unknown, segment: PathSegment): unknown {
	switch (typeof segment) {
		case 'string':
			if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, segment))
				throw new TypeError('Invalid Binding selection')
			return Reflect.get(value, segment)
		case 'number': {
			if (!Array.isArray(value) || !Number.isInteger(segment)) throw new TypeError('Invalid Binding selection')
			const index = segment < 0 ? value.length + segment : segment
			if (index < 0 || index >= value.length || !Object.hasOwn(value, index))
				throw new TypeError('Invalid Binding selection')
			return value[index]
		}
		default:
			throw new TypeError('Invalid Binding path')
	}
}

export function selectValue(source: unknown, path: readonly PathSegment[]): unknown {
	let value = source
	for (const segment of path) value = selectSegment(value, segment)
	if (value === undefined) throw new TypeError('Invalid Binding selection')
	return value
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest
	it('traverses only own object keys and integer array positions with negative indexing', () => {
		const value = { nested: { ['__proto__']: { done: true } }, items: ['first', 'last'], 'dotted.key': 7 }
		expect(selectValue(value, [])).toBe(value)
		expect(selectValue(value, ['nested', '__proto__', 'done'])).toBe(true)
		expect(selectValue(value, ['items', -1])).toBe('last')
		expect(selectValue(value, ['items', 0])).toBe('first')
		expect(selectValue(value, ['dotted.key'])).toBe(7)
		for (const path of [
			['items', 2],
			['items', -3],
			['items', 0.5],
			['items', '0'],
			['nested', 'missing'],
			['items', 0, 0],
			['dotted', 'key'],
			['toString'],
		] as const)
			expect(() => selectValue(value, path)).toThrow(TypeError)
		expect(() => selectValue({ value: null }, ['value', 'missing'])).toThrow(TypeError)
		expect(() => selectValue(Object.create({ inherited: true }), ['inherited'])).toThrow(TypeError)
		expect(() => selectValue({ absent: undefined }, ['absent'])).toThrow(TypeError)
	})
	it('preserves terminal values and rejects holes, inherited slots and malformed segment kinds', () => {
		expect(selectValue(null, [])).toBeNull()
		expect(selectValue(false, [])).toBe(false)
		expect(selectValue({ items: ['first'] }, ['items', -0])).toBe('first')
		const hole = Array<string>(1)
		const inherited = Array<string>(1)
		Object.setPrototypeOf(inherited, ['inherited'])
		expect(Array.isArray(inherited)).toBe(true)
		expect(() => selectValue(hole, [0])).toThrow('Invalid Binding selection')
		expect(() => selectValue(inherited, [0])).toThrow('Invalid Binding selection')
		expect(() => selectValue(undefined, [])).toThrow('Invalid Binding selection')
		for (const segment of [true, null, undefined, {}, 1n])
			expect(() => {
				Reflect.apply(selectValue, undefined, [{ value: true }, [segment]])
			}).toThrow('Invalid Binding path')
	})
	it('validates and detaches path parameters without coercion', () => {
		const path: (string | number)[] = ['items', -1]
		const captured = capturePath(path)
		path[0] = 'changed'
		expect(captured).toEqual(['items', -1])
		expect(Object.isFrozen(captured)).toBe(true)
		for (const invalid of [null, {}, 'items.0', [true], [1.1], [Infinity], [NaN], [undefined]])
			expect(() => capturePath(invalid)).toThrow(TypeError)
	})
}
