import { copyJSON, type JSONValue, type MutableJSON, type JsonValue } from '../json'

export type LiteralInstruction<T = JSONValue> = { readonly bind: 'literal'; readonly value: T }
const literalValues = new WeakMap<object, LiteralInstruction>()
let fromInstruction: (instruction: LiteralInstruction) => Binding

export function bindingFromAST(instruction: LiteralInstruction): Binding {
	return fromInstruction(instruction)
}

export function bindingInstruction(binding: Binding): LiteralInstruction {
	const instruction = literalValues.get(binding)
	if (!instruction) throw new TypeError('Invalid Binding')
	return copyJSON(instruction)
}

export function evaluateBinding(binding: Binding): JSONValue {
	return bindingInstruction(binding).value
}

export class Binding<Instruction = unknown, Value = unknown> {
	declare protected readonly bindingType: { instruction: Instruction; value: Value }

	private constructor() {}

	static {
		fromInstruction = (instruction) => {
			const binding = new Binding()
			literalValues.set(binding, copyJSON(instruction))
			return binding
		}
	}

	static literal<const T>(this: void, value: T & JsonValue<T>): Binding<LiteralInstruction<T>, MutableJSON<T>> {
		if (value === undefined) throw new TypeError('Literal value is required')
		const binding = new Binding<LiteralInstruction<T>, MutableJSON<T>>()
		literalValues.set(binding, { bind: 'literal', value: copyJSON(value) })
		return binding
	}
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

	it('retains the typed literal instruction detached from the source', () => {
		const source = { document: 'Draft', flags: [true, false] }
		const binding = Binding.literal(source)
		source.document = 'Changed'
		source.flags[0] = false
		expect(literalValues.get(binding)).toEqual({
			bind: 'literal',
			value: { document: 'Draft', flags: [true, false] },
		})
	})

	it('retains opaque objects without interpreting Binding-like keys', () => {
		const binding = Binding.literal({ bind: 'input', value: { bind: 'literal' } })
		expect(literalValues.get(binding)).toEqual({
			bind: 'literal',
			value: { bind: 'input', value: { bind: 'literal' } },
		})
	})
}
