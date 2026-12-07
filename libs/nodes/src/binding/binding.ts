import { PipeError, v } from 'valleyed'

import type { BindingAST } from '../ast'
import { copyJSON, type JSONValue, type MutableJSON, type JsonValue } from '../json'
import { capturePath, selectValue, type CheckedPath, type PathSegment, type SelectedValue } from './path'

type LiteralInstruction<T = JSONValue> = { readonly bind: 'literal'; readonly value: T }

export type DeepReadonly<T> = T extends (...args: never[]) => unknown
	? T
	: T extends readonly unknown[]
		? { readonly [K in keyof T]: DeepReadonly<T[K]> }
		: T extends object
			? { readonly [K in keyof T]: DeepReadonly<T[K]> }
			: T

type StepsOf<Accumulator> = Accumulator extends { steps: infer Steps } ? Steps : never
type InputOf<Accumulator> = Accumulator extends { input: infer Input } ? Input : never
type MemberValue<Member> = Member extends Binding<infer Value, never> ? MutableJSON<Value> : never
type MemberValues<Members> = { -readonly [Key in keyof Members]: MemberValue<Members[Key]> }

export type BindingFactory<Accumulator> = {
	literal<const T>(value: T & JsonValue<T>): LiteralBinding<MutableJSON<T>, unknown>
	object<const Fields extends Record<string, Binding<unknown, Accumulator>>>(
		fields: Fields & { [Key in keyof Fields]: MemberValue<Fields[Key]> extends JSONValue ? Fields[Key] : never },
	): ObjectBinding<MemberValues<Fields>, Accumulator>
	array<const Items extends readonly Binding<unknown, Accumulator>[]>(
		items: Items & { [Key in keyof Items]: MemberValue<Items[Key]> extends JSONValue ? Items[Key] : never },
	): ArrayBinding<MemberValues<Items>, Accumulator>
	step<
		Id extends keyof StepsOf<Accumulator> & string,
		Channel extends keyof StepsOf<Accumulator>[Id] & string,
		const Path extends readonly [] = [],
	>(
		id: Id,
		channel: Channel,
		path?: Path,
	): StepBinding<MutableJSON<StepsOf<Accumulator>[Id][Channel]>, Accumulator>
	step<
		Id extends keyof StepsOf<Accumulator> & string,
		Channel extends keyof StepsOf<Accumulator>[Id] & string,
		const Path extends readonly PathSegment[],
	>(
		id: Id,
		channel: Channel,
		path: Path &
			CheckedPath<StepsOf<Accumulator>[Id][Channel], NoInfer<Path>> &
			([Path] extends [readonly [] | readonly [PathSegment, ...PathSegment[]]] ? unknown : never),
	): StepBinding<MutableJSON<SelectedValue<StepsOf<Accumulator>[Id][Channel], Path>>, Accumulator>
} & (Accumulator extends { input: unknown }
	? {
			input<const Path extends readonly [] = []>(
				path?: Path,
			): InputBinding<MutableJSON<InputOf<Accumulator>>, Accumulator>
			input<const Path extends readonly PathSegment[]>(
				path: Path &
					CheckedPath<InputOf<Accumulator>, NoInfer<Path>> &
					([Path] extends [readonly [] | readonly [PathSegment, ...PathSegment[]]] ? unknown : never),
			): InputBinding<MutableJSON<SelectedValue<InputOf<Accumulator>, Path>>, Accumulator>
		}
	: Record<never, never>)

type BindingCapabilities = { input: boolean; steps: readonly { id: string; input: boolean }[] }

export type BindingAuthoringFactory<Value extends JSONValue, Accumulator> = (
	factory: BindingFactory<Accumulator>,
) => Binding<Value, Accumulator>

let constructLiteral: <Value>(value: Value) => LiteralBinding<Value>
let constructInput: (path: readonly PathSegment[]) => InputBinding<unknown, unknown>
let constructStep: (id: string, channel: string, path: readonly PathSegment[]) => StepBinding<unknown, unknown>
let constructObject: (fields: Readonly<Record<string, Binding<JSONValue, never>>>) => ObjectBinding<unknown, unknown>
let constructArray: (items: readonly Binding<JSONValue, never>[]) => ArrayBinding<unknown, unknown>

export abstract class Binding<Value = unknown, Accumulator = unknown> {
	declare protected readonly bindingType: {
		readonly value: Value
		readonly accumulator: (accumulator: DeepReadonly<Accumulator>) => void
	}

	abstract getValue(accumulator: DeepReadonly<Accumulator>): Value

	static literal<const T>(this: void, value: T & JsonValue<T>): LiteralBinding<MutableJSON<T>, unknown> {
		if (value === undefined) throw new TypeError('Literal value is required')
		return constructLiteral(value as MutableJSON<T>)
	}
}

export class LiteralBinding<Value, Accumulator = unknown> extends Binding<Value, Accumulator> {
	readonly #value: Value

	private constructor(value: Value) {
		super()
		if (value === undefined) throw new TypeError('Literal value is required')
		this.#value = copyJSON(value)
	}

	static {
		constructLiteral = <Value>(value: Value) => new LiteralBinding(value)
	}

	getValue(): Value
	override getValue(_accumulator: DeepReadonly<Accumulator>): Value
	override getValue(_accumulator?: DeepReadonly<Accumulator>): Value {
		return copyJSON(this.#value)
	}
}

export class InputBinding<Value, Accumulator> extends Binding<Value, Accumulator> {
	readonly #path: readonly PathSegment[]
	private constructor(path: readonly PathSegment[]) {
		super()
		this.#path = path
	}
	static {
		constructInput = (path) => new InputBinding(path)
	}
	override getValue(accumulator: DeepReadonly<Accumulator>): Value {
		return selectValue(accumulator, ['input', ...this.#path]) as Value
	}
}

export class StepBinding<Value, Accumulator> extends Binding<Value, Accumulator> {
	readonly #id: string
	readonly #channel: string
	readonly #path: readonly PathSegment[]
	private constructor(id: string, channel: string, path: readonly PathSegment[]) {
		super()
		this.#id = id
		this.#channel = channel
		this.#path = path
	}
	static {
		constructStep = (id, channel, path) => new StepBinding(id, channel, path)
	}
	override getValue(accumulator: DeepReadonly<Accumulator>): Value {
		return selectValue(accumulator, ['steps', this.#id, this.#channel, ...this.#path]) as Value
	}
}

export class ObjectBinding<Value, Accumulator> extends Binding<Value, Accumulator> {
	readonly #fields: Readonly<Record<string, Binding<JSONValue, never>>>
	private constructor(fields: Readonly<Record<string, Binding<JSONValue, never>>>) {
		super()
		this.#fields = Object.freeze(Object.fromEntries(Object.entries(fields)))
	}
	static {
		constructObject = (fields) => new ObjectBinding(fields)
	}
	override getValue(accumulator: DeepReadonly<Accumulator>): Value {
		return Object.fromEntries(
			Object.entries(this.#fields).map(([key, member]) => [key, readBinding(member, accumulator)]),
		) as Value
	}
}

export class ArrayBinding<Value, Accumulator> extends Binding<Value, Accumulator> {
	readonly #items: readonly Binding<JSONValue, never>[]
	private constructor(items: readonly Binding<JSONValue, never>[]) {
		super()
		this.#items = Object.freeze([...items])
	}
	static {
		constructArray = (items) => new ArrayBinding(items)
	}
	override getValue(accumulator: DeepReadonly<Accumulator>): Value {
		return this.#items.map((member) => readBinding(member, accumulator)) as Value
	}
}

export function bindingFromAST(instruction: BindingAST): Binding<JSONValue, never> {
	switch (instruction.bind) {
		case 'literal':
			return constructLiteral(instruction.value)
		case 'input':
			return constructInput(capturePath(instruction.path ?? [])) as Binding<JSONValue, never>
		case 'step':
			return constructStep(instruction.step, instruction.channel, capturePath(instruction.path ?? [])) as Binding<
				JSONValue,
				never
			>
		case 'object':
			return constructObject(
				Object.fromEntries(
					Object.entries(instruction.fields).map(([key, member]) => [key, bindingFromAST(member)]),
				),
			) as Binding<JSONValue, never>
		case 'array':
			return constructArray(instruction.items.map(bindingFromAST)) as Binding<JSONValue, never>
		default:
			throw new TypeError('Unsupported Binding AST')
	}
}

export function qualifyBinding(
	instruction: BindingAST,
	input: boolean,
	steps: ReadonlyMap<string, boolean | undefined>,
): PipeError[] {
	switch (instruction.bind) {
		case 'literal':
			return []
		case 'input':
			return input ? [] : [PipeError.root('Sequence has no input', instruction)]
		case 'step':
			if (!steps.has(instruction.step)) return [PipeError.root('Step is not available', instruction.step, 'step')]
			return instruction.channel === 'input' && steps.get(instruction.step) === false
				? [PipeError.root('Step has no input channel', instruction.channel, 'channel')]
				: []
		case 'object':
			return Object.entries(instruction.fields).flatMap(([key, member]) =>
				qualifyBinding(member, input, steps).map((error) =>
					PipeError.wrap('fields', PipeError.wrap(key, error)),
				),
			)
		case 'array':
			return instruction.items.flatMap((member, index) =>
				qualifyBinding(member, input, steps).map((error) =>
					PipeError.wrap('items', PipeError.wrap(index, error)),
				),
			)
		default:
			throw new TypeError('Unsupported Binding AST')
	}
}

export class BindingEvaluationError extends Error {}

const bindingValue = v.custom<JSONValue>((value) => {
	if (value === null) return true
	switch (typeof value) {
		case 'string':
		case 'number':
		case 'boolean':
			return true
		case 'object':
			return (
				typeof Reflect.get(value, 'then') !== 'function' &&
				(Array.isArray(value) ||
					Object.getPrototypeOf(value) === Object.prototype ||
					Object.getPrototypeOf(value) === null)
			)
		default:
			return false
	}
}, 'Invalid Binding value')

function readBinding(binding: Binding<JSONValue, never>, accumulator: unknown): JSONValue {
	try {
		const result: unknown = Reflect.apply(binding.getValue.bind(binding), binding, [accumulator])
		const parsed = v.validate(bindingValue, result)
		if (!parsed.valid) throw new BindingEvaluationError()
		return parsed.value
	} catch {
		throw new BindingEvaluationError()
	}
}

export function evaluateBinding(binding: Binding<JSONValue, never>, accumulator: unknown = {}): JSONValue {
	return copyJSON(readBinding(binding, copyJSON(accumulator)))
}

export function bindingInstruction(binding: Binding<JSONValue, never>): LiteralInstruction {
	if (!(binding instanceof LiteralBinding)) throw new TypeError('Invalid Binding')
	return { bind: 'literal', value: binding.getValue() as JSONValue }
}

export function createBinding<Value extends JSONValue, Accumulator>(
	factory: BindingAuthoringFactory<Value, Accumulator>,
	capabilities: BindingCapabilities,
): Binding<Value, Accumulator> {
	if (typeof factory !== 'function') throw new TypeError('Invalid Binding factory')
	const steps = new Map(capabilities.steps.map((step) => [step.id, step.input]))
	const binding = factory({
		literal: Binding.literal,
		object: (fields: unknown, ...extra: unknown[]) => {
			if (extra.length !== 0) throw new TypeError('Invalid Binding fields')
			const parsed = v.validate(
				v.custom<Record<string, Binding<JSONValue, never>>>(
					(value) =>
						value !== null &&
						typeof value === 'object' &&
						!Array.isArray(value) &&
						(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
						Object.values(value).every((member: unknown) => validMember(member)),
					'Invalid Binding fields',
				),
				fields,
			)
			if (!parsed.valid) throw new TypeError('Invalid Binding fields')
			return constructObject(parsed.value)
		},
		array: (items: unknown, ...extra: unknown[]) => {
			if (extra.length !== 0) throw new TypeError('Invalid Binding items')
			const parsed = v.validate(
				v.array(v.custom<Binding<JSONValue, never>>(validMember, 'Invalid Binding member')),
				items,
			)
			if (!parsed.valid) throw new TypeError('Invalid Binding items')
			return constructArray(parsed.value)
		},
		...(capabilities.input ? { input: (path: unknown = []) => constructInput(capturePath(path)) } : {}),
		step: (id: string, channel: string, path: unknown = []) => {
			if (!steps.has(id) || (channel !== 'output' && (channel !== 'input' || !steps.get(id))))
				throw new TypeError('Invalid Binding step')
			return constructStep(id, channel, capturePath(path))
		},
	} as BindingFactory<Accumulator>)
	if (!(binding instanceof Binding) || typeof binding.getValue !== 'function')
		throw new TypeError('Invalid Binding factory result')
	return binding
}

function validMember(value: unknown): boolean {
	return value instanceof Binding && typeof value.getValue === 'function'
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('reconstructs and evaluates detached literals without default contamination', async () => {
		const { compileSchema } = await import('../contracts')
		const ast: { bind: 'literal'; value: JSONValue } = { bind: 'literal', value: { nested: { bind: 'input' } } }
		const binding = bindingFromAST(ast)
		ast.value = { changed: true }
		const first = evaluateBinding(binding)
		const validator = compileSchema<JSONValue>({
			type: 'object',
			properties: { role: { type: 'string', default: 'reviewer' } },
		})
		expect(validator.validate(first)).toBe(true)
		expect(first).toEqual({ nested: { bind: 'input' }, role: 'reviewer' })
		expect(evaluateBinding(binding)).toEqual({ nested: { bind: 'input' } })
		expect(bindingInstruction(binding)).toEqual({ bind: 'literal', value: { nested: { bind: 'input' } } })
	})

	it('rejects a forged absent whole-value literal without scanning nested JSON', () => {
		expect((): unknown => Reflect.apply(Binding.literal, Binding, [undefined])).toThrow(TypeError)
	})

	it('retains copied literal values privately and detaches each returned value', () => {
		const source = { document: 'Draft', flags: [true, false] }
		const binding = Binding.literal(source)
		source.document = 'Changed'
		source.flags[0] = false
		const first = binding.getValue()
		first.document = 'Returned mutation'
		first.flags[1] = true
		expect(binding.getValue()).toEqual({ document: 'Draft', flags: [true, false] })
		expect(binding).toBeInstanceOf(LiteralBinding)
		expect(Object.keys(binding)).toEqual([])
	})

	it('retains opaque objects without interpreting Binding-like keys', () => {
		const binding = Binding.literal({ bind: 'input', value: { bind: 'literal' } })
		expect(binding.getValue()).toEqual({ bind: 'input', value: { bind: 'literal' } })
	})

	it('admits open subclasses without instruction metadata', () => {
		class CustomBinding extends Binding<string, { input: string }> {
			override getValue(accumulator: DeepReadonly<{ input: string }>): string {
				return accumulator.input
			}
		}
		const binding = new CustomBinding()
		expect(binding.getValue({ input: 'Draft' })).toBe('Draft')
	})
}
