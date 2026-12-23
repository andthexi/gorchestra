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

type _Assert<Check extends true> = Check
type _Equal<Left, Right> =
	(<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
		? (<Value>() => Value extends Right ? 1 : 2) extends <Value>() => Value extends Left ? 1 : 2
			? true
			: false
		: false

interface _RecursivePayload {
	name: string
	child?: _RecursivePayload
}

interface _ReadonlyRecursivePayload {
	readonly name: string
	readonly child?: _ReadonlyRecursivePayload
}

interface _CounterLike {
	count: number
	increment(): void
}

type _Primitive = string | number | boolean | bigint | symbol

type _Checks = [
	_Assert<
		_Equal<
			DeepReadonly<{ nested: { value: number }; values: { item: string }[] }>,
			{ readonly nested: { readonly value: number }; readonly values: readonly { readonly item: string }[] }
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<{
				optional?: { count: number }
				sequence: [head: 'start', optional?: { value: number }, ...tail: { label: string }[]]
			}>,
			{
				readonly optional?: { readonly count: number }
				readonly sequence: readonly [
					head: 'start',
					optional?: { readonly value: number },
					...tail: { readonly label: string }[],
				]
			}
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<
				| { kind: 'text'; data: { kind: 'plain'; content: string } }
				| { kind: 'count'; data: { kind: 'integer'; value: number } }
			>,
			| { readonly kind: 'text'; readonly data: { readonly kind: 'plain'; readonly content: string } }
			| { readonly kind: 'count'; readonly data: { readonly kind: 'integer'; readonly value: number } }
		>
	>,
	_Assert<_Equal<DeepReadonly<_Primitive>, _Primitive>>,
	_Assert<_Equal<DeepReadonly<null>, null>>,
	_Assert<_Equal<DeepReadonly<undefined>, undefined>>,
	_Assert<_Equal<DeepReadonly<unknown>, unknown>>,
	_Assert<_Equal<DeepReadonly<never>, never>>,
	_Assert<
		_Equal<
			DeepReadonly<<Value extends { value: number }>(value: Value) => Value>,
			<Value extends { value: number }>(value: Value) => Value
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<{ (value: string): number; (value: number): string }>,
			{ (value: string): number; (value: number): string }
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<((value: number) => string) & { metadata: { label: string } }>,
			((value: number) => string) & { metadata: { label: string } }
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<Map<{ namespace: { name: string } }, { detail: { count: number } }>>,
			ReadonlyMap<
				{ readonly namespace: { readonly name: string } },
				{ readonly detail: { readonly count: number } }
			>
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<ReadonlyMap<{ namespace: { name: string } }, { detail: { count: number } }>>,
			ReadonlyMap<
				{ readonly namespace: { readonly name: string } },
				{ readonly detail: { readonly count: number } }
			>
		>
	>,
	_Assert<
		_Equal<
			DeepReadonly<Set<{ detail: { count: number } }>>,
			ReadonlySet<{ readonly detail: { readonly count: number } }>
		>
	>,
	_Assert<
		DeepReadonly<ReadonlySet<{ detail: { count: number } }>> extends ReadonlySet<
			DeepReadonly<{ detail: { count: number } }>
		>
			? true
			: false
	>,
	_Assert<
		ReadonlySet<DeepReadonly<{ detail: { count: number } }>> extends DeepReadonly<
			ReadonlySet<{ detail: { count: number } }>
		>
			? true
			: false
	>,
	_Assert<_Equal<DeepReadonly<Date & { label: 'expiry' }>, Date & { label: 'expiry' }>>,
	_Assert<_Equal<DeepReadonly<_RecursivePayload>, _ReadonlyRecursivePayload>>,
	_Assert<_Equal<Pick<DeepReadonly<_CounterLike>, 'count'>, { readonly count: number }>>,
	_Assert<_CounterLike['increment'] extends DeepReadonly<_CounterLike>['increment'] ? true : false>,
	_Assert<DeepReadonly<_CounterLike>['increment'] extends _CounterLike['increment'] ? true : false>,
]
