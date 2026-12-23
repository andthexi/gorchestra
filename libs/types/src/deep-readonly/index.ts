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
