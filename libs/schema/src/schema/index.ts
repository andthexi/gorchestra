import { checkedDescriptor, normalizedArguments, validArgumentDescription } from '../argument/index.js'
import type { Arguments } from '../argument/index.js'
import { checkMetadata, check } from '../argument/shared.js'
import { Rule } from '../rule/index.js'
import type { AuthoredSchema, SchemaCheck } from '../schema/types.js'
import type {
	ArgumentDescription,
	Metadata,
	PortableValue,
	SchemaDescription,
	SchemaValidation,
	ValidationError,
	ValidationPath,
	ValidationResult,
} from '../shared.js'
import { isSchema, registerSchema } from './identity.js'
import { schemaState } from './state.js'
import type { Binding, RuleLike, SchemaState } from './state.js'

class ErrorCollector {
	readonly errors: ValidationError[] = []
	readonly byPath = new Map<string, ValidationError>()

	add(path: ValidationPath, message: string): void {
		this.addMessages(path, [message])
	}

	addMessages(path: ValidationPath, messages: readonly string[]): void {
		const key = JSON.stringify(path)
		let error = this.byPath.get(key)
		if (error === undefined) {
			error = { path: [...path], messages: [] }
			this.byPath.set(key, error)
			this.errors.push(error)
		}
		error.messages.push(...messages)
	}

	collect(errors: readonly ValidationError[], path: ValidationPath, segment?: string | number): void {
		const prefix = segment === undefined ? path : [...path, segment]
		for (const error of errors) this.addMessages([...prefix, ...error.path], error.messages)
	}
}
function stateFor(schema: object): SchemaState {
	return check<SchemaState>(schemaState.get(schema), (input) => input !== undefined, 'Invalid Schema state')
}

function checkedResult(result: unknown): ValidationResult {
	if (result === true || typeof result === 'string') return result
	return check(
		result,
		(input) => input === true || typeof input === 'string',
		'Validator must return true or a string',
	)
}

function defineRuleMethods(schema: Schema<unknown, unknown>, rules: Readonly<Record<string, RuleLike>>): void {
	for (const name of Object.keys(rules)) {
		Object.defineProperty(schema, name, {
			value: (...args: unknown[]) => applyRule(schema, name, args),
			writable: true,
			enumerable: true,
			configurable: true,
		})
	}
}

function encodeArgument(value: unknown, descriptor: ArgumentDescription): PortableValue {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	switch (descriptor.type) {
		case 'optional':
			check(value, (input) => input !== undefined, 'Undefined cannot be serialized inside an argument')
			return encodeArgument(value, descriptor.argument)
		case 'schema':
			return (value as Schema<unknown, unknown>).describe()
		case 'string':
		case 'boolean':
			return value as string | boolean
		case 'number':
			return Object.is(value, -0) ? 0 : (value as number)
		case 'list':
			return Array.from(value as readonly unknown[], (item) => encodeArgument(item, descriptor.argument))
		case 'record':
			return Object.fromEntries(
				Object.entries(value as Record<string, unknown>)
					.filter(([, item]) => !(descriptor.argument.type === 'optional' && item === undefined))
					.map(([key, item]) => [key, encodeArgument(item, descriptor.argument)]),
			)
	}
}

function encodeArguments(values: readonly unknown[], descriptors: Arguments): PortableValue[] {
	return Array.from(values, (value, index) => encodeArgument(value, checkedDescriptor(descriptors[index])))
}

function createSchemaInstance<Value, Rules>(check_: SchemaCheck): Schema<Value, Rules> {
	return new Schema<Value, Rules>(check_)
}

export class Schema<Value, Rules = Record<never, never>> {
	declare readonly valueType: Value

	constructor(check_: SchemaCheck) {
		check(check_, (input) => typeof input === 'function', 'Schema check must be a function')
		registerSchema(this)
		schemaState.set(this, { check: check_, rules: {}, applications: [], metadata: {} })
	}

	validate: (value: unknown) => SchemaValidation<Value> = (value) => {
		const collector = new ErrorCollector()
		this.#collect(value, [], collector)
		return collector.errors.length === 0
			? { valid: true, value: value as Value }
			: { valid: false, errors: collector.errors }
	}

	#collect(value: unknown, path: ValidationPath, collector: ErrorCollector): void {
		const state = stateFor(this)
		if (state.typeValidate !== undefined) {
			const typeResult = checkedResult(state.typeValidate(value))
			if (typeResult !== true) {
				collector.add(path, typeResult)
				return
			}
		}
		const result = checkedResult(
			state.check({ value, collectErrors: (errors, segment) => collector.collect(errors, path, segment) }),
		)
		if (result !== true) {
			collector.add(path, result)
			return
		}
		for (const application of state.applications) {
			const rule = check<RuleLike>(
				state.rules[application.type],
				(input) => input !== undefined,
				`Unknown Rule: ${application.type}`,
			)
			const ruleResult = checkedResult(Reflect.apply(rule.validate, undefined, [value, application.arguments]))
			if (ruleResult !== true) collector.add(path, ruleResult)
		}
	}

	metadata(metadata: Metadata): AuthoredSchema<Value, Rules> {
		const fields = checkMetadata(metadata)
		const state = stateFor(this)
		return copySchema<Value, Rules, Rules>(this, {
			...state,
			metadata: {
				...state.metadata,
				...(Object.hasOwn(fields, 'label') ? { label: fields.label } : {}),
				...(Object.hasOwn(fields, 'description') ? { description: fields.description } : {}),
			},
		})
	}

	describe(): SchemaDescription {
		const state = stateFor(this)
		const binding = check<Binding>(
			state.binding,
			(input) => input !== undefined,
			'Schema has no registered Type identity',
		)
		const arguments_ = encodeArguments(binding.arguments, binding.descriptors)
		const rules = state.applications.map((application) => {
			const rule = check<RuleLike>(
				state.rules[application.type],
				(input) => input !== undefined,
				`Unknown Rule: ${application.type}`,
			)
			const encoded = encodeArguments(application.arguments, rule.arguments)
			return { type: application.type, ...(encoded.length === 0 ? {} : { arguments: encoded }) }
		})
		return {
			type: binding.type,
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
			...(rules.length === 0 ? {} : { rules }),
			...state.metadata,
		}
	}
}

function copySchema<Value, Rules, NextRules>(
	source: Schema<Value, Rules>,
	state: SchemaState,
): AuthoredSchema<Value, NextRules> {
	check(source, (input): input is object => isSchema(input) && schemaState.has(input), 'Invalid Schema state')
	const schema = new Schema<Value, NextRules>((context) => state.check(context))
	schemaState.set(schema, state)
	defineRuleMethods(schema, state.rules)
	return schema as AuthoredSchema<Value, NextRules>
}

export function applyRule<Value, Rules>(
	schema: Schema<Value, Rules>,
	name: string,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules> {
	const state = stateFor(schema)
	const rule = check<RuleLike>(state.rules[name], (input) => input !== undefined, `Unknown Rule: ${name}`)
	const args = normalizedArguments(supplied, rule.arguments, 'Rule')
	return copySchema<Value, Rules, Rules>(schema, {
		...state,
		applications: [...state.applications, { type: name, arguments: args }],
	})
}

export function bindSchema<Value, Rules>(
	source: Schema<Value, Rules>,
	rules: Readonly<Record<string, RuleLike>>,
	binding: Binding,
	typeValidate: (value: unknown) => ValidationResult,
): AuthoredSchema<Value, Rules> {
	return copySchema<Value, Rules, Rules>(source, { ...stateFor(source), rules, binding, typeValidate })
}

export function createSchema<Value, Rules>(
	check_: SchemaCheck,
	rules: Readonly<Record<string, RuleLike>>,
): AuthoredSchema<Value, Rules> {
	const schema = createSchemaInstance<Value, Rules>(check_)
	schemaState.set(schema, { check: check_, rules, applications: [], metadata: {} })
	defineRuleMethods(schema, rules)
	return schema as AuthoredSchema<Value, Rules>
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('preserves validation order, copies authored schemas, and returns the submitted value', () => {
		const order: string[] = []
		const rule = new Rule({
			arguments: [],
			validate: (value: string) => {
				order.push('rule')
				return value.length >= 2 ? true : 'too short'
			},
		})
		const source = createSchema<string, { length: typeof rule }>(
			({ value }) => {
				order.push('schema')
				return typeof value === 'string' ? true : 'expected text'
			},
			{ length: rule },
		)
		const bound = bindSchema(
			source,
			{ length: rule },
			{ type: 'text', arguments: [], descriptors: [] },
			(value) => {
				order.push('type')
				return typeof value === 'string' ? true : 'not text'
			},
		)
		const authored = applyRule(bound, 'length', [])

		expect(authored).toBeInstanceOf(Schema)
		expect(authored).not.toBe(bound)
		expect(authored.validate(42)).toEqual({ valid: false, errors: [{ path: [], messages: ['not text'] }] })
		expect(order).toEqual(['type'])
		order.length = 0
		expect(authored.validate('x')).toEqual({ valid: false, errors: [{ path: [], messages: ['too short'] }] })
		expect(order).toEqual(['type', 'schema', 'rule'])
		order.length = 0
		const submitted = { text: 'Ada' }
		const accepting = createSchema<typeof submitted, Record<never, never>>(() => true, {})
		const accepted = accepting.validate(submitted)
		expect(accepted).toEqual({ valid: true, value: submitted })
		if (accepted.valid) expect(accepted.value).toBe(submitted)
	})

	it('groups collected errors by path without changing their order or duplicates', () => {
		const schema = new Schema<string>((context) => {
			context.collectErrors([
				{ path: ['child'], messages: ['first', 'first'] },
				{ path: ['child', 0], messages: ['second'] },
			])
			return true
		})

		expect(schema.validate('value')).toEqual({
			valid: false,
			errors: [
				{ path: ['child'], messages: ['first', 'first'] },
				{ path: ['child', 0], messages: ['second'] },
			],
		})
	})
}
